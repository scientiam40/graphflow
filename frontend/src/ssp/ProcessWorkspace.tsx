import {
  useEffect,
  useMemo,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  ReactFlow,
  Background,
  Controls,
  MarkerType,
  Handle,
  Position,
  type NodeProps,
  type Node,
  type Edge,
  type Connection,
} from "@xyflow/react";
import {
  api,
  id,
  str,
  type Project,
  type Item,
  type Collection,
  type Field,
  type User,
} from "./model";
import { Fields } from "./PropertyFields";
import "./journey.css";

function StepNode({ data, isConnectable }: NodeProps) {
  return (
    <>
      <Handle
        id="in"
        type="target"
        position={Position.Left}
        isConnectable={isConnectable}
      />
      {data.label as ReactNode}
      <Handle
        id="out"
        type="source"
        position={Position.Right}
        isConnectable={isConnectable}
      />
      {data.returnIn === true && (
        <Handle
          id="return-in"
          type="target"
          position={Position.Bottom}
          style={{ left: "35%" }}
          isConnectable={isConnectable}
        />
      )}{" "}
      {data.returnOut === true && (
        <Handle
          id="return-out"
          type="source"
          position={Position.Bottom}
          style={{ left: "65%" }}
          isConnectable={isConnectable}
        />
      )}
    </>
  );
}
const PROCESS_NODE_TYPES = { workstep: StepNode };
const CONTENT = [
  "name",
  "description",
  "position_id",
  "function_id",
  "metric_id",
  "kind",
];
function values(row: Item) {
  return CONTENT.map((k) => String(row[k] || ""));
}
type Change = { kind: string; before?: Item; after?: Item };
export function ProcessWorkspace({
  project,
  user,
  onProject,
  onOpen,
  onEdit,
  onDirty,
  onImport,
}: {
  project: Project;
  user: User;
  onProject: (p: Project) => void;
  onOpen: (page: string) => void;
  onEdit: (kind: Collection, item?: Item) => void;
  onDirty: (value: boolean) => void;
  onImport: () => void;
}) {
  const d = project.state;
  const [processId, setProcessId] = useState(
    d.processes.find((p) => p.id === window.location.hash.split("/")[1])?.id ||
      d.processes.find((p) => p.example_key === "order-to-delivery")?.id ||
      d.processes[0]?.id ||
      "",
  );
  const [scenarioId, setScenarioId] = useState(
    d.process_scenarios.find(
      (s) =>
        s.id === window.location.hash.split("/")[2] &&
        s.process_id === processId,
    )?.id || "",
  );
  const [mode, setMode] = useState("diagram");
  const [mobileGraph, setMobileGraph] = useState(false);
  const [draft, setDraft] = useState<Item | null>(null);
  const [flow, setFlow] = useState<Item | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [positions, setPositions] = useState<
    Record<string, { x: number; y: number }>
  >({});
  const [deleting, setDeleting] = useState(false);
  const process = d.processes.find((p) => p.id === processId);
  const scenarios = d.process_scenarios.filter(
    (s) => s.process_id === processId,
  );
  const steps = d.process_steps.filter(
    (s) =>
      s.process_id === processId && String(s.scenario_id || "") === scenarioId,
  );
  const flows = d.process_flows.filter(
    (s) =>
      s.process_id === processId && String(s.scenario_id || "") === scenarioId,
  );
  const saved = d.process_steps.find((s) => s.id === draft?.id);
  const savedFlow = d.process_flows.find((f) => f.id === flow?.id);
  const dirty =
    (!!draft && JSON.stringify(draft) !== JSON.stringify(saved)) ||
    (!!flow && JSON.stringify(flow) !== JSON.stringify(savedFlow));
  const canEdit = user.role !== "viewer";
  useEffect(() => {
    window.history.replaceState(
      null,
      "",
      processId
        ? `#processes/${processId}${scenarioId ? "/" + scenarioId : ""}`
        : "#processes",
    );
  }, [processId, scenarioId]);
  useEffect(() => {
    onDirty(dirty);
    return () => onDirty(false);
  }, [dirty, onDirty]);
  useEffect(() => {
    setDraft(null);
    setFlow(null);
    setPositions({});
    setError("");
    setNotice("");
    setDeleting(false);
  }, [project.id, processId, scenarioId]);
  useEffect(() => {
    if (!process && d.processes.length) setProcessId(d.processes[0].id);
  }, [d.processes, processId]);
  useEffect(() => {
    if (!dirty) return;
    const protect = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", protect);
    return () => window.removeEventListener("beforeunload", protect);
  }, [dirty]);
  function guard() {
    if (busy) return false;
    if (dirty) {
      setError("Сохраните изменения шага или нажмите «Отменить».");
      return false;
    }
    return true;
  }
  async function run(job: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await job();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function persist(next: Project["state"], summary: string) {
    const p = await api<Project>(
      `projects/${project.id}`,
      { revision: project.revision, state: next, summary },
      "PUT",
    );
    onProject(p);
    setNotice("Сохранено");
    return p;
  }
  async function command(action: string, extra: Record<string, unknown> = {}) {
    const p = await api<Project>(
      `projects/${project.id}/processes/${processId || "new"}/${action}`,
      { revision: project.revision, ...extra },
    );
    onProject(p);
    return p;
  }
  function choose(row: Item, isFlow = false) {
    if (!guard()) return;
    setDraft(isFlow ? null : structuredClone(row));
    setFlow(isFlow ? structuredClone(row) : null);
    setDeleting(false);
    setError("");
  }
  const schema: Field[] = [
    { key: "name", label: "Название шага", required: true },
    {
      key: "description",
      label: "Описание шага",
      help: "Укажите входные данные, результат и условие завершения шага.",
      type: "textarea",
    },
    {
      key: "kind",
      label: "Тип шага",
      type: "select",
      options: [
        { value: "operation", label: "Действие" },
        { value: "decision", label: "Проверка" },
      ],
    },
    ...(
      [
        ["position_id", "Ответственная должность", "positions"],
        ["function_id", "Функция", "functions"],
        ["metric_id", "Показатель", "metrics"],
      ] as const
    ).map(([key, label, kind]) => ({
      key,
      label,
      type: "select" as const,
      options: d[kind].map((r) => ({ value: r.id, label: str(r, "name") })),
    })),
  ];
  const returning = flows.filter(
    (f) =>
      steps.findIndex((s) => s.id === f.to_step_id) <
      steps.findIndex((s) => s.id === f.from_step_id),
  );
  const nodes: Node[] = useMemo(
    () =>
      steps.map((s, i) => ({
        id: s.id,
        type: "workstep",
        position: positions[s.id] || {
          x: Number(s.x ?? (i % 4) * 260),
          y: Number(s.y ?? Math.floor(i / 4) * 190),
        },
        data: {
          returnIn: returning.some((f) => f.to_step_id === s.id),
          returnOut: returning.some((f) => f.from_step_id === s.id),
          label: (
            <div className="process-node">
              <small>
                {s.kind === "decision" ? "Проверка" : "Шаг " + (i + 1)}
              </small>
              <strong>{str(s, "name")}</strong>
              <span>
                {d.positions.find((p) => p.id === s.position_id)?.name ||
                  "Ответственный не указан"}
              </span>
            </div>
          ),
        },
        style: {
          width: 215,
          borderStyle: "solid",
          borderWidth: 1,
          borderColor:
            draft?.id === s.id
              ? "#dbad00"
              : s.kind === "decision"
                ? "#a2b7d4"
                : "#e0e4eb",
          borderRadius: s.kind === "decision" ? 22 : 12,
          background: draft?.id === s.id ? "#fffbea" : "#fff",
        },
        selected: draft?.id === s.id,
      })),
    [steps, positions, draft?.id, d.positions],
  );
  const edges: Edge[] = flows.map((f) => ({
    id: f.id,
    source: str(f, "from_step_id"),
    sourceHandle: returning.some((r) => r.id === f.id) ? "return-out" : "out",
    targetHandle: returning.some((r) => r.id === f.id) ? "return-in" : "in",
    target: str(f, "to_step_id"),
    label: str(f, "name"),
    type: "smoothstep",
    markerEnd: { type: MarkerType.ArrowClosed },
    style: {
      stroke: flow?.id === f.id ? "#c59d17" : "#a6b0be",
      strokeWidth: 1.6,
    },
    labelStyle: { fontSize: 11 },
  }));
  const current = d.process_steps.filter(
    (s) => s.process_id === processId && !s.scenario_id,
  );
  const changes: Change[] = [];
  if (scenarioId) {
    const retained = new Set<string>();
    for (const s of steps) {
      const before = current.find((c) => c.id === s.origin_key);
      if (before) retained.add(before.id);
      if (
        !before ||
        JSON.stringify(values(before)) !== JSON.stringify(values(s))
      )
        changes.push({
          kind: before ? "Изменить" : "Добавить",
          before,
          after: s,
        });
    }
    for (const s of current)
      if (!retained.has(s.id)) changes.push({ kind: "Убрать", before: s });
    const origin = new Map(
      steps.map((s) => [s.id, String(s.origin_key || s.id)]),
    );
    const sequence = (rows: Item[]) =>
      JSON.stringify(
        rows
          .map((f) => [
            origin.get(str(f, "from_step_id")) || f.from_step_id,
            origin.get(str(f, "to_step_id")) || f.to_step_id,
            f.name || "",
          ])
          .sort(),
      );
    if (
      sequence(flows) !==
      sequence(
        d.process_flows.filter(
          (f) => f.process_id === processId && !f.scenario_id,
        ),
      )
    )
      changes.push({ kind: "Изменить последовательность" });
  }
  async function saveStep(e: FormEvent) {
    e.preventDefault();
    if (!draft) return;
    await run(async () => {
      const next = structuredClone(d);
      next.process_steps = saved
        ? next.process_steps.map((s) => (s.id === draft.id ? draft : s))
        : [...next.process_steps, draft];
      if (!saved && steps.length)
        next.process_flows.push({
          id: id(),
          process_id: processId,
          scenario_id: scenarioId,
          from_step_id: steps[steps.length - 1].id,
          to_step_id: draft.id,
          name: "",
        });
      const p = await persist(next, "Сохранён шаг процесса");
      setDraft(
        structuredClone(p.state.process_steps.find((s) => s.id === draft.id)!),
      );
    });
  }
  async function connect(c: Connection) {
    if (!guard() || !c.source || !c.target) return;
    await run(async () => {
      const next = structuredClone(d);
      next.process_flows.push({
        id: id(),
        process_id: processId,
        scenario_id: scenarioId,
        from_step_id: c.source!,
        to_step_id: c.target!,
        name: "",
      });
      await persist(next, "Добавлен переход процесса");
    });
  }
  return (
    <div
      className={
        "process-workspace " + (mobileGraph ? "show-mobile-graph" : "")
      }
    >
      <section className="process-intro">
        <div>
          <h2>Схема процесса</h2>
          <p>
            Опишите текущий процесс, создайте целевой вариант и добавьте
            изменения в план действий.
          </p>
        </div>
        {canEdit &&
          !d.processes.some((p) => p.example_key === "order-to-delivery") && (
            <button
              className="secondary"
              disabled={busy}
              onClick={() => {
                if (guard())
                  run(async () => {
                    const p = await command("example");
                    setProcessId(
                      p.state.processes.find(
                        (r) => r.example_key === "order-to-delivery",
                      )!.id,
                    );
                    setScenarioId("");
                    setNotice(
                      "Пример добавлен. Проверьте шаги и назначьте ответственных.",
                    );
                  });
              }}
            >
              Добавить пример процесса
            </button>
          )}
      </section>
      {error && (
        <div role="alert" className="error-banner">
          <span>{error}</span>
          <button
            className="secondary small"
            onClick={() =>
              run(async () => {
                const p = await api<Project>(`projects/${project.id}`);
                onProject(p);
                setDraft(null);
                setFlow(null);
              })
            }
          >
            Обновить данные
          </button>
        </div>
      )}
      {notice && (
        <p className="process-notice" role="status">
          {notice}
        </p>
      )}
      <div className="process-picker">
        <label>
          Процесс
          <select
            aria-label="Выбрать процесс"
            value={processId}
            disabled={busy}
            onChange={(e) => {
              if (guard()) {
                setProcessId(e.target.value);
                setScenarioId("");
              }
            }}
          >
            <option value="">Выберите процесс</option>
            {d.processes.map((p) => (
              <option key={p.id} value={p.id}>
                {str(p, "name")}
              </option>
            ))}
          </select>
        </label>
        {canEdit && (
          <button
            className="secondary small"
            onClick={() => {
              if (guard()) onEdit("processes");
            }}
          >
            + Создать процесс
          </button>
        )}
        {canEdit && (
          <details className="process-tools">
            <summary>Ещё</summary>
            <button
              className="secondary small"
              onClick={() => {
                if (guard()) onImport();
              }}
            >
              Импортировать процессы
            </button>
          </details>
        )}
        {process && canEdit && (
          <button
            className="text-button"
            onClick={() => {
              if (guard()) onEdit("processes", process);
            }}
          >
            Описание процесса
          </button>
        )}
      </div>
      {!process ? (
        <div className="process-empty">
          <h3>Процессы не добавлены</h3>
          <p>
            Создайте процесс или добавьте учебный пример «От заказа до
            отгрузки».
          </p>
        </div>
      ) : (
        <>
          <div className="process-context">
            <strong>{str(process, "name")}</strong>
            <p>
              {str(process, "description") ||
                "Укажите, где начинается процесс и каким результатом заканчивается."}
            </p>
            {process.example_key && (
              <span>Учебный пример. Проверьте шаги и ответственных.</span>
            )}
          </div>
          <div className="process-versions">
            <button
              disabled={busy}
              className={!scenarioId ? "selected" : ""}
              onClick={() => {
                if (guard()) {
                  setScenarioId("");
                  setMode("diagram");
                }
              }}
            >
              Текущий процесс
            </button>
            <label>
              <span>Целевой вариант</span>
              <select
                aria-label="Целевой вариант"
                disabled={busy}
                value={scenarioId}
                onChange={(e) => {
                  if (guard()) {
                    setScenarioId(e.target.value);
                    setMode("diagram");
                  }
                }}
              >
                <option value="">Выбрать вариант</option>
                {scenarios.map((s) => (
                  <option key={s.id} value={s.id}>
                    {str(s, "name")}
                  </option>
                ))}
              </select>
            </label>
            {canEdit && (
              <button
                className="secondary small"
                disabled={busy || !current.length}
                onClick={() => {
                  if (guard())
                    run(async () => {
                      const p = await command("scenario", {
                        name: `Целевой вариант ${scenarios.length + 1}`,
                      });
                      setScenarioId(p.state.process_scenarios.at(-1)!.id);
                      setMode("diagram");
                      setNotice(
                        "Целевой вариант создан. Текущая схема сохранена.",
                      );
                    });
                }}
              >
                + Создать целевой вариант
              </button>
            )}
          </div>
          {scenarioId && (
            <div className="process-target-note">
              <p>
                Изменения сохраняются в целевом варианте. Текущий процесс не
                изменяется.
              </p>
              <button
                className="secondary small"
                onClick={() => {
                  if (guard()) {
                    setMode(mode === "compare" ? "diagram" : "compare");
                    setDraft(null);
                    setFlow(null);
                  }
                }}
              >
                {mode === "compare"
                  ? "Открыть схему"
                  : `Сравнить процессы · ${changes.length}`}
              </button>
            </div>
          )}
          {mode === "compare" ? (
            <section className="process-comparison">
              <h2>Сравнение процессов</h2>
              <p>
                Проверьте различия и создайте задачи. Ответственных и сроки
                можно уточнить в плане действий.
              </p>
              {changes.length ? (
                changes.map((c, i) => (
                  <article key={i}>
                    <span>{c.kind}</span>
                    <div>
                      <strong>
                        {String(
                          c.after?.name ||
                            c.before?.name ||
                            "Переходы между шагами",
                        )}
                      </strong>
                      <p>
                        {c.before && (
                          <>
                            Текущий процесс:{" "}
                            {str(c.before, "description") ||
                              str(c.before, "name")}
                            <br />
                          </>
                        )}
                        {c.after && (
                          <>
                            Целевой вариант:{" "}
                            {str(c.after, "description") ||
                              str(c.after, "name")}
                          </>
                        )}
                      </p>
                      {c.before && c.after && (
                        <small>
                          {schema
                            .filter(
                              (f) =>
                                f.key !== "description" &&
                                str(c.before!, f.key) !== str(c.after!, f.key),
                            )
                            .map((f) => (
                              <span
                                className="changed-process-field"
                                key={f.key}
                              >
                                {f.label}:{" "}
                                {f.options?.find(
                                  (o) => o.value === str(c.before!, f.key),
                                )?.label ||
                                  str(c.before!, f.key) ||
                                  "Не указано"}{" "}
                                →{" "}
                                {f.options?.find(
                                  (o) => o.value === str(c.after!, f.key),
                                )?.label ||
                                  str(c.after!, f.key) ||
                                  "Не указано"}
                              </span>
                            ))}
                        </small>
                      )}
                    </div>
                  </article>
                ))
              ) : (
                <div className="process-empty">
                  <h3>Различий нет</h3>
                  <p>
                    Вернитесь к схеме и измените шаги, ответственных или
                    последовательность.
                  </p>
                </div>
              )}
              <div className="process-comparison-actions">
                {canEdit && (
                  <button
                    className="primary"
                    disabled={busy || !changes.length}
                    onClick={() =>
                      run(async () => {
                        const count = d.actions.length;
                        const p = await command("plan", {
                          scenario_id: scenarioId,
                        });
                        setNotice(
                          p.state.actions.length > count
                            ? `Создано задач: ${p.state.actions.length - count}. Укажите сроки и проверьте ответственных.`
                            : "Эти изменения уже есть в плане.",
                        );
                      })
                    }
                  >
                    Создать задачи
                  </button>
                )}
                <button className="secondary" onClick={() => onOpen("actions")}>
                  Открыть план действий
                </button>
              </div>
            </section>
          ) : (
            <>
              <div className="process-diagram-toolbar">
                <p>
                  Нажмите на карточку, чтобы изменить шаг. Соедините точки на
                  карточках, чтобы добавить переход.
                </p>
                {canEdit && (
                  <button
                    className="primary small"
                    disabled={busy}
                    onClick={() => {
                      if (!guard()) return;
                      setDraft({
                        id: id(),
                        name: "",
                        process_id: processId,
                        scenario_id: scenarioId,
                        kind: "operation",
                        x: (steps.length % 4) * 260,
                        y: Math.floor(steps.length / 4) * 190,
                      });
                      setFlow(null);
                    }}
                  >
                    + Добавить шаг
                  </button>
                )}
              </div>
              <div className="process-mobile-select">
                <label>
                  Выберите шаг
                  <select
                    aria-label="Шаг процесса"
                    value={draft?.id || ""}
                    onChange={(e) => {
                      const row = steps.find((s) => s.id === e.target.value);
                      if (row) choose(row);
                    }}
                  >
                    <option value="">Выбрать шаг</option>
                    {steps.map((s, i) => (
                      <option value={s.id} key={s.id}>
                        {i + 1}. {str(s, "name")}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Переходы и условия
                  <select
                    aria-label="Переход процесса"
                    value={flow?.id || ""}
                    onChange={(e) => {
                      const row = flows.find((f) => f.id === e.target.value);
                      if (row) choose(row, true);
                    }}
                  >
                    <option value="">Выбрать переход</option>
                    {flows.map((f) => (
                      <option value={f.id} key={f.id}>
                        {str(
                          steps.find((s) => s.id === f.from_step_id) || {
                            id: "",
                          },
                          "name",
                        )}{" "}
                        →{" "}
                        {str(
                          steps.find((s) => s.id === f.to_step_id) || {
                            id: "",
                          },
                          "name",
                        )}
                        {f.name ? " · " + f.name : ""}
                      </option>
                    ))}
                  </select>
                </label>
                <button
                  className="secondary small"
                  onClick={() => setMobileGraph(!mobileGraph)}
                >
                  {mobileGraph ? "Скрыть схему" : "Показать схему"}
                </button>
              </div>
              <div className="process-editor">
                <div className="process-canvas">
                  <ReactFlow
                    key={processId + scenarioId}
                    nodeTypes={PROCESS_NODE_TYPES}
                    nodes={nodes}
                    edges={edges}
                    fitView
                    minZoom={0.25}
                    maxZoom={1.5}
                    nodesDraggable={canEdit && !busy && !dirty}
                    nodesConnectable={canEdit && !busy}
                    deleteKeyCode={null}
                    onNodeClick={(_, node) => {
                      const s = steps.find((s) => s.id === node.id);
                      if (s) choose(s);
                    }}
                    onEdgeClick={(_, edge) => {
                      const f = flows.find((f) => f.id === edge.id);
                      if (f) choose(f, true);
                    }}
                    onNodeDrag={(_, node) =>
                      setPositions((p) => ({ ...p, [node.id]: node.position }))
                    }
                    onNodeDragStop={(_, node) =>
                      run(async () => {
                        const next = structuredClone(d);
                        next.process_steps = next.process_steps.map((s) =>
                          s.id === node.id ? { ...s, ...node.position } : s,
                        );
                        const p = await persist(
                          next,
                          "Изменено расположение шага",
                        );
                        if (draft?.id === node.id)
                          setDraft(
                            structuredClone(
                              p.state.process_steps.find(
                                (s) => s.id === node.id,
                              )!,
                            ),
                          );
                      })
                    }
                    onConnect={connect}
                  >
                    <Background color="#e5e9f0" gap={22} />
                    <Controls showInteractive={false} />
                  </ReactFlow>
                  {!steps.length && (
                    <div className="canvas-empty">
                      <strong>Шаги не добавлены</strong>
                      <p>
                        Добавьте первый шаг. Например: «Принять заказ клиента».
                      </p>
                    </div>
                  )}
                </div>
                <aside className="process-properties">
                  {draft ? (
                    <>
                      <header>
                        <span>{saved ? "ШАГ ПРОЦЕССА" : "НОВЫЙ ШАГ"}</span>
                        <h3>{str(draft, "name") || "Новый шаг"}</h3>
                      </header>
                      <form onSubmit={saveStep}>
                        <fieldset
                          className="card-fields"
                          disabled={!canEdit || busy}
                        >
                          <Fields
                            schema={schema.slice(0, 4)}
                            value={draft}
                            set={setDraft}
                          />
                          <details className="optional-fields">
                            <summary>Функция и показатель</summary>
                            <Fields
                              schema={schema.slice(4)}
                              value={draft}
                              set={setDraft}
                            />
                          </details>
                        </fieldset>
                        {canEdit && (
                          <div className="process-form-actions">
                            <button
                              className="primary small"
                              disabled={!dirty || busy}
                            >
                              Сохранить
                            </button>
                            <button
                              className="secondary small"
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                setDraft(saved ? structuredClone(saved) : null);
                                setError("");
                              }}
                            >
                              Отменить
                            </button>
                          </div>
                        )}
                      </form>
                      {saved && canEdit && (
                        <div className="process-delete">
                          {deleting ? (
                            <>
                              <p>
                                Удалить шаг и его стрелки из этого варианта?
                              </p>
                              <button
                                className="danger-text"
                                disabled={busy}
                                onClick={() =>
                                  run(async () => {
                                    const next = structuredClone(d);
                                    next.process_steps =
                                      next.process_steps.filter(
                                        (s) => s.id !== draft.id,
                                      );
                                    next.process_flows =
                                      next.process_flows.filter(
                                        (f) =>
                                          f.from_step_id !== draft.id &&
                                          f.to_step_id !== draft.id,
                                      );
                                    await persist(next, "Удалён шаг процесса");
                                    setDraft(null);
                                    setDeleting(false);
                                  })
                                }
                              >
                                Удалить шаг
                              </button>
                              <button
                                className="text-button"
                                onClick={() => setDeleting(false)}
                              >
                                Оставить
                              </button>
                            </>
                          ) : (
                            <button
                              className="text-button"
                              onClick={() => setDeleting(true)}
                            >
                              Удалить шаг
                            </button>
                          )}
                        </div>
                      )}
                    </>
                  ) : flow ? (
                    <>
                      <header>
                        <span>ПЕРЕХОД МЕЖДУ ШАГАМИ</span>
                        <h3>Условие перехода</h3>
                      </header>
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          run(async () => {
                            const next = structuredClone(d);
                            next.process_flows = next.process_flows.map((f) =>
                              f.id === flow.id ? flow : f,
                            );
                            const p = await persist(
                              next,
                              "Сохранено условие перехода",
                            );
                            setFlow(
                              structuredClone(
                                p.state.process_flows.find(
                                  (f) => f.id === flow.id,
                                )!,
                              ),
                            );
                          });
                        }}
                      >
                        <fieldset
                          className="card-fields"
                          disabled={!canEdit || busy}
                        >
                          <Fields
                            schema={[
                              {
                                key: "name",
                                label: "Условие перехода",
                                help: "Например: «Качество подтверждено» или «Нужна доработка».",
                              },
                            ]}
                            value={flow}
                            set={setFlow}
                          />
                        </fieldset>
                        {canEdit && (
                          <div className="process-form-actions">
                            <button
                              className="primary small"
                              disabled={busy || !dirty}
                            >
                              Сохранить
                            </button>
                            <button
                              type="button"
                              className="secondary small"
                              onClick={() =>
                                setFlow(
                                  savedFlow ? structuredClone(savedFlow) : null,
                                )
                              }
                            >
                              Отменить
                            </button>
                          </div>
                        )}
                      </form>
                      {canEdit && (
                        <button
                          className="text-button process-remove-flow"
                          disabled={busy}
                          onClick={() =>
                            run(async () => {
                              const next = structuredClone(d);
                              next.process_flows = next.process_flows.filter(
                                (f) => f.id !== flow.id,
                              );
                              await persist(next, "Удалён переход процесса");
                              setFlow(null);
                            })
                          }
                        >
                          Удалить переход
                        </button>
                      )}
                    </>
                  ) : (
                    <div className="process-property-empty">
                      <span>↗</span>
                      <h3>Выберите шаг процесса</h3>
                      <p>
                        Выберите шаг, чтобы открыть его описание, ответственного
                        и показатель.
                      </p>
                      <small>
                        Должности находятся в разделе «Компания». Функции
                        доступны в дополнительных справочниках.
                      </small>
                    </div>
                  )}
                </aside>
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
