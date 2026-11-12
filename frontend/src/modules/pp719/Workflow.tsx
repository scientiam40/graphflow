import { useEffect, useRef, useState } from "react";
import {
  Button,
  Label,
  Modal,
  Select,
  Text,
  TextInput,
} from "@gravity-ui/uikit";
import { request } from "./api";
import { isAssignedToCurrentUser } from "./identity";

type Evidence = {
  id: string;
  version_id: string;
  name: string;
  number: number;
  locator: string;
  claim: string;
  accepted: boolean;
  current: boolean;
  clean: boolean;
};
type Node = {
  id: string;
  parent_id: string | null;
  item_ids: string[];
  own_item_ids: string[];
  kind: string;
  title: string;
  description: string;
  completion: string;
  basis: string;
  phase: string;
  required: boolean;
  dependency_mode: string;
  state: string;
  state_label: string;
  reason: string[];
  result: string;
  external_reference: string;
  assignee_id: number | null;
  assignee: string;
  assignee_name?: string;
  due_date: string | null;
  overdue: boolean;
  prerequisites: string[];
  evidence: Evidence[];
};
type Data = {
  item_progress: {
    id: string;
    name: string;
    designation: string;
    completed: number;
    required: number;
  }[];
  product_items: { id: string; name: string; designation: string }[];
  plan: {
    revision: number;
    route: string;
    basis: string;
    target_date: string | null;
    confirmed: boolean;
  } | null;
  nodes: Node[];
  summary: {
    completed: number;
    required: number;
    blocked: number;
    review: number;
    ready: boolean;
  };
  participants: { id: number; username: string; name?: string }[];
  documents: { id: string; name: string; number: number }[];
  templates: { id: string; title: string }[];
  packages: { id: string; sha256: string; created_at: string }[];
  external_events: {
    id: string;
    kind: string;
    reference: string;
    details: string;
    occurred_at: string;
    recorded_at: string;
    recorded_by: string;
  }[];
};
const kinds = [
  { value: "stage", content: "Этап" },
  { value: "task", content: "Задача" },
  { value: "requirement", content: "Требование" },
  { value: "external", content: "Внешний результат" },
];
const phases = [
  { value: "prepare", content: "Подготовка" },
  { value: "external", content: "Подача и рассмотрение" },
  { value: "after", content: "Результат и сопровождение" },
];
const routes = [
  { value: "custom", content: "Маршрут настраивается вручную" },
  { value: "act", content: "Акт экспертизы" },
  { value: "certificate", content: "Сертификат происхождения" },
  { value: "spic", content: "СПИК" },
  { value: "pharma", content: "Документ о стадиях производства" },
];
const eventKinds = [
  { value: "submitted", content: "Отправка заявки" },
  { value: "status", content: "Состояние рассмотрения" },
  { value: "remark", content: "Замечание / возврат" },
  { value: "registry", content: "Реестровая запись" },
  { value: "refused", content: "Отказ" },
  { value: "amended", content: "Повторная отправка" },
];
const one = (
  value: string | null,
  options: { value: string; content: string }[],
  set: (s: string) => void,
  disabled = false,
) => (
  <Select
    width="max"
    value={value ? [value] : []}
    options={options}
    onUpdate={(v) => set(v[0] || "")}
    disabled={disabled}
  />
);

