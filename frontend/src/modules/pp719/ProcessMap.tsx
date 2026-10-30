import { useEffect, useState } from "react";
import { Button } from "@gravity-ui/uikit";
import { request } from "./api";
import type { RouteStage } from "./GuidedRoute";
type Node = {
  id: string;
  parent_id: string | null;
  kind: string;
  title: string;
  state: string;
  state_label: string;
  description: string;
  due_date: string | null;
  assignee: string;
  prerequisites: string[];
  reason: string[];
};
type Process = {
  nodes: Node[];
  summary: {
    completed: number;
    required: number;
    blocked: number;
    review: number;
  };
  plan: unknown;
};
const colors: Record<string, string> = {
  done: "#e2f5e8",
  skipped: "#edf1f3",
  blocked: "#ffe4e4",
  stale: "#ffe4e4",
  review: "#fff0b4",
  active: "#fff0b4",
  available: "#e5efff",
  waiting: "#edf1f3",
};
const formNames: Record<string, string> = {
  "passport-v1": "Паспорт продукции",
  "requirements-v1": "Матрица требований",
  "production-v1": "Сведения о производстве",
  "checklist-v1": "Лист проверки",
  "cover-v1": "Сопроводительное письмо",
  "response-v1": "Ответ на замечания",
};
export function ProcessMap({
  caseId,
  onOpen,
  onForms,
  onSources,
  onRoute,
}: {
  caseId: string;
  onOpen: (id: string) => void;
  onForms: () => void;
  onSources: () => void;
  onRoute: () => void;
}) {
  const [data, setData] = useState<Process | null>(null);
  const [stages, setStages] = useState<RouteStage[]>([]);
  const [selected, setSelected] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  useEffect(() => {
    void Promise.all([
      request<Process>(`/719/api/cases/${caseId}/process`),
      request<{ proposal: { definition: { stages: RouteStage[] } } | null }>(
        `/719/api/cases/${caseId}/route`,
      ),
    ])
      .then(([p, r]) => {
        setData(p);
        setStages(r.proposal?.definition.stages || []);
      })
      .catch((e) => setError(e.message));
  }, [caseId]);
  const nodes = data?.nodes.filter((n) => n.kind === "stage") || [];
  const chosen = nodes.find((n) => n.id === selected);
  const children = data?.nodes.filter((n) => n.parent_id === selected) || [];
  const specification = stages.find((s) => s.title === chosen?.title);
  const next = data?.nodes.find(
    (n) =>
      n.kind !== "stage" &&
      ["available", "active", "review", "stale"].includes(n.state),
  );
  const pos = (i: number) => ({
    x: 20 + (i % 3) * 390,
    y: 30 + Math.floor(i / 3) * 145,
  });
  const edges = new Set<string>();
  for (const task of data?.nodes || []) {
    const to = nodes.findIndex((n) => n.id === task.parent_id);
    if (to < 0) continue;
    for (const key of task.prerequisites) {
      const prerequisite = data?.nodes.find((n) => n.id === key);
      const from = nodes.findIndex(
        (n) =>
          n.id ===
          (prerequisite?.kind === "stage" ? key : prerequisite?.parent_id),
      );
      if (from >= 0 && from !== to) edges.add(`${from}:${to}`);
    }
  }
  return (
    <section className="process-map">
      <h2>Дорожная карта продукции</h2>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      {!data ? (
        <p>Загружаем этапы…</p>
      ) : !data.plan ? (
        <div>
          <p>
            Ответьте на несколько вопросов и проверьте предложение маршрута.
            После принятия здесь появится граф этапов.
          </p>
          <Button view="action" onClick={onRoute}>
            Подобрать маршрут
          </Button>
        </div>
      ) : (
        <>
          <p>
            <strong>
              {data.summary.completed} из {data.summary.required}
            </strong>{" "}
            подготовительных работ завершено · {data.summary.blocked} блокировок
            · {data.summary.review} ожидают проверки.
          </p>
          {next && (
            <p className="next-action">
              <strong>Следующее действие:</strong> {next.title}{" "}
              <Button onClick={() => onOpen(next.id)}>Открыть работу</Button>
            </p>
          )}
          <p>
            Стрелка означает: результат предыдущего этапа нужен для следующего.
            Выберите этап, чтобы увидеть сведения и документы.
          </p>
          <div className="map-scroll">
            <svg
              viewBox={`0 0 1190 ${Math.ceil(nodes.length / 3) * 145 + 25}`}
              role="group"
              aria-label="Граф этапов и зависимостей"
            >
              <defs>
                <marker
                  id="routeArrow"
                  markerWidth="8"
                  markerHeight="8"
                  refX="7"
                  refY="3"
                  orient="auto"
                >
                  <path d="M0,0 L7,3 L0,6" fill="#777" />
                </marker>
              </defs>
              {[...edges].map((key) => {
                const [f, t] = key.split(":").map(Number);
                const a = pos(f),
                  b = pos(t);
                return (
                  <path
                    key={key}
                    d={`M${a.x + 170},${a.y + 100} L${a.x + 170},${a.y + 120} L${b.x + 170},${b.y + 120} L${b.x + 170},${b.y}`}
                    fill="none"
                    stroke="#85898f"
                    strokeWidth="1.5"
                    markerEnd="url(#routeArrow)"
                  />
                );
              })}
              {nodes.map((n, i) => {
                const p = pos(i);
                const words = n.title.split(" ");
                const lines: string[] = [];
                let line = "";
                for (const word of words) {
                  if ((line + " " + word).length > 29) {
                    lines.push(line);
                    line = word;
                  } else line += (line ? " " : "") + word;
                }
                if (line) lines.push(line);
                return (
                  <g
                    key={n.id}
                    role="button"
                    tabIndex={0}
                    aria-label={n.title + ": " + n.state_label}
                    onClick={() => setSelected(n.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        setSelected(n.id);
                      }
                    }}
                    style={{ cursor: "pointer" }}
                  >
                    <rect
                      x={p.x}
                      y={p.y}
                      width="340"
                      height="100"
                      rx="10"
                      fill={colors[n.state] || "#f2f3f4"}
                      stroke={selected === n.id ? "#967500" : "#bcc1c7"}
                      strokeWidth={selected === n.id ? 3 : 1}
                    />
                    {lines.slice(0, 3).map((line, j) => (
                      <text
                        key={j}
                        x={p.x + 15}
                        y={p.y + 24 + j * 20}
                        fontSize="16"
                        fill="#202124"
                      >
                        {line}
                      </text>
                    ))}
                    <text
                      x={p.x + 15}
                      y={p.y + 88}
                      fontSize="13"
                      fill="#626870"
                    >
                      {n.state_label}
                    </text>
                  </g>
                );
              })}
            </svg>
          </div>
          <p className="map-legend">
            Зелёный — выполнено · жёлтый — работа или проверка · красный —
            блокировка или пересмотр · синий — можно выполнять.
          </p>
          {chosen && (
            <article className="stage-panel">
              <h3>{chosen.title}</h3>
              <p>{chosen.description}</p>
              {specification && (
                <>
                  <h4>Какие сведения нужны</h4>
                  <ul>
                    {specification.inputs.map((s) => (
                      <li key={s}>{s}</li>
                    ))}
                  </ul>
                  <h4>Что подготовит система</h4>
                  <p>
                    {specification.forms
                      .map((k) => formNames[k] || k)
                      .join("; ") ||
                      "Учёт подтверждающих материалов и результата этапа."}
                  </p>
                </>
              )}
              <h4>Работы и результаты</h4>
              {children.map((n) => (
                <div className="fact-row" key={n.id}>
                  <div>
                    <strong>{n.title}</strong>
                    <small>
                      {n.state_label} ·{" "}
                      {n.assignee || "Ответственный не назначен"}
                      {n.due_date ? " · до " + n.due_date : ""}
                    </small>
                    <p>{n.reason.join("; ")}</p>
                  </div>
                  <Button onClick={() => onOpen(n.id)}>Открыть</Button>
                </div>
              ))}
              <div className="guided-actions">
                <Button onClick={onSources}>
                  Загрузить и проверить сведения
                </Button>
                <Button onClick={onForms}>Документы этапа</Button>
                {specification && specification.forms.length > 0 && (
                  <Button
                    view="action"
                    loading={busy}
                    onClick={async () => {
                      setBusy(true);
                      setError("");
                      try {
                        const r = await request<{
                          created: number;
                          missing: string[];
                        }>(`/719/api/cases/${caseId}/prepare-stage`, {
                          method: "POST",
                          body: JSON.stringify({ stage_id: chosen.id }),
                        });
                        setNotice(
                          `Подготовлено проектов: ${r.created}.` +
                            (r.missing.length
                              ? " Заполните во вкладке документов: " +
                                r.missing.join("; ")
                              : " Проверьте проекты и направьте на согласование."),
                        );
                      } catch (e) {
                        setError(
                          e instanceof Error
                            ? e.message
                            : "Не удалось подготовить проекты.",
                        );
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    Подготовить проекты по сведениям дела
                  </Button>
                )}
              </div>
            </article>
          )}
        </>
      )}
    </section>
  );
}
