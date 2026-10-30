import { useEffect, useMemo, useState } from "react";
import {
  api,
  collectionNames,
  date,
  entityLabel,
  fields,
  newItem,
  str,
  type Collection,
  type Item,
  type Project,
  type User,
} from "./model";
import { Fields } from "./PropertyFields";
import "./enterprise.css";

const GROUPS: { name: string; kinds: Collection[] }[] = [
  {
    name: "Структура компании",
    kinds: ["units", "positions", "people", "appointments"],
  },
  {
    name: "Процессы и продукты",
    kinds: [
      "processes",
      "functions",
      "authorities",
      "responsibilities",
      "products",
    ],
  },
  {
    name: "Цели и показатели",
    kinds: [
      "perspectives",
      "goals",
      "goal_links",
      "metrics",
      "metric_links",
      "metric_plans",
      "observations",
    ],
  },
  {
    name: "Стратегический анализ",
    kinds: ["analysis_factors"],
  },
];
type Version = {
  version: number;
  at: string;
  actor: string;
  item: Item | null;
  decision: string;
  comment: string;
  approver: string;
};
type Related = {
  relation: string;
  direction: string;
  kind: Collection;
  item: Item;
};
const LABELS: Record<string, string> = {
  owner_id: "Ответственный сотрудник",
  owner_position_id: "Ответственная должность",
  person_id: "Назначенный сотрудник",
  position_id: "Должность",
  function_id: "Функция",
  authority_id: "Полномочие",
  process_id: "Процесс",
  goal_id: "Цель",
  metric_id: "Показатель",
  source_id: "Влияющая цель",
  target_id: "Зависимая цель",
  unit_id: "Подразделение",
  document_id: "Основание",
  source_document_id: "Исходный документ",
  evidence: "Доказательство",
  perspective_id: "Направление ССП",
  hierarchy_parent_id: "Иерархия целей",
  parent_unit_id: "Иерархия организации",
};

