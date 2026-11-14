import { useConfirm } from "./Confirm";
import { useEffect, useRef, useState } from "react";
import {
  api,
  id,
  str,
  type Collection,
  type Item,
  type Project,
  type User,
} from "./model";
import { BpmnEditor, type BpmnHandle } from "./BpmnEditor";
import { NotationEditor } from "./NotationEditor";
import {
  NOTATIONS,
  bpmnFromGraph,
  draftGraph,
  emptyBpmn,
  parseGraph,
  bpmnIssues,
  graphIssues,
  type DiagramGraph,
} from "./diagramDraft";

type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult:
    | ((e: {
        results: { isFinal: boolean; 0: { transcript: string } }[];
        resultIndex: number;
      }) => void)
    | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};
const Speech =
  (
    window as unknown as {
      SpeechRecognition?: new () => Recognition;
      webkitSpeechRecognition?: new () => Recognition;
    }
  ).SpeechRecognition ||
  (window as unknown as { webkitSpeechRecognition?: new () => Recognition })
    .webkitSpeechRecognition;
export function downloadText(text: string, name: string, type = "text/plain") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function ProcessStudio({
  project,
  user,
  onProject,
  onEdit,
  onDirty,
}: {
  project: Project;
  user: User;
  onProject: (p: Project) => void;
  onEdit: (kind: Collection, item?: Item, initial?: Partial<Item>) => void;
  onDirty: (dirty: boolean) => void;
}) {
  const ask = useConfirm();
  const data = project.state;
  const initialProcess = data.processes.some(
    (p) => p.id === location.hash.split("/")[1],
  )
    ? location.hash.split("/")[1]
    : "";
  const initialDiagram =
    data.process_diagrams.find(
      (d) =>
        d.process_id === initialProcess && d.id === location.hash.split("/")[2],
    ) || data.process_diagrams.find((d) => d.process_id === initialProcess);
  const [processId, setProcessId] = useState(initialProcess);
  const [search, setSearch] = useState("");
  const [diagram, setDiagram] = useState<Item | null>(initialDiagram || null);
  const [graph, setGraph] = useState<DiagramGraph>(
    initialDiagram && initialDiagram.notation !== "bpmn"
      ? parseGraph(
          str(initialDiagram, "content"),
          str(initialDiagram, "notation"),
        )
      : { nodes: [], edges: [] },
  );
  const [xml, setXml] = useState(
    initialDiagram?.notation === "bpmn" ? str(initialDiagram, "content") : "",
  );
  const [dirty, setDirty] = useState(false);
  const [version, setVersion] = useState(
    initialDiagram ? data.object_meta[initialDiagram.id]?.version || 0 : 0,
  );
  const [notation, setNotation] = useState(
    initialDiagram ? str(initialDiagram, "notation") : "bpmn",
  );
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [focusMode, setFocusMode] = useState(false);
  const [checks, setChecks] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState(
    initialDiagram ? str(initialDiagram, "source_text") : "",
  );
  const [listening, setListening] = useState(false);
  const speech = useRef<Recognition | null>(null);
  const bpmn = useRef<BpmnHandle>(null);
  const file = useRef<HTMLInputElement>(null);
  const canEdit = user.role !== "viewer";
  const process = data.processes.find((p) => p.id === processId);
  const views = data.process_diagrams.filter((d) => d.process_id === processId);
  useEffect(() => {
    onDirty(dirty);
    return () => onDirty(false);
  }, [dirty]);
  useEffect(() => () => speech.current?.stop(), []);
  const saveLatest = useRef<() => Promise<void>>(async () => {});
  saveLatest.current = save;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        if (canEdit && diagram && dirty && !busy) void saveLatest.current();
      }
      if (e.key === "Escape") setFocusMode(false);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [canEdit, diagram, dirty, busy]);
  async function check() {
    try {
      setChecks(
        notation === "bpmn"
          ? bpmnIssues(await bpmn.current!.xml())
          : graphIssues(graph, notation),
      );
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function mayLeave() {
    return (
      !dirty ||
      (await ask(
        "В схеме есть несохранённые изменения. Перейти без сохранения?",
      ))
    );
  }
  async function openProcess(row: Item | null) {
    if (!(await mayLeave())) return;
    setProcessId(row?.id || "");
    setDiagram(null);
    setDirty(false);
    setError("");
    setMessage("");
    setText("");
    window.history.replaceState(
      null,
      "",
      row ? `#processes/${row.id}` : "#processes",
    );
    if (row) {
      const first = data.process_diagrams.find((d) => d.process_id === row.id);
      if (first) loadDiagram(first);
    }
  }
  function loadDiagram(row: Item) {
    window.history.replaceState(
      null,
      "",
      `#processes/${row.process_id}/${row.id}`,
    );
    setChecks(null);
    setDiagram(structuredClone(row));
    setText(str(row, "source_text"));
    setVersion(data.object_meta[row.id]?.version || 0);
    setNotation(str(row, "notation"));
    setXml(row.notation === "bpmn" ? str(row, "content") : "");
    setGraph(
      row.notation === "bpmn"
        ? { nodes: [], edges: [] }
        : parseGraph(str(row, "content"), str(row, "notation")),
    );
    setDirty(false);
    setError("");
    setMessage("");
  }
  async function createDiagram() {
    if (!process || !(await mayLeave())) return;
    const value = {
      id: id(),
      name: `${str(process, "name")} · ${NOTATIONS[notation]}`,
      process_id: process.id,
      notation,
      content:
        notation === "bpmn"
          ? emptyBpmn(str(process, "name"))
          : JSON.stringify({
              nodes: [],
              edges: [],
              lanes: notation === "crossfunctional" ? ["Участник"] : [],
            }),
    };
    loadDiagram(value);
    setVersion(0);
    setDirty(true);
  }
  async function save() {
    if (!diagram) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      const content =
        notation === "bpmn" ? await bpmn.current!.xml() : JSON.stringify(graph);
      const item = { ...diagram, content };
      const next = await api<Project>(
        `projects/${project.id}/objects/process_diagrams/${diagram.id}`,
        { version, item },
        "PUT",
      );
      onProject(next);
      setVersion(next.state.object_meta[diagram.id].version);
      setDiagram(item);
      setDirty(false);
      setMessage("Схема сохранена");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function deleteDiagram() {
    if (
      !diagram ||
      !(await ask(
        "Удалить схему из процесса? Сам процесс и другие схемы сохранятся.",
        "Удалить схему",
      ))
    )
      return;
    setBusy(true);
    setError("");
    try {
      if (version > 0)
        onProject(
          await api<Project>(
            `projects/${project.id}/objects/process_diagrams/${diagram.id}`,
            { version, item: null },
            "PUT",
          ),
        );
      setDiagram(null);
      setDirty(false);
      setVersion(0);
      window.history.replaceState(null, "", `#processes/${processId}`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function generate() {
    if (!diagram || !process) return;
    if (
      dirty &&
      (version > 0 || !!diagram.source_text || graph.nodes.length > 0) &&
      !(await ask(
        "Заменить текущий черновик схемой из описания? Сохранённая версия останется в истории.",
      ))
    )
      return;
    setError("");
    setMessage("");
    try {
      const generated = draftGraph(
        text,
        notation === "bpmn" ? "flowchart" : notation,
      );
      if (notation === "bpmn") {
        const next = bpmnFromGraph(generated, str(process, "name"));
        await bpmn.current!.load(next);
        setXml(next);
      } else setGraph(generated);
      setDiagram({
        ...diagram,
        source_text: text,
        generation_method: "local_step_parser",
      });
      setDirty(true);
      setMessage(
        "Черновик создан. Проверьте действия, условия и ответственных перед сохранением.",
      );
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function voice() {
    if (listening) {
      speech.current?.stop();
      return;
    }
    if (!Speech) return;
    if (
      !(await ask(
        "Распознавание выполняет браузер. В зависимости от браузера аудио может передаваться его сервису. Разрешить голосовой ввод для этого описания?",
      ))
    )
      return;
    const recognition = new Speech();
    speech.current = recognition;
    recognition.lang = "ru-RU";
    recognition.continuous = true;
    recognition.interimResults = false;
    recognition.onresult = (e) => {
      let value = "";
      for (let i = e.resultIndex; i < e.results.length; i++)
        if (e.results[i].isFinal) value += e.results[i][0].transcript + ". ";
      setText((t) => `${t}${t ? "\n" : ""}${value.trim()}`);
    };
    recognition.onerror = (e) => {
      setError(
        `Голосовой ввод недоступен: ${e.error}. Введите описание текстом.`,
      );
      setListening(false);
    };
    recognition.onend = () => setListening(false);
    try {
      recognition.start();
      setListening(true);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function importDiagram(selected: File) {
    setError("");
    try {
      if (selected.size > 2_000_000)
        throw new Error("Файл схемы превышает 2 МБ");
      if (!(await mayLeave())) return;
      const content = await selected.text();
      if (notation === "bpmn") {
        if (/<!DOCTYPE|<!ENTITY/i.test(content))
          throw new Error("DTD и XML сущности не разрешены");
        await bpmn.current!.load(content);
        setXml(content);
      } else {
        const next = parseGraph(content, notation);
        setGraph(next);
      }
      setDirty(true);
      setMessage("Файл открыт. Проверьте схему и сохраните изменения.");
    } catch (e) {
      setError((e as Error).message);
    }
  }
  async function legacy() {
    if (!process) return;
    if (!(await mayLeave())) return;
    const rows = data.process_steps.filter(
      (s) => s.process_id === process.id && !s.scenario_id,
    );
    const nodes = rows.map((s, i) => ({
      id: s.id,
      type: "studio",
      position: { x: Number(s.x) || i * 240 + 80, y: Number(s.y) || 100 },
      data: {
        label: str(s, "name"),
        kind: s.kind === "decision" ? "decision" : "activity",
      },
    }));
    const ids = new Set(nodes.map((n) => n.id));
    const edges = data.process_flows
      .filter(
        (e) => ids.has(str(e, "from_step_id")) && ids.has(str(e, "to_step_id")),
      )
      .map((e) => ({
        id: e.id,
        source: str(e, "from_step_id"),
        target: str(e, "to_step_id"),
        label: str(e, "name"),
      }));
    const row = {
      id: id(),
      name: `${str(process, "name")} · Исходная схема`,
      process_id: process.id,
      notation: "flowchart",
      content: JSON.stringify({ nodes, edges }),
      source_kind: "legacy_process_steps",
    };
    loadDiagram(row);
    setVersion(0);
    setDirty(canEdit);
  }
  if (!process)
    return (
      <section className="process-register">
        <div className="section-tools">
          <div className="search-input">
            <input
              aria-label="Найти процесс"
              placeholder="Найти процесс"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          {canEdit && (
            <button className="primary" onClick={() => onEdit("processes")}>
              Добавить процесс
            </button>
          )}
        </div>
        <div className="process-list-head">
          <span>Процесс</span>
          <span>Схемы</span>
          <span>Подразделение</span>
        </div>
        {data.processes
          .filter((p) =>
            str(p, "name").toLowerCase().includes(search.toLowerCase()),
          )
          .map((row) => (
            <button
              key={row.id}
              className="process-list-row"
              onClick={() => openProcess(row)}
            >
              <span>
                <strong>{str(row, "name")}</strong>
                <small>
                  {str(row, "description") || "Описание не добавлено"}
                </small>
              </span>
              <span>
                {data.process_diagrams.filter((d) => d.process_id === row.id)
                  .length ||
                  (data.process_steps.some(
                    (s) => s.process_id === row.id && !s.scenario_id,
                  )
                    ? "Исходная схема"
                    : "Нет схем")}
              </span>
              <span>
                {data.units.find((u) => u.id === row.unit_id)?.name ||
                  "Не указано"}
                <b>↗</b>
              </span>
            </button>
          ))}
        {!data.processes.length && (
          <div className="studio-empty">
            <h2>Процессы компании</h2>
            <p>
              Добавьте процесс, затем создайте для него одну или несколько схем.
            </p>
          </div>
        )}
        {data.processes.length > 0 &&
          !data.processes.some((p) =>
            str(p, "name").toLowerCase().includes(search.toLowerCase()),
          ) && <p className="studio-empty">Процессы не найдены</p>}
      </section>
    );
  return (
    <div className={`process-studio ${focusMode ? "studio-focused" : ""}`}>
      <div className="section-tools">
        <button className="text-button" onClick={() => openProcess(null)}>
          ← Все процессы
        </button>
        <h2>{str(process, "name")}</h2>
        {canEdit && (
          <button
            className="secondary small"
            onClick={() => onEdit("processes", process)}
          >
            Сведения о процессе
          </button>
        )}
      </div>
      <div className="studio-viewbar">
        <div className="tabbar">
          {views.map((row) => (
            <button
              key={row.id}
              className={diagram?.id === row.id ? "active" : ""}
              onClick={async () => {
                if (await mayLeave()) loadDiagram(row);
              }}
            >
              {str(row, "name")}
            </button>
          ))}
        </div>
        {canEdit && (
          <div className="studio-new-view">
            <select
              aria-label="Нотация новой схемы"
              value={notation}
              onChange={(e) => setNotation(e.target.value)}
              disabled={!!diagram}
            >
              <option value="bpmn">BPMN 2.0</option>
              {Object.entries(NOTATIONS)
                .filter(([k]) => k !== "bpmn")
                .map(([key, name]) => (
                  <option key={key} value={key}>
                    {name}
                  </option>
                ))}
            </select>
            {diagram ? (
              <button
                className="secondary small"
                onClick={async () => {
                  if (await mayLeave()) {
                    setDiagram(null);
                    setDirty(false);
                  }
                }}
              >
                Новая схема
              </button>
            ) : (
              <button className="primary small" onClick={createDiagram}>
                Создать схему
              </button>
            )}
          </div>
        )}
      </div>
      {!diagram ? (
        <div className="studio-empty">
          <h3>
            {views.length
              ? "Выберите схему или создайте новую"
              : "Схем пока нет"}
          </h3>
          <p>
            Для одного процесса можно сохранить разные представления. Каждая
            схема редактируется отдельно.
          </p>
          {data.process_steps.some(
            (s) => s.process_id === process.id && !s.scenario_id,
          ) && (
            <button className="secondary" onClick={legacy}>
              Открыть исходную блок схему
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="studio-toolbar">
            <button
              className="secondary small"
              onClick={() => setFocusMode(!focusMode)}
            >
              {focusMode ? "Выйти из режима схемы" : "На весь экран"}
            </button>
            <button className="secondary small" onClick={check}>
              Проверить структуру
            </button>
            <input
              aria-label="Название схемы"
              className="diagram-title"
              value={str(diagram, "name")}
              disabled={!canEdit}
              onChange={(e) => {
                setDiagram({ ...diagram, name: e.target.value });
                setDirty(true);
              }}
            />
            <span className="muted">
              {NOTATIONS[notation]}
              {dirty ? " · Есть изменения" : ""}
            </span>
            {notation === "bpmn" && (
              <>
                <button
                  className="secondary small"
                  onClick={() => bpmn.current?.fit()}
                >
                  Вместить
                </button>
                {canEdit && (
                  <>
                    <button
                      className="secondary small"
                      onClick={() => bpmn.current?.undo()}
                    >
                      Отменить
                    </button>
                    <button
                      className="secondary small"
                      onClick={() => bpmn.current?.redo()}
                    >
                      Повторить
                    </button>
                  </>
                )}
              </>
            )}
            <details className="studio-file-menu">
              <summary>Файл</summary>
              <div>
                {canEdit && (
                  <button onClick={() => file.current?.click()}>
                    Импорт {notation === "bpmn" ? "BPMN XML" : "JSON схемы"}
                  </button>
                )}
                <button
                  onClick={async () => {
                    try {
                      downloadText(
                        notation === "bpmn"
                          ? await bpmn.current!.xml()
                          : JSON.stringify(graph, null, 2),
                        `${str(diagram, "name")}.${notation === "bpmn" ? "bpmn" : "json"}`,
                      );
                    } catch (e) {
                      setError((e as Error).message);
                    }
                  }}
                >
                  Скачать схему
                </button>
                {notation === "bpmn" && (
                  <button
                    onClick={async () => {
                      try {
                        downloadText(
                          await bpmn.current!.svg(),
                          `${str(diagram, "name")}.svg`,
                          "image/svg+xml",
                        );
                      } catch (e) {
                        setError((e as Error).message);
                      }
                    }}
                  >
                    Скачать SVG
                  </button>
                )}
                {canEdit && (
                  <button className="danger" onClick={deleteDiagram}>
                    Удалить схему
                  </button>
                )}
              </div>
            </details>
            {canEdit && (
              <button
                className="primary small"
                disabled={busy || !dirty}
                onClick={save}
              >
                {busy ? "Сохранение" : "Сохранить"}
              </button>
            )}
            <input
              type="file"
              hidden
              ref={file}
              accept={notation === "bpmn" ? ".bpmn,.xml" : ".json"}
              onChange={(e) => {
                if (e.target.files?.[0]) void importDiagram(e.target.files[0]);
                e.target.value = "";
              }}
            />
          </div>
          {checks !== null && (
            <div className="diagram-checks" role="status">
              <div className="inline-heading">
                <strong>
                  {checks.length
                    ? `Замечания: ${checks.length}`
                    : "Структурных замечаний не найдено"}
                </strong>
                <button
                  className="icon-button"
                  aria-label="Закрыть проверку"
                  onClick={() => setChecks(null)}
                >
                  ×
                </button>
              </div>
              <p className="muted">
                Проверка относится к состоянию схемы на момент нажатия. Это не
                полная проверка стандарта.
              </p>
              {checks.map((item, i) => (
                <p key={i}>{item}</p>
              ))}
            </div>
          )}
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          {message && (
            <p className="studio-message" role="status">
              {message}
            </p>
          )}
          {notation === "bpmn" ? (
            <BpmnEditor
              key={diagram.id}
              ref={bpmn}
              xml={xml}
              readOnly={!canEdit}
              onDirty={() => setDirty(true)}
              onError={setError}
            />
          ) : (
            <NotationEditor
              key={diagram.id}
              notation={notation}
              graph={graph}
              onChange={(next) => {
                setGraph(next);
                setDirty(true);
              }}
              readOnly={!canEdit}
            />
          )}
          {canEdit && (
            <section className="process-composer">
              <div className="inline-heading">
                <h3>Описать процесс</h3>
                <span className="muted">Черновик схемы из текста</span>
              </div>
              <textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                rows={3}
                placeholder={
                  "Опишите действия по порядку, каждое с новой строки.\n[Продажи] Принять заказ\nЕсли товар есть | Да: Подготовить отгрузку | Нет: Заказать товар"
                }
              />
              <div className="section-tools">
                <span className="muted">
                  Последовательность, роли в квадратных скобках и условия по
                  примеру. Сложные события и ветви уточняются в редакторе.
                </span>
                <button
                  className="secondary small"
                  disabled={!Speech}
                  title={
                    Speech
                      ? "Распознать речь средствами браузера"
                      : "В этом браузере распознавание речи недоступно"
                  }
                  onClick={voice}
                >
                  {listening ? "Остановить запись" : "Голосом"}
                </button>
                <button
                  className="primary small"
                  disabled={!text.trim()}
                  onClick={generate}
                >
                  Создать черновик
                </button>
              </div>
            </section>
          )}
        </>
      )}
    </div>
  );
}