export function Workflow({
  caseId,
  role,
  username,
  userId,
  initialNodeId,
  onOpenDocument,
  onOpenFile,
}: {
  caseId: string;
  role: string;
  username: string;
  userId?: number;
  initialNodeId?: string | null;
  onOpenDocument?: (key:string)=>void;
  onOpenFile?: (key:string)=>void;
}) {
  const [data, setData] = useState<Data | null>(null),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [selected, setSelected] = useState<string | null>(initialNodeId || null),
    [filter, setFilter] = useState("all"),
    [mode, setMode] = useState("list");
  const [itemFilter, setItemFilter] = useState("");
  const [form, setForm] = useState<Partial<Node>>({}),
    [create, setCreate] = useState(false),
    [result, setResult] = useState("");
  const [route, setRoute] = useState("custom"),
    [basis, setBasis] = useState(""),
    [targetDate, setTargetDate] = useState(""),
    [planOpen, setPlanOpen] = useState(false),
    [template, setTemplate] = useState(""),
    [templateName, setTemplateName] = useState("");
  const [version, setVersion] = useState(""),
    [locator, setLocator] = useState(""),
    [claim, setClaim] = useState("");
  const [eventKind, setEventKind] = useState("status"),
    [reference, setReference] = useState(""),
    [eventDetails, setEventDetails] = useState(""),
    [eventDate, setEventDate] = useState(""),
    [packageId, setPackageId] = useState("");
  const [published, setPublished] = useState(""),
    [publishedReady, setPublishedReady] = useState(false);
  const frame = useRef<HTMLIFrameElement>(null);
  const processRevision = useRef<number | null>(null);
  const [editRevision, setEditRevision] = useState<number | null>(null);
  useEffect(() => {
    processRevision.current = data?.plan?.revision ?? null;
  }, [data, onOpenDocument, onOpenFile, caseId]);
  const isCoordinator = role === "coordinator";
  const base = "/719/api/cases/" + caseId;
  const load = async () => {
    const r = await request<Data>(base + "/process");
    setData(r);
    return r;
  };
  const act = async (action: string, values: Record<string, unknown> = {}) => {
    setBusy(true);
    setError("");
    try {
      const r = await request<Data>(base + "/process", {
        method: "POST",
        body: JSON.stringify({
          action,
          revision:
            values.node_id && editRevision !== null
              ? editRevision
              : data?.plan?.revision,
          ...values,
        }),
      });
      setData(r);
      setEditRevision(r.plan?.revision ?? null);
      return r;
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Не удалось выполнить действие.",
      );
      await load().catch(() => {});
      return null;
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    let alive = true;
    request<Data>(base + "/process")
      .then((r) => {
        if (alive) {
          setData(r);
          const initial = r.nodes.find((n) => n.id === initialNodeId);
          if (initial) {
            setForm({ ...initial, item_ids: initial.own_item_ids });
            setEditRevision(r.plan?.revision ?? null);
          }
        }
      })
      .catch((e) => {
        if (alive) setError(e.message);
      });
    const timer = setInterval(() => {
      void request<{
        published: boolean;
        published_at: string | null;
        process_revision: number | null;
        case_revision: number;
      }>(base + "/sync")
        .then((s) => {
          if (alive) {
            if (
              processRevision.current !== null &&
              s.process_revision !== processRevision.current
            ) {
              void request<Data>(base + "/process")
                .then((next) => {
                  if (alive) setData(next);
                })
                .catch(() => {});
            }
            setPublishedReady(s.published);
            setPublished(s.published_at || "");
          }
        })
        .catch(() => {});
    }, 5000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [caseId]);
  useEffect(() => {
    const receive = (e: MessageEvent) => {
      if (
        e.origin !== location.origin ||
        e.source !== frame.current?.contentWindow ||
        e.data?.type !== "graphflow.select" ||
        typeof e.data.nodeId !== "string"
      )
        return;
      if(e.data.nodeId.startsWith("form-")) {onOpenDocument?.(e.data.nodeId.slice(5));return;}
      if(e.data.nodeId.startsWith("material-")) {
        const stageId=e.data.nodeId.slice(9,45);
        const stage=data?.nodes.find(n=>n.id===stageId);
        if(stage) {setSelected(stageId);setForm({...stage,item_ids:stage.own_item_ids});setEditRevision(data?.plan?.revision ?? null);setCreate(false);}
        return;
      }
      if(e.data.nodeId!==caseId && /^[0-9a-f-]{36}$/.test(e.data.nodeId)) {onOpenFile?.(e.data.nodeId);return;}
      const id = e.data.nodeId.replace(/^process-/, "");
      const node = data?.nodes.find((n) => n.id === id);
      if (node) {
        setSelected(id);
        setEditRevision(data?.plan?.revision ?? null);
        setForm({ ...node, item_ids: node.own_item_ids });
        setResult("");
        setCreate(false);
      }
    };
    window.addEventListener("message", receive);
    return () => window.removeEventListener("message", receive);
  }, [data, onOpenDocument, onOpenFile, caseId]);
  const choose = (n: Node, revision = data?.plan?.revision ?? null) => {
    setSelected(n.id);
    setEditRevision(revision);
    setForm({ ...n, item_ids: n.own_item_ids });
    setCreate(false);
    setResult("");
    setVersion("");
    setClaim("");
    setLocator("");
  };
  const node = data?.nodes.find((n) => n.id === selected);
  const canWork =
    role !== "viewer" && (isCoordinator || isAssignedToCurrentUser(node, userId, username));
  const fields = (key: keyof Node, value: unknown) =>
    setForm((f) => ({ ...f, [key]: value }));
  if (!data)
    return (
      <section className="card">
        <p className="admin-note">{error || "Загружаем процесс…"}</p>
      </section>
    );
  if (!data.plan)
    return (
      <section className="card workflow-start">
        <Text variant="header-2" as="h2">
          Постройте маршрут заявки
        </Text>
        <p>
          Создайте общий каркас процесса, затем добавьте применимые требования и
          настройте зависимости для вашей продукции. Каркас не является
          проверенным нормативным профилем.
        </p>
        {error && (
          <div className="error" role="alert">
            {error}
          </div>
        )}
        {isCoordinator ? (
          <>
            <label>
              Начальная структура
              {one(
                template,
                [
                  {
                    value: "",
                    content: "Общий каркас подготовки и сопровождения",
                  },
                  ...data.templates.map((t) => ({
                    value: t.id,
                    content: t.title,
                  })),
                ],
                setTemplate,
              )}
            </label>
            <Button
              view="action"
              loading={busy}
              onClick={() =>
                void act(
                  "initialize",
                  template ? { template_id: template } : {},
                )
              }
            >
              Создать процесс
            </Button>
          </>
        ) : (
          <p>Попросите координатора создать процесс.</p>
        )}
      </section>
    );
  const visible = data.nodes
    .filter(
      (n) =>
        !itemFilter ||
        n.kind === "stage" ||
        !n.item_ids.length ||
        n.item_ids.includes(itemFilter),
    )
    .filter((n) =>
      filter === "mine"
        ? isAssignedToCurrentUser(n, userId, username)
        : filter === "blocked"
          ? ["blocked", "stale"].includes(n.state)
          : filter === "review"
            ? n.state === "review"
            : true,
    );
  const changeState = (state: string) =>
    act("transition", { node_id: node?.id, state, result });
  return (
    <div className="workflow">
      <section className="card workflow-summary">
        {data.item_progress.length > 1 && (
          <div className="workflow-toolbar">
            <label>
              Работы по позиции
              <Select
                width="max"
                value={[itemFilter]}
                onUpdate={(v) => setItemFilter(v[0] || "")}
                options={[
                  { value: "", content: "Все позиции" },
                  ...data.item_progress.map((i) => ({
                    value: i.id,
                    content:
                      i.name +
                      (i.designation ? " / " + i.designation : "") +
                      ` — ${i.completed}/${i.required}`,
                  })),
                ]}
              />
            </label>
            <span>
              Граф показывает весь процесс; список — выбранную позицию и общие
              работы.
            </span>
          </div>
        )}
        <div>
          <Text variant="header-2" as="h2">
            Процесс заявки
          </Text>
          <p className="muted">
            Раскройте этап или выберите узел на схеме, чтобы увидеть условия
            готовности, доказательства и следующее действие.
          </p>
        </div>
        <div className="workflow-metrics">
          <span>
            <strong>
              {data.summary.completed} / {data.summary.required}
            </strong>{" "}
            обязательных подготовительных работ
          </span>
          <span>
            <strong>{data.summary.blocked}</strong> блокировок
          </span>
          <span>
            <strong>{data.summary.review}</strong> ожидают проверки
          </span>
        </div>
        <Label theme={data.plan.confirmed ? "success" : "warning"}>
          {data.plan.confirmed
            ? "Маршрут согласован внутри компании"
            : "Состав маршрута требует проверки"}
        </Label>
        <p className="muted">
          Готовность относится к настроенному маршруту, не означает одобрение
          ГИСП. Техническая проверка файла не подтверждает выполнение
          требования.
        </p>
        <div className="toolbar-actions">
          <Button
            onClick={() => {
              setRoute(data.plan!.route);
              setBasis(data.plan!.basis);
              setTargetDate(data.plan!.target_date || "");
              setPlanOpen(true);
            }}
          >
            Основание и дата подачи
          </Button>
          {isCoordinator && (
            <>
              <Button
                onClick={() => {
                  setCreate(true);
                  setSelected(null);
                  setForm({
                    title: "",
                    kind: "task",
                    phase: "prepare",
                    required: true,
                    dependency_mode: "all",
                    parent_id: null,
                  });
                }}
              >
                Добавить узел
              </Button>
              <Button
                view="action"
                disabled={!data.summary.ready || busy}
                onClick={() => void act("package.create")}
              >
                Зафиксировать комплект
              </Button>
            </>
          )}
        </div>
      </section>
      {error && (
        <div role="alert" className="error">
          {error}
        </div>
      )}
      <div className="workflow-toolbar">
        {one(
          filter,
          [
            { value: "all", content: "Весь процесс" },
            { value: "mine", content: "Мои задачи" },
            { value: "blocked", content: "Блокировки и пересмотр" },
            { value: "review", content: "Ожидают проверки" },
          ],
          setFilter,
        )}
        {one(
          mode,
          [
            { value: "graph", content: "GraphFlow и задачи" },
            { value: "list", content: "Список работ" },
          ],
          setMode,
        )}
        <Button
          disabled={busy}
          onClick={() => void load().catch((e) => setError(e.message))}
        >
          Обновить данные
        </Button>
        {publishedReady && (
          <a href={"/719/editor/" + caseId + "/"} target="_blank" rel="noreferrer">
            Полный GraphFlow ↗
          </a>
        )}
      </div>
      {mode==="graph" && <p className="muted">Выберите этап, документ или материал на графе. Документ откроется для подготовки; у загруженного файла доступны версии. Рабочий проект не заменяет проверку требований специалистом.</p>}
      <div className="workflow-workspace">
        <div className="workflow-map">
          {mode === "graph" && (
            <div className="process-frame">
              {publishedReady ? (
                <iframe
                  key={published}
                  ref={frame}
                  title="GraphFlow — процесс заявки"
                  src={
                    "/719/editor/" +
                    caseId +
                    "/?embedded=1&v=" +
                    encodeURIComponent(published)
                  }
                />
              ) : (
                <div className="workflow-start">
                  <p>Граф готовится в фоне. Задачи уже доступны ниже.</p>
                </div>
              )}
            </div>
          )}
          <section className="card workflow-tree" aria-label="Этапы и работы">
            {visible.map((n) => (
              <button
                key={n.id}
                className={
                  "workflow-node " +
                  (n.kind === "stage" ? "is-stage " : "") +
                  (selected === n.id ? "is-selected" : "")
                }
                onClick={() => choose(n)}
              >
                <span className={"workflow-dot state-" + n.state} />
                <span>
                  <strong>{n.title}</strong>
                  <small>
                    {n.assignee_name || n.assignee || "Ответственный не назначен"}
                    {n.due_date ? " · " + n.due_date : ""}
                    {n.overdue ? " · Срок прошёл" : ""}
                  </small>
                  {n.reason.length > 0 && <small>{n.reason[0]}</small>}
                </span>
                <Label
                  theme={
                    n.state === "done" || n.state === "skipped"
                      ? "success"
                      : n.state === "blocked" || n.state === "stale"
                        ? "danger"
                        : "normal"
                  }
                >
                  {n.state_label}
                </Label>
              </button>
            ))}
          </section>
        </div>
        {(node || create) && (
          <aside className="card workflow-inspector">
            <h2>{create ? "Новый узел" : node?.title}</h2>
            {node && (
              <>
                <Label theme="info">{node.state_label}</Label>
                {node.reason.map((r) => (
                  <p key={r} className="workflow-reason">
                    {r}
                  </p>
                ))}
              </>
            )}
            <label>
              Название
              <TextInput
                value={form.title || ""}
                onUpdate={(v) => fields("title", v)}
                disabled={!isCoordinator}
              />
            </label>
            <label>
              Позиции дела (пусто — общая работа)
              <Select
                multiple
                width="max"
                disabled={!isCoordinator}
                value={form.item_ids || []}
                options={data.product_items.map((i) => ({
                  value: i.id,
                  content:
                    i.name + (i.designation ? " / " + i.designation : ""),
                }))}
                onUpdate={(v) => fields("item_ids", v)}
              />
            </label>
            <label>
              Тип
              {one(
                form.kind || "task",
                kinds,
                (v) => fields("kind", v),
                !isCoordinator,
              )}
            </label>
            <label>
              Фаза
              {one(
                form.phase || "prepare",
                phases,
                (v) => fields("phase", v),
                !isCoordinator,
              )}
            </label>
            <label>
              Родительский этап
              {one(
                form.parent_id || "",
                [
                  { value: "", content: "Верхний уровень" },
                  ...data.nodes
                    .filter(
                      (n) =>
                        n.kind === "stage" &&
                        n.id !== node?.id &&
                        n.phase === (form.phase || "prepare"),
                    )
                    .map((n) => ({ value: n.id, content: n.title })),
                ],
                (v) => fields("parent_id", v || null),
                !isCoordinator,
              )}
            </label>
            <label>
              Что и зачем
              <textarea
                value={form.description || ""}
                onChange={(e) => fields("description", e.target.value)}
                disabled={!isCoordinator}
              />
            </label>
            <label>
              Условие завершения
              <textarea
                value={form.completion || ""}
                onChange={(e) => fields("completion", e.target.value)}
                disabled={!isCoordinator}
              />
            </label>
            <label>
              Нормативное основание или внутренняя рекомендация
              <textarea
                value={form.basis || ""}
                onChange={(e) => fields("basis", e.target.value)}
                disabled={!isCoordinator}
              />
            </label>
            <label>
              Ответственный
              {one(
                form.assignee_id ? String(form.assignee_id) : "",
                [
                  { value: "", content: "Не назначен" },
                  ...data.participants.map((p) => ({
                    value: String(p.id),
                    content: p.name || p.username,
                  })),
                ],
                (v) => fields("assignee_id", v ? Number(v) : null),
                !isCoordinator,
              )}
            </label>
            <label>
              Плановый срок
              <input
                type="date"
                value={form.due_date || ""}
                onChange={(e) => fields("due_date", e.target.value || null)}
                disabled={!isCoordinator}
              />
            </label>
            <label>
              <input
                type="checkbox"
                checked={form.required !== false}
                onChange={(e) => fields("required", e.target.checked)}
                disabled={!isCoordinator}
              />{" "}
              Обязательная работа
            </label>
            <label>
              Условия зависимостей
              {one(
                form.dependency_mode || "all",
                [
                  { value: "all", content: "Нужны все предпосылки" },
                  { value: "any", content: "Достаточно одной альтернативы" },
                ],
                (v) => fields("dependency_mode", v),
                !isCoordinator,
              )}
            </label>
            {isCoordinator && (
              <Button
                view="action"
                loading={busy}
                onClick={async () => {
                  const r = await act(create ? "node.create" : "node.update", {
                    ...form,
                    node_id: node?.id,
                  });
                  if (r) {
                    setCreate(false);
                    if (create) {
                      const n = r.nodes.find(
                        (n) => !data.nodes.some((old) => old.id === n.id),
                      );
                      if (n) choose(n, r.plan?.revision ?? null);
                    }
                  }
                }}
              >
                Сохранить параметры
              </Button>
            )}
            {node && (
              <>
                <h3>Предпосылки</h3>
                <Select
                  width="max"
                  multiple
                  value={form.prerequisites || []}
                  options={data.nodes
                    .filter((n) => n.id !== node.id)
                    .map((n) => ({ value: n.id, content: n.title }))}
                  onUpdate={(v) => fields("prerequisites", v)}
                  disabled={!isCoordinator}
                />
                {isCoordinator && (
                  <Button
                    disabled={busy}
                    onClick={() =>
                      void act("dependencies.set", {
                        node_id: node.id,
                        prerequisites: form.prerequisites || [],
                      })
                    }
                  >
                    Сохранить зависимости
                  </Button>
                )}
                {node.kind !== "stage" && (
                  <>
                    <h3>Результат работы</h3>
                    <p className="muted">
                      {node.result || "Результат ещё не зафиксирован."}
                    </p>
                    <textarea
                      aria-label="Результат или обоснование"
                      value={result}
                      onChange={(e) => setResult(e.target.value)}
                      placeholder="Что выполнено, где подтверждение; для исключения — обоснование"
                      disabled={!canWork}
                    />
                    <div className="workflow-buttons">
                      {canWork && (
                        <>
                          <Button
                            disabled={busy}
                            onClick={() => void changeState("active")}
                          >
                            Начать
                          </Button>
                          <Button
                            disabled={busy}
                            onClick={() => void changeState("review")}
                          >
                            На проверку
                          </Button>
                          <Button
                            disabled={busy}
                            onClick={() => void changeState("todo")}
                          >
                            Вернуть в работу
                          </Button>
                        </>
                      )}
                      {isCoordinator && (
                        <>
                          <Button
                            disabled={busy || !result.trim()}
                            view="action"
                            onClick={() => void changeState("done")}
                          >
                            Подтвердить результат
                          </Button>
                          <Button
                            disabled={busy || !result.trim()}
                            onClick={() => void changeState("skipped")}
                          >
                            Не требуется
                          </Button>
                          {node.kind === "external" && (
                            <>
                              <Button
                                disabled={busy}
                                onClick={() => void changeState("waiting")}
                              >
                                Ожидать результат
                              </Button>
                              <Button
                                disabled={busy || !result.trim()}
                                onClick={() => void changeState("refused")}
                              >
                                Зафиксировать отказ
                              </Button>
                            </>
                          )}
                        </>
                      )}
                    </div>
                  </>
                )}
                <h3>Доказательства</h3>
                {node.evidence.map((e) => (
                  <div className="workflow-evidence" key={e.id}>
                    <strong>
                      {e.name} · версия {e.number}
                    </strong>
                    <p>
                      {e.locator} · {e.claim}
                    </p>
                    <small>
                      {!e.current
                        ? "Версия устарела"
                        : e.accepted
                          ? "Подтверждено проверяющим"
                          : "Ожидает проверки"}
                    </small>
                    <a href={"/719/api/documents/" + e.version_id + "/download"}>
                      Скачать версию
                    </a>
                    {isCoordinator && !e.accepted && e.current && (
                      <Button
                        disabled={busy}
                        onClick={() =>
                          void act("evidence.accept", { evidence_id: e.id })
                        }
                      >
                        Подтвердить доказательство
                      </Button>
                    )}
                  </div>
                ))}
                {canWork && (
                  <>
                    <label>
                      Актуальный документ
                      {one(
                        version,
                        data.documents.map((d) => ({
                          value: d.id,
                          content: d.name + " · версия " + d.number,
                        })),
                        setVersion,
                      )}
                    </label>
                    <TextInput
                      placeholder="Страница, раздел или ячейка"
                      value={locator}
                      onUpdate={setLocator}
                    />
                    <textarea
                      placeholder="Какой факт подтверждает этот фрагмент"
                      value={claim}
                      onChange={(e) => setClaim(e.target.value)}
                    />
                    <Button
                      disabled={
                        busy || !version || !locator.trim() || !claim.trim()
                      }
                      onClick={async () => {
                        if (
                          await act("evidence.add", {
                            node_id: node.id,
                            version_id: version,
                            locator,
                            claim,
                          })
                        ) {
                          setClaim("");
                          setLocator("");
                        }
                      }}
                    >
                      Привязать доказательство
                    </Button>
                  </>
                )}
              </>
            )}
          </aside>
        )}
      </div>
      <section className="card workflow-bottom">
        <h2>Комплекты и внешние события</h2>
        <p className="muted">
          Сведения о ГИСП здесь фиксирует пользователь. Автоматический обмен не
          подключён. Событие не подтверждает независимую проверку его источника
          системой.
        </p>
        {data.packages.map((p) => (
          <div className="admin-row" key={p.id}>
            <span>
              {new Date(p.created_at).toLocaleString("ru-RU")}
              <small className="cell-sub">SHA256 {p.sha256}</small>
            </span>
            <a href={base + "/packages/" + p.id + "/download"}>
              Скачать зафиксированный комплект
            </a>
          </div>
        ))}
        {isCoordinator && (
          <details>
            <summary>
              Зарегистрировать отправку, замечание или результат
            </summary>
            <div className="workflow-event-form">
              <label>
                Тип события{one(eventKind, eventKinds, setEventKind)}
              </label>
              <label>
                Связанный узел
                {one(
                  selected || "",
                  [
                    { value: "", content: "Не выбран" },
                    ...data.nodes
                      .filter((n) => n.kind !== "stage")
                      .map((n) => ({ value: n.id, content: n.title })),
                  ],
                  setSelected,
                )}
              </label>
              <label>
                Комплект
                {one(
                  packageId,
                  [
                    { value: "", content: "Без комплекта" },
                    ...data.packages.map((p) => ({
                      value: p.id,
                      content: new Date(p.created_at).toLocaleString("ru-RU"),
                    })),
                  ],
                  setPackageId,
                )}
              </label>
              <label>
                Номер, ссылка или иной идентификатор источника
                <TextInput value={reference} onUpdate={setReference} />
              </label>
              <label>
                Дата события
                <input
                  type="datetime-local"
                  value={eventDate}
                  onChange={(e) => setEventDate(e.target.value)}
                />
              </label>
              <label>
                Содержание и подтверждение
                <textarea
                  value={eventDetails}
                  onChange={(e) => setEventDetails(e.target.value)}
                />
              </label>
              <Button
                disabled={busy || !reference || !eventDetails || !eventDate}
                onClick={async () => {
                  if (
                    await act("external.record", {
                      kind: eventKind,
                      node_id: selected,
                      package_id: packageId || null,
                      reference,
                      details: eventDetails,
                      occurred_at: new Date(eventDate).toISOString(),
                    })
                  ) {
                    setReference("");
                    setEventDetails("");
                  }
                }}
              >
                Записать событие
              </Button>
            </div>
          </details>
        )}
        {data.external_events.map((e) => (
          <div className="workflow-evidence" key={e.id}>
            <strong>
              {eventKinds.find((k) => k.value === e.kind)?.content} ·{" "}
              {e.reference}
            </strong>
            <p>{e.details}</p>
            <small>
              Дата события: {new Date(e.occurred_at).toLocaleString("ru-RU")} ·
              Внёс {e.recorded_by} · Получено из ввода пользователя
            </small>
          </div>
        ))}
        {isCoordinator && (
          <details>
            <summary>Сохранить структуру как шаблон организации</summary>
            <p className="muted">
              Сохраняются работы, условия и зависимости. Исполнители, документы,
              результаты и согласования не копируются. Шаблон не получает
              автоматического нормативного одобрения.
            </p>
            <div className="admin-row">
              <TextInput
                value={templateName}
                onUpdate={setTemplateName}
                placeholder="Название шаблона"
              />
              <Button
                disabled={busy || !templateName.trim()}
                onClick={() =>
                  void act("template.save", { title: templateName })
                }
              >
                Сохранить шаблон
              </Button>
            </div>
          </details>
        )}
      </section>
      <Modal container={window.document.querySelector<HTMLElement>(".pp719-module") || undefined} open={planOpen} onClose={() => setPlanOpen(false)}>
        <div className="case-form">
          <h2>Основание маршрута</h2>
          {error && (
            <div className="error" role="alert">
              {error}
            </div>
          )}
          <p className="muted">
            Координатор подтверждает применимость, полноту структуры и
            актуальность оснований. Общий каркас не заменяет предметную
            проверку.
          </p>
          <label>Основание{one(route, routes, setRoute, !isCoordinator)}</label>
          <label>
            Обоснование и ссылки на применимые нормы
            <textarea
              value={basis}
              onChange={(e) => setBasis(e.target.value)}
              disabled={!isCoordinator}
            />
          </label>
          <label>
            Планируемая дата подачи
            <input
              type="date"
              value={targetDate}
              onChange={(e) => setTargetDate(e.target.value)}
              disabled={!isCoordinator}
            />
          </label>
          {isCoordinator && (
            <>
              <Button
                loading={busy}
                onClick={() =>
                  void act("plan.update", {
                    route,
                    basis,
                    target_date: targetDate,
                  })
                }
              >
                Сохранить основание
              </Button>
              <Button
                disabled={busy || !data.plan.basis || !data.plan.target_date}
                onClick={() => void act("plan.confirm")}
              >
                Подтвердить состав маршрута
              </Button>
            </>
          )}
          <Button onClick={() => setPlanOpen(false)}>Закрыть</Button>
        </div>
      </Modal>
    </div>
  );
}