export function EnterpriseModel({
  project,
  user,
  onProject,
  onOpenPage,
}: {
  project: Project;
  user: User;
  onProject: (p: Project) => void;
  onOpenPage: (page: string) => void;
}) {
  const data = project.state;
  const initial = window.location.hash.split("/");
  const initialKind =
    GROUPS.flatMap((g) => g.kinds).find((k) => k === initial[1]) || "positions";
  const [kind, setKind] = useState<Collection>(initialKind);
  const [selected, setSelected] = useState(
    initial[2] || data[initialKind][0]?.id || "",
  );
  const [draft, setDraft] = useState<Item | null>(null);
  const [version, setVersion] = useState(0);
  const [tab, setTab] = useState("properties");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [comment, setComment] = useState("");
  const [versions, setVersions] = useState<Version[]>([]);
  const [related, setRelated] = useState<Related[]>([]);
  const [pending, setPending] = useState<{
    kind: Collection;
    id: string;
  } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const saved = data[kind].find((r) => r.id === selected);
  const meta = data.object_meta[selected];
  const dirty =
    !!draft && JSON.stringify(draft) !== JSON.stringify(saved || {});
  const canEdit =
    user.role !== "viewer" &&
    kind !== "documents" &&
    !(kind === "requirements" && !["admin", "expert"].includes(user.role)) &&
    !(kind === "facts" && saved?.confirmed);
  const canApprove =
    !!saved &&
    (user.role === "admin" ||
      (user.role === "expert" && kind === "requirements"));
  const path = `projects/${project.id}/objects/${kind}/${selected}`;

  function open(nextKind: Collection, itemId: string, force = false) {
    if (dirty && !force) {
      setPending({ kind: nextKind, id: itemId });
      return;
    }
    const item = data[nextKind].find((r) => r.id === itemId);
    setKind(nextKind);
    setSelected(itemId);
    setDraft(item ? structuredClone(item) : null);
    setVersion(data.object_meta[itemId]?.version || 0);
    setTab("properties");
    setError("");
    setMessage("");
    setComment("");
    setPending(null);
    setConfirmDelete(false);
    window.history.replaceState(
      null,
      "",
      itemId ? `#model/${nextKind}/${itemId}` : "#model",
    );
  }
  useEffect(() => {
    const item = data[kind].find((r) => r.id === selected);
    setDraft((current) =>
      item ? structuredClone(item) : current?.id === selected ? current : null,
    );
    setVersion(data.object_meta[selected]?.version || 0);
  }, [project.id, selected, kind]);
  useEffect(() => {
    if (!saved) {
      setVersions([]);
      setRelated([]);
      return;
    }
    let cancelled = false;
    Promise.all([
      api<Version[]>(path + "/history"),
      api<Related[]>(path + "/related"),
    ])
      .then(([v, r]) => {
        if (!cancelled) {
          setVersions(v);
          setRelated(r);
        }
      })
      .catch((e) => {
        if (!cancelled) setError(e.message);
      });
    return () => {
      cancelled = true;
    };
  }, [project.id, selected, kind, project.revision]);
  const rows = useMemo(
    () =>
      data[kind].filter((row) =>
        entityLabel(kind, row, data)
          .toLocaleLowerCase()
          .includes(query.toLocaleLowerCase()),
      ),
    [data, kind, query],
  );

  async function execute(job: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await job();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  function accept(updated: Project, itemId = selected) {
    onProject(updated);
    const item = updated.state[kind].find((r) => r.id === itemId);
    setDraft(item ? structuredClone(item) : null);
    setVersion(updated.state.object_meta[itemId]?.version || 0);
    setMessage("Изменения сохранены");
    setConfirmDelete(false);
  }
  async function save() {
    if (!draft) return;
    await execute(async () =>
      accept(await api<Project>(path, { version, item: draft }, "PUT")),
    );
  }
  function create() {
    if (dirty) {
      setError(
        "Сохраните или отмените текущие изменения перед добавлением записи.",
      );
      return;
    }
    const item = newItem(kind);
    setSelected(item.id);
    setDraft(item);
    setVersion(0);
    setTab("properties");
    setMessage("");
    setError("");
  }
  async function approve(decision: string) {
    if (dirty) {
      setError("Сначала сохраните изменения записи.");
      return;
    }
    await execute(async () => {
      const updated = await api<Project>(path + "/approve", {
        version,
        decision,
        comment,
      });
      accept(updated);
      setMessage(
        decision === "approved" ? "Версия согласована" : "Замечание сохранено",
      );
    });
  }
  const count = GROUPS.flatMap((g) => g.kinds).reduce(
    (total, key) => total + data[key].length,
    0,
  );
  const stats = [
    ["Записи", count],
    ["Должности", data.positions.length],
    ["Функции", data.functions.length],
    ["Связи целей", data.goal_links.length],
  ];
  return (
    <section className="enterprise-shell">
      <div className="model-strip">
        <div>
          <span className="model-live" />
          Справочники компании
          <span className="model-schema">Редактор</span>
        </div>
        <div className="model-strip-stats">
          {stats.map(([label, value]) => (
            <span key={label}>
              {label}: <b>{value}</b>
            </span>
          ))}
        </div>
      </div>
      <div className="model-workbench">
        <aside className="model-navigator">
          <div className="model-pane-title">
            Разделы<span>{count}</span>
          </div>
          {GROUPS.map((group) => (
            <div className="navigator-group" key={group.name}>
              <h3>{group.name}</h3>
              {group.kinds.map((key) => (
                <button
                  key={key}
                  className={key === kind ? "is-active" : ""}
                  onClick={() => {
                    setQuery("");
                    open(key, data[key][0]?.id || "");
                  }}
                >
                  <span className="navigator-type-icon">
                    {[
                      "goal_links",
                      "metric_links",
                      "responsibilities",
                      "appointments",
                    ].includes(key)
                      ? "↗"
                      : "◇"}
                  </span>
                  {collectionNames[key]}
                  <small>{data[key].length}</small>
                </button>
              ))}
            </div>
          ))}
          <div className="navigator-note">
            Записи используются в схемах и отчётах.
          </div>
        </aside>
        <section className="model-register">
          <header>
            <div>
              <span className="eyebrow">СПРАВОЧНИК</span>
              <h2>{collectionNames[kind]}</h2>
            </div>
            {canEdit && (
              <button
                className="primary small"
                onClick={create}
                disabled={busy}
              >
                + Добавить
              </button>
            )}
            {kind === "documents" && (
              <button
                className="secondary small"
                onClick={() => onOpenPage("documents")}
              >
                Загрузить документ
              </button>
            )}
          </header>
          <div className="register-search">
            <input
              aria-label="Поиск записей"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Найти запись"
            />
            <span>{rows.length}</span>
          </div>
          <div className="register-caption">
            <span>Запись</span>
            <span>Версия</span>
          </div>
          <div className="register-list">
            {rows.map((row) => (
              <button
                className={
                  "register-row " + (selected === row.id ? "is-selected" : "")
                }
                key={row.id}
                onClick={() => open(kind, row.id)}
              >
                <span className="register-object-symbol">
                  {kind === "positions" ? "▦" : kind === "goals" ? "◎" : "◇"}
                </span>
                <span>
                  <strong>{entityLabel(kind, row, data)}</strong>
                  <small>
                    {row.description
                      ? str(row, "description")
                      : row.period
                        ? str(row, "period")
                        : data.object_meta[row.id]?.decision === "approved"
                          ? "Версия согласована"
                          : "Карточка записи"}
                  </small>
                </span>
                <span className="object-version">
                  v{data.object_meta[row.id]?.version || 1}
                </span>
              </button>
            ))}
            {!rows.length && (
              <div className="register-empty">
                <span>◇</span>
                <h3>{query ? "Ничего не найдено" : "Записи не добавлены"}</h3>
                <p>
                  {query
                    ? "Попробуйте другой запрос."
                    : "Добавьте запись в этот справочник."}
                </p>
              </div>
            )}
          </div>
          <footer>
            <span>{collectionNames[kind]}</span>
            <span>Записей: {rows.length}</span>
          </footer>
        </section>
        <section className="model-inspector">
          {draft ? (
            <>
              <header>
                <div>
                  <span className="eyebrow">СВОЙСТВА ЗАПИСИ</span>
                  <h2>{entityLabel(kind, draft, data) || "Новая запись"}</h2>
                </div>
                <span
                  className={"object-status " + (meta?.decision || "draft")}
                >
                  {meta?.decision === "approved"
                    ? "Согласована"
                    : meta?.decision === "rejected"
                      ? "Замечания"
                      : saved
                        ? `Версия ${version}`
                        : "Новая"}
                </span>
              </header>
              <div className="inspector-tabs">
                {[
                  ["properties", "Свойства"],
                  ["relations", "Связи"],
                  ["versions", "История"],
                ].map(([key, label]) => (
                  <button
                    key={key}
                    className={tab === key ? "selected" : ""}
                    onClick={() => setTab(key)}
                  >
                    {label}
                    {key === "relations" && <small>{related.length}</small>}
                  </button>
                ))}
              </div>
              {pending && (
                <div className="inspector-alert">
                  Есть несохранённые изменения.
                  <div>
                    <button
                      className="secondary small"
                      onClick={() => setPending(null)}
                    >
                      Остаться
                    </button>
                    <button
                      className="primary small"
                      onClick={() => open(pending.kind, pending.id, true)}
                    >
                      Перейти без сохранения
                    </button>
                  </div>
                </div>
              )}
              {error && (
                <div className="inspector-error" role="alert">
                  {error}
                </div>
              )}
              {message && (
                <div className="inspector-message" role="status">
                  {message}
                </div>
              )}
              {tab === "properties" && (
                <>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      save();
                    }}
                  >
                    <fieldset
                      disabled={!canEdit || busy}
                      className="card-fields"
                    >
                      <Fields
                        schema={fields(kind, data)}
                        value={draft}
                        set={setDraft}
                      />
                    </fieldset>
                    {kind === "documents" && (
                      <div className="inspector-document">
                        <p>{str(draft, "extracted")}</p>
                        <a
                          className="secondary"
                          href={`/api/ssp/projects/${project.id}/files/${selected}`}
                        >
                          Скачать оригинал
                        </a>
                      </div>
                    )}
                    <div className="inspector-savebar">
                      {canEdit && (
                        <>
                          <button
                            className="primary small"
                            disabled={busy || !dirty}
                          >
                            {busy ? "Сохранение" : "Сохранить"}
                          </button>
                          <button
                            type="button"
                            className="secondary small"
                            disabled={busy || !dirty}
                            onClick={() => open(kind, selected, true)}
                          >
                            Отменить
                          </button>
                        </>
                      )}
                      <span>{dirty ? "Есть изменения" : "Сохранено"}</span>
                    </div>
                  </form>
                  {saved && (
                    <div className="object-lifecycle">
                      <div className="lifecycle-caption">
                        <strong>Согласование версии {version}</strong>
                        <span>
                          {meta?.decision === "approved"
                            ? "Согласована"
                            : meta?.decision === "rejected"
                              ? "На доработке"
                              : "Не согласована"}
                        </span>
                      </div>
                      {meta?.actor && (
                        <p>
                          {meta.actor} · {date(meta.at)}
                          {meta.comment && (
                            <>
                              <br />
                              {meta.comment}
                            </>
                          )}
                        </p>
                      )}
                      {canApprove && (
                        <>
                          <textarea
                            aria-label="Комментарий согласования"
                            placeholder="Комментарий или замечание…"
                            rows={2}
                            value={comment}
                            onChange={(e) => setComment(e.target.value)}
                          />
                          <div>
                            <button
                              className="secondary small"
                              disabled={busy || dirty}
                              onClick={() => approve("approved")}
                            >
                              Согласовать
                            </button>
                            <button
                              className="text-button"
                              disabled={busy || dirty}
                              onClick={() => approve("rejected")}
                            >
                              Вернуть с замечанием
                            </button>
                          </div>
                        </>
                      )}
                      <small>
                        Согласование относится к полям этой версии. Связанные
                        записи согласуются отдельно.
                      </small>
                    </div>
                  )}
                  {saved && canEdit && (
                    <div className="object-maintenance">
                      {confirmDelete ? (
                        <>
                          <p>
                            Удалить запись? Если на неё есть ссылки, сначала
                            потребуется изменить связи.
                          </p>
                          <button
                            className="secondary small"
                            disabled={busy}
                            onClick={() => setConfirmDelete(false)}
                          >
                            Отмена
                          </button>
                          <button
                            className="danger-text"
                            disabled={busy}
                            onClick={() =>
                              execute(async () => {
                                accept(
                                  await api<Project>(
                                    path,
                                    { version, item: null },
                                    "PUT",
                                  ),
                                );
                                setSelected("");
                              })
                            }
                          >
                            Удалить запись
                          </button>
                        </>
                      ) : (
                        <button
                          className="danger-text"
                          onClick={() => setConfirmDelete(true)}
                        >
                          Удалить запись
                        </button>
                      )}
                    </div>
                  )}
                </>
              )}
              {tab === "relations" && (
                <div className="inspector-relations">
                  <p>
                    Связанные записи. Нажмите на запись, чтобы открыть её
                    карточку.
                  </p>
                  {related.map((r, index) => (
                    <button key={index} onClick={() => open(r.kind, r.item.id)}>
                      <span>{r.direction === "out" ? "↗" : "↙"}</span>
                      <div>
                        <small>
                          {LABELS[r.relation] || r.relation} ·{" "}
                          {collectionNames[r.kind]}
                        </small>
                        <strong>{entityLabel(r.kind, r.item, data)}</strong>
                      </div>
                      <span>→</span>
                    </button>
                  ))}
                  {!related.length && (
                    <p>
                      Связи не добавлены. Выберите связанную запись в свойствах
                      или добавьте связь в нужном справочнике.
                    </p>
                  )}
                </div>
              )}
              {tab === "versions" && (
                <div className="inspector-versions">
                  <p>
                    Сохранённые версии этой записи с датами и авторами
                    изменений.
                  </p>
                  {versions.map((v) => (
                    <article key={v.version}>
                      <header>
                        <strong>Версия {v.version}</strong>
                        <span>
                          {v.decision === "approved"
                            ? "Согласована"
                            : v.item
                              ? "Сохранена"
                              : "Удаление"}
                        </span>
                      </header>
                      <p>
                        {v.actor} · {new Date(v.at).toLocaleString("ru-RU")}
                      </p>
                      {v.comment && <blockquote>{v.comment}</blockquote>}
                      <details>
                        <summary>Данные версии</summary>
                        <dl>
                          {Object.entries(v.item || {})
                            .filter(
                              ([key]) => !["id", "evidence_ids"].includes(key),
                            )
                            .map(([key, value]) => (
                              <div key={key}>
                                <dt>
                                  {fields(kind, data).find((f) => f.key === key)
                                    ?.label || key}
                                </dt>
                                <dd>{String(value ?? "Нет данных")}</dd>
                              </div>
                            ))}
                        </dl>
                      </details>
                      {v.item && v.version !== version && canEdit && (
                        <button
                          className="secondary small"
                          disabled={busy}
                          onClick={() =>
                            execute(async () => {
                              accept(
                                await api<Project>(
                                  path,
                                  { version, item: v.item },
                                  "PUT",
                                ),
                              );
                              setMessage("Данные восстановлены в новой версии");
                            })
                          }
                        >
                          Восстановить данные
                        </button>
                      )}
                    </article>
                  ))}
                </div>
              )}
              <div className="inspector-id">
                <span>ID · {selected}</span>
                <button
                  className="text-button"
                  onClick={() =>
                    execute(async () => {
                      await navigator.clipboard.writeText(
                        `${location.origin}${location.pathname}#model/${kind}/${selected}`,
                      );
                      setMessage("Ссылка скопирована");
                    })
                  }
                >
                  Копировать ссылку
                </button>
              </div>
            </>
          ) : (
            <div className="inspector-placeholder">
              <span>↗</span>
              <h3>Выберите запись</h3>
              <p>
                Откройте запись, чтобы просмотреть свойства, связи и историю
                изменений.
              </p>
            </div>
          )}
        </section>
      </div>
    </section>
  );
}
