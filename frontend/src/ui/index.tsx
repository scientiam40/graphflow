import {
  useId,
  useEffect,
  useState,
  type ReactNode,
  type ReactElement,
  cloneElement,
  type HTMLAttributes,
  type TableHTMLAttributes,
} from "react";
import "./design-code.css";
export function PageHeader({
  title,
  description,
  children,
}: {
  title: string;
  description?: string;
  children?: ReactNode;
}) {
  return (
    <header className="page-heading gf-page-header">
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {children && <ActionBar>{children}</ActionBar>}
    </header>
  );
}
export function ActionBar({ children }: { children: ReactNode }) {
  return <div className="gf-actions">{children}</div>;
}
export function Card({ children, ...props }: HTMLAttributes<HTMLElement>) {
  return (
    <article
      {...props}
      className={`work-card gf-card ${props.className || ""}`}
    >
      {children}
    </article>
  );
}
const states: Record<string, { label: string; tone: string; symbol: string }> =
  {
    draft: { label: "Черновик", tone: "neutral", symbol: "○" },
    approved: { label: "Согласовано", tone: "success", symbol: "✓" },
    stale: { label: "Требует пересмотра", tone: "warning", symbol: "!" },
    submitted: { label: "На приёмке у заказчика", tone: "info", symbol: "→" },
    returned: {
      label: "Возвращено на доработку",
      tone: "warning",
      symbol: "↩",
    },
    accepted: { label: "Принято заказчиком", tone: "success", symbol: "✓" },
    done: { label: "Завершено", tone: "success", symbol: "✓" },
    doing: { label: "В работе", tone: "info", symbol: "→" },
    todo: { label: "Запланировано", tone: "neutral", symbol: "○" },
    proposed: { label: "Предложено", tone: "neutral", symbol: "○" },
    implementing: { label: "Внедряется", tone: "info", symbol: "→" },
    verified: { label: "Внедрение принято", tone: "success", symbol: "✓" },
    published: { label: "Опубликовано", tone: "success", symbol: "✓" },
  };
