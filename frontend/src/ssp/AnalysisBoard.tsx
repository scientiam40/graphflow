import { useState } from "react";
import { str, type Collection, type Item, type Project } from "./model";
export const ANALYSIS_CATEGORIES: Record<string, Record<string, string>> = {
  swot: {
    strengths: "Сильные стороны",
    weaknesses: "Слабые стороны",
    opportunities: "Возможности",
    threats: "Угрозы",
  },
  pest: {
    political: "Политические факторы",
    economic: "Экономические факторы",
    social: "Социальные факторы",
    technological: "Технологические факторы",
  },
};
export function AnalysisBoard({
  project,
  kind,
  canEdit,
  onEdit,
}: {
  project: Project;
  kind: "swot" | "pest";
  canEdit: boolean;
  onEdit: (kind: Collection, row?: Item, initial?: Partial<Item>) => void;
}) {
  const [view, setView] = useState("board");
  const [filter, setFilter] = useState("");
  const rows = project.state.analysis_factors.filter(
    (f) => f.analysis === kind,
  );
  const categories = ANALYSIS_CATEGORIES[kind];
  const visible = rows.filter((f) =>
    str(f, "name").toLowerCase().includes(filter.toLowerCase()),
  );
  return (
    <div className="analysis-workspace">
      <div className="section-tools">
        <div className="tabbar">
          <button
            className={view === "board" ? "active" : ""}
            onClick={() => setView("board")}
          >
            Доска
          </button>
          <button
            className={view === "impact" ? "active" : ""}
            onClick={() => setView("impact")}
          >
            Влияние факторов
          </button>
        </div>
        <div className="search-input">
          <input
            aria-label="Найти фактор"
            placeholder="Найти фактор"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
        </div>
      </div>
      {view === "board" ? (
        <div className="analysis-grid">
          {Object.entries(categories).map(([key, label]) => {
            const items = visible.filter((f) => f.category === key);
            return (
              <section key={key} className="analysis-quadrant">
                <div className="inline-heading">
                  <div>
                    <span className="eyebrow">
                      {kind.toUpperCase()} · {items.length}
                    </span>
                    <h2>{label}</h2>
                  </div>
                  {canEdit && (
                    <button
                      className="secondary small"
                      onClick={() =>
                        onEdit("analysis_factors", undefined, {
                          analysis: kind,
                          category: key,
                          impact: 3,
                          likelihood: 3,
                        })
                      }
                    >
                      Добавить
                    </button>
                  )}
                </div>
                {items.map((f) => (
                  <button
                    key={f.id}
                    className="factor-card"
                    onClick={() => onEdit("analysis_factors", f)}
                  >
                    <div>
                      <strong>{str(f, "name")}</strong>
                      <span className="impact-label">
                        Влияние {str(f, "impact")}/5
                      </span>
                    </div>
                    {f.description && <p>{str(f, "description")}</p>}
                    {f.source && <small>Источник: {str(f, "source")}</small>}
                    {f.goal_id && (
                      <small>
                        Цель:{" "}
                        {str(
                          project.state.goals.find((g) => g.id === f.goal_id) ||
                            f,
                          "name",
                        )}
                      </small>
                    )}
                  </button>
                ))}
                {!items.length && (
                  <p className="quadrant-empty">
                    {filter
                      ? "Совпадений нет"
                      : "Добавьте фактор, его основание и оценку влияния."}
                  </p>
                )}
              </section>
            );
          })}
        </div>
      ) : (
        <section className="panel impact-overview">
          <h2>
            {kind === "pest"
              ? "Вероятность и влияние"
              : "Значимость факторов SWOT"}
          </h2>
          <p className="muted">
            Оценки задаёт команда по шкале от 1 до 5. Диаграмма показывает
            введённые оценки.
          </p>
          {kind === "pest" ? (
            <div className="impact-matrix">
              <span className="matrix-y">Влияние</span>
              <div className="matrix-plot">
                {visible.map((f, i) => (
                  <button
                    key={f.id}
                    title={`${str(f, "name")}: влияние ${f.impact}, вероятность ${f.likelihood}`}
                    style={{
                      left: `${(Number(f.likelihood) - 1) * 22 + 6 + ((i % 3) - 1) * 1.5}%`,
                      bottom: `${(Number(f.impact) - 1) * 22 + 6 + ((i % 3) - 1) * 1.5}%`,
                    }}
                    onClick={() => onEdit("analysis_factors", f)}
                  >
                    {i + 1}
                  </button>
                ))}
              </div>
              <span className="matrix-x">Вероятность</span>
            </div>
          ) : null}
          <div className="impact-bars">
            {[...visible]
              .sort((a, b) => Number(b.impact) - Number(a.impact))
              .map((f, i) => (
                <button
                  key={f.id}
                  onClick={() => onEdit("analysis_factors", f)}
                >
                  <span>
                    {kind === "pest" ? `${visible.indexOf(f) + 1}. ` : ""}
                    {str(f, "name")}
                  </span>
                  <div>
                    <i style={{ width: `${Number(f.impact) * 20}%` }} />
                  </div>
                  <small>
                    {str(f, "impact")}/5 · {categories[str(f, "category")]}
                  </small>
                  <b>{i + 1}</b>
                </button>
              ))}
          </div>
          {!visible.length && (
            <p className="quadrant-empty">
              Добавьте факторы на доске, чтобы сравнить их влияние.
            </p>
          )}
        </section>
      )}
    </div>
  );
}
