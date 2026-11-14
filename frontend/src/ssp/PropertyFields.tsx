import { str, type Field, type Item, type Collection } from "./model";

export function SimpleFields(props: {
  schema: Field[];
  value: Item;
  set: (value: Item) => void;
  kind: Collection;
}) {
  const essentials: Partial<Record<Collection, string[]>> = {
    appointments: ["person_id", "position_id"],
    goals: [
      "name",
      "perspective_id",
      "owner_position_id",
      "process_id",
      "due",
      "description",
    ],
    metrics: [
      "name",
      "goal_id",
      "unit",
      "baseline",
      "target",
      "direction",
      "owner_position_id",
    ],
    actions: [
      "name",
      "description",
      "owner_position_id",
      "owner_id",
      "due",
      "status",
      "result",
      ...(props.value.status === "done" ? ["completion_evidence"] : []),
    ],
  };
  const keys = essentials[props.kind];
  if (!keys) return <Fields {...props} />;
  const primary = props.schema.filter(
    (f) => keys.includes(f.key) || f.required,
  );
  const extra = props.schema.filter((f) => !primary.includes(f));
  return (
    <>
      <Fields {...props} schema={primary} />
      {extra.length > 0 && (
        <details className="optional-fields">
          <summary>Дополнительные настройки и связи</summary>
          <Fields {...props} schema={extra} />
        </details>
      )}
    </>
  );
}
export function Fields({
  schema,
  value,
  set,
}: {
  schema: Field[];
  value: Item;
  set: (value: Item) => void;
}) {
  return (
    <div className="fields">
      {schema.map((f) => (
        <label
          className={
            f.type === "textarea" || f.type === "multi" || f.type === "checkbox"
              ? "wide"
              : ""
          }
          key={f.key}
        >
          <span>
            {f.label}
            {f.required && <em> *</em>}
          </span>
          {f.type === "textarea" ? (
            <textarea
              rows={3}
              value={str(value, f.key)}
              required={f.required}
              onChange={(e) => set({ ...value, [f.key]: e.target.value })}
            />
          ) : f.type === "select" ? (
            <select
              value={str(value, f.key)}
              required={f.required}
              onChange={(e) => set({ ...value, [f.key]: e.target.value })}
            >
              <option value="">Не выбрано</option>
              {f.options
                ?.filter(
                  (o) => !(f.key === "parent_id" && o.value === value.id),
                )
                .map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
            </select>
          ) : f.type === "multi" ? (
            <div className="multi-check">
              {f.options?.length ? (
                f.options.map((o) => (
                  <label key={o.value}>
                    <input
                      type="checkbox"
                      checked={
                        Array.isArray(value[f.key]) &&
                        (value[f.key] as string[]).includes(o.value)
                      }
                      onChange={(e) => {
                        const values = Array.isArray(value[f.key])
                          ? (value[f.key] as string[])
                          : [];
                        set({
                          ...value,
                          [f.key]: e.target.checked
                            ? [...values, o.value]
                            : values.filter((v) => v !== o.value),
                        });
                      }}
                    />
                    {o.label}
                  </label>
                ))
              ) : (
                <small>
                  Сначала загрузите документы в разделе «Документы».
                </small>
              )}
            </div>
          ) : f.type === "checkbox" ? (
            <input
              type="checkbox"
              checked={!!value[f.key]}
              onChange={(e) => set({ ...value, [f.key]: e.target.checked })}
            />
          ) : (
            <input
              type={f.type || "text"}
              step={f.type === "number" ? "any" : undefined}
              value={str(value, f.key)}
              required={f.required}
              onChange={(e) =>
                set({
                  ...value,
                  [f.key]:
                    f.type === "number"
                      ? e.target.value === ""
                        ? ""
                        : Number(e.target.value)
                      : e.target.value,
                })
              }
            />
          )}
          {f.help && <small>{f.help}</small>}
        </label>
      ))}
    </div>
  );
}