export function StatusBadge({
  status,
  label,
}: {
  status: string;
  label?: string;
}) {
  const s = states[status] || { label: status, tone: "neutral", symbol: "○" };
  return (
    <span className="gf-status" data-tone={s.tone}>
      <span aria-hidden="true">{s.symbol}</span>
      {label || s.label}
    </span>
  );
}
export function StatePanel({
  kind,
  title,
  children,
  onRetry,
}: {
  kind: "loading" | "empty" | "error" | "success";
  title: string;
  children?: ReactNode;
  onRetry?: () => void;
}) {
  return (
    <div
      className="gf-state"
      data-kind={kind}
      role={
        kind === "error" ? "alert" : kind === "empty" ? undefined : "status"
      }
    >
      <strong>{title}</strong>
      {children && <div>{children}</div>}
      {onRetry && (
        <button className="secondary" type="button" onClick={onRetry}>
          Повторить
        </button>
      )}
    </div>
  );
}
export function Field({
  label,
  required,
  help,
  children,
  group = false,
  className = "",
}: {
  label: string;
  required?: boolean;
  help?: string;
  children: ReactElement;
  group?: boolean;
  className?: string;
}) {
  const id = useId();
  const [error, setError] = useState("");
  useEffect(() => {
    const control = document.getElementById(id) as HTMLInputElement | null;
    const form = control?.closest("form");
    const reset = () => {
      control?.setCustomValidity?.("");
      setError("");
    };
    form?.addEventListener("reset", reset);
    return () => form?.removeEventListener("reset", reset);
  }, [id]);

  if (group)
    return (
      <div
        className={`gf-field ${className}`}
        role="group"
        aria-labelledby={id}
      >
        <span id={id}>
          {label}
          {required && " *"}
        </span>
        {help && <small>{help}</small>}
        {children}
      </div>
    );
  return (
    <label className={`gf-field ${className}`} htmlFor={id}>
      <span>
        {label}
        {required && <span aria-hidden="true"> *</span>}
      </span>
      {help && <small id={id + "-help"}>{help}</small>}
      {cloneElement(children as ReactElement<Record<string, unknown>>, {
        id,
        "aria-label": label,
        "aria-describedby":
          [help ? id + "-help" : "", error ? id + "-error" : ""]
            .filter(Boolean)
            .join(" ") || undefined,
        "aria-invalid": error ? true : undefined,
        onInvalid: (event: React.InvalidEvent<HTMLInputElement>) => {
          const validity = event.currentTarget.validity;
          const message = validity.valueMissing
            ? "Заполните это поле."
            : validity.rangeUnderflow
              ? "Значение меньше допустимого минимума."
              : validity.rangeOverflow
                ? "Значение больше допустимого максимума."
                : validity.badInput
                  ? "Введите число."
                  : validity.stepMismatch
                    ? "Укажите значение с допустимым шагом."
                    : "Проверьте формат значения.";
          event.currentTarget.setCustomValidity(message);
          setError(message);
        },
        onInput: (event: React.FormEvent<HTMLInputElement>) => {
          event.currentTarget.setCustomValidity("");
          setError("");
        },
      })}
      {error && (
        <span id={id + "-error"} className="gf-field-error">
          {error}
        </span>
      )}
    </label>
  );
}
export type Column<T> = {
  key: string;
  label: string;
  render: (row: T) => ReactNode;
  sort?: (row: T) => string | number;
};
export function DataTable<T>({
  caption,
  rows,
  columns,
  rowKey,
  searchText,
  filters = [],
  empty = "Записей пока нет. Создайте первую запись, если у вас есть права.",
}: {
  caption: string;
  rows: T[];
  columns: Column<T>[];
  rowKey: (row: T) => string;
  searchText?: (row: T) => string;
  filters?: {
    id: string;
    label: string;
    options: { value: string; label: string }[];
    matches: (row: T, value: string) => boolean;
  }[];
  empty?: string;
}) {
  const [selectedFilters, setSelectedFilters] = useState<
    Record<string, string>
  >({});
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<{ key: string; direction: number } | null>(
    null,
  );
  const visible = rows
    .map((row, index) => ({ row, index }))
    .filter(
      ({ row }) =>
        !searchText ||
        searchText(row)
          .toLocaleLowerCase("ru")
          .includes(query.trim().toLocaleLowerCase("ru")),
    )
    .filter(({ row }) =>
      filters.every(
        (f) => !selectedFilters[f.id] || f.matches(row, selectedFilters[f.id]),
      ),
    );
  const column = columns.find((c) => c.key === sort?.key);
  if (column?.sort && sort) {
    const value = column.sort;
    visible.sort((a, b) => {
      const x = value(a.row),
        y = value(b.row);
      return (
        (typeof x === "number" && typeof y === "number"
          ? x - y
          : String(x).localeCompare(String(y), "ru")) * sort.direction ||
        a.index - b.index
      );
    });
  }
  return (
    <section aria-label={caption}>
      {(searchText || filters.length > 0) && (
        <ActionBar>
          <label>
            Поиск в таблице «{caption}»
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <button
            className="secondary"
            type="button"
            disabled={!query && !Object.values(selectedFilters).some(Boolean)}
            onClick={() => {
              setQuery("");
              setSelectedFilters({});
            }}
          >
            {filters.length ? "Сбросить поиск и фильтры" : "Сбросить поиск"}
          </button>
          {filters.map((f) => (
            <Field key={f.id} label={"Фильтр: " + f.label}>
              <select
                value={selectedFilters[f.id] || ""}
                onChange={(e) =>
                  setSelectedFilters((s) => ({ ...s, [f.id]: e.target.value }))
                }
              >
                <option value="">Все значения</option>
                {f.options.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
            </Field>
          ))}
          <span role="status">
            Найдено: {visible.length} из {rows.length}
          </span>
        </ActionBar>
      )}
      {!visible.length ? (
        <StatePanel
          kind="empty"
          title={
            query || Object.values(selectedFilters).some(Boolean)
              ? "По вашему запросу ничего не найдено"
              : empty
          }
        >
          {(query || Object.values(selectedFilters).some(Boolean)) &&
            "Измените запрос или сбросьте поиск и фильтры."}
        </StatePanel>
      ) : (
        <div
          className="table-scroll gf-table-scroll"
          role="region"
          aria-label={caption + ": прокрутка"}
          tabIndex={0}
        >
          <table className="gf-table">
            <caption>{caption}</caption>
            <thead>
              <tr>
                {columns.map((c) => (
                  <th
                    scope="col"
                    key={c.key}
                    aria-sort={
                      c.sort
                        ? sort?.key === c.key
                          ? sort.direction === 1
                            ? "ascending"
                            : "descending"
                          : "none"
                        : undefined
                    }
                  >
                    {c.sort ? (
                      <button
                        type="button"
                        onClick={() =>
                          setSort((s) => ({
                            key: c.key,
                            direction: s?.key === c.key ? -s.direction : 1,
                          }))
                        }
                      >
                        {c.label}
                      </button>
                    ) : (
                      c.label
                    )}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visible.map(({ row }) => (
                <tr key={rowKey(row)}>
                  {columns.map((c) => (
                    <td key={c.key}>{c.render(row)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

export function Table({
  children,
  ...props
}: TableHTMLAttributes<HTMLTableElement>) {
  return (
    <div
      className="gf-table-scroll"
      role="region"
      aria-label={props["aria-label"] || "Таблица: прокрутка"}
      tabIndex={0}
    >
      <table {...props} className={`gf-table ${props.className || ""}`}>
        {children}
      </table>
    </div>
  );
}
