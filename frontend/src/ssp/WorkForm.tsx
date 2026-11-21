import { Field, StatePanel, ActionBar } from "../ui";
import {
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type FormEvent,
} from "react";
import { api, RequestError } from "./model";
import { useConfirm } from "./Confirm";
import "./consulting.css";

export function useWork<T>(projectId: string, resource: string) {
  const ask = useConfirm();
  const [value, setValue] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [epoch, setEpoch] = useState(0);
  const sending = useRef(false);
  const [conflict, setConflict] = useState(false);
  const [hasDraft, setHasDraft] = useState(false);
  const dirty = useRef(new Set<string>());
  const path = `projects/${projectId}/${resource}`;
  useEffect(() => {
    const controller = new AbortController();
    api<T>(path)
      .then((v) => {
        if (!controller.signal.aborted) {
          setValue(v);
          setError("");
        }
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e.message);
      });
    return () => controller.abort();
  }, [path, epoch]);
  useEffect(() => {
    const leave = (e: Event) => {
      if (dirty.current.size || busy) {
        e.preventDefault();
        setError("Сохраните или сбросьте введённые данные перед переходом.");
      }
    };
    const unload = (e: BeforeUnloadEvent) => {
      if (dirty.current.size || busy) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("preparation-leave", leave);
    window.addEventListener("beforeunload", unload);
    return () => {
      window.removeEventListener("preparation-leave", leave);
      window.removeEventListener("beforeunload", unload);
    };
  }, [busy]);
  async function execute(data: unknown, formId?: string) {
    if (sending.current) return false;
    if ([...dirty.current].some((id) => id !== formId)) {
      setMessage("");
      setError(
        "Сначала сохраните или сбросьте изменения в других формах этого раздела.",
      );
      return false;
    }
    sending.current = true;
    setBusy(true);
    setError("");
    setMessage("");
    setConflict(false);
    try {
      setValue(await api<T>(path, data, "PUT"));
      if (formId) dirty.current.delete(formId);
      setHasDraft(!!dirty.current.size);
      setMessage("Изменения сохранены.");
      return true;
    } catch (e) {
      setConflict(e instanceof RequestError && e.status === 409);
      setError((e as Error).message);
      return false;
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  async function refresh() {
    if (busy) return;
    if (
      dirty.current.size &&
      !(await ask(
        "Сбросить введённые данные и загрузить актуальную версию?",
        "Сбросить",
      ))
    )
      return;
    dirty.current.clear();
    setHasDraft(false);
    setConflict(false);
    setValue(null);
    setEpoch((v) => v + 1);
  }
  return {
    value,
    error,
    message,
    busy,
    epoch,
    execute,
    refresh,
    conflict,
    hasDraft,
    reportError: (e: Error) => setError(e.message),
    canSwitch: () => {
      if (dirty.current.size || busy) {
        setError("Сначала сохраните или сбросьте ввод формы.");
        return false;
      }
      return true;
    },
    mark: (id: string, changed: boolean) => {
      if (changed) {
        dirty.current.add(id);
        setMessage("");
      } else dirty.current.delete(id);
      setHasDraft(!!dirty.current.size);
    },
  };
}
export type Work = Pick<
  ReturnType<typeof useWork>,
  "busy" | "execute" | "mark" | "hasDraft"
>;
export function WorkStatus({
  work,
}: {
  work: Pick<
    ReturnType<typeof useWork>,
    "error" | "message" | "refresh" | "busy"
  > & { conflict?: boolean; hasDraft?: boolean };
}) {
  return (
    <>
      <div aria-live="polite">
        {work.error && (
          <StatePanel kind="error" title={work.error}>
            {work.conflict && (
              <>
                <p>
                  Ваш ввод остаётся на экране. Сначала ознакомьтесь с актуальной
                  версией, затем решите, переносить ли свои изменения.
                </p>
                <a
                  href={location.href}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Открыть актуальные данные отдельно
                </a>
              </>
            )}
          </StatePanel>
        )}
        {work.busy ? (
          <StatePanel kind="loading" title="Сохраняем изменения…" />
        ) : work.hasDraft ? (
          <p role="status">Есть несохранённые изменения</p>
        ) : (
          work.message && <p role="status">{work.message}</p>
        )}
      </div>
      <ActionBar>
        <button
          className="secondary small"
          disabled={work.busy}
          onClick={() => void work.refresh()}
        >
          Обновить / сбросить ввод
        </button>
      </ActionBar>
    </>
  );
}
export function WorkForm({
  work,
  id,
  action,
  children,
  data,
  hidden = {},
  onReset,
}: {
  work: Work;
  id: string;
  action: string;
  children: ReactNode;
  data?: (form: FormData) => object;
  hidden?: object;
  onReset?: () => void;
}) {
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const values = new FormData(form);
    if (
      await work.execute(
        {
          ...Object.fromEntries(values),
          ...hidden,
          ...(data ? data(values) : {}),
        },
        id,
      )
    )
      form.reset();
  }
  useEffect(() => () => work.mark(id, false), [id]);
  return (
    <form
      className="work-form"
      onSubmit={submit}
      onChange={() => work.mark(id, true)}
    >
      <fieldset disabled={work.busy}>
        {children}
      </fieldset>
      <ActionBar>
        <span className="gf-form-state" role="status">{work.busy?"Выполняется действие…":work.hasDraft?"Есть несохранённый ввод в разделе":"Ввод не изменён"}</span>
        <button className="primary" type="submit" disabled={work.busy}>
          {action}
        </button>
      <button
        type="reset"
        className="secondary small"
        disabled={work.busy}
        onClick={() => {
          onReset?.();
          work.mark(id, false);
        }}
      >
        Сбросить ввод формы
      </button>
      </ActionBar>
    </form>
  );
}
export function TextField({
  name,
  label,
  value = "",
  required = true,
  type = "text",
}: {
  name: string;
  label: string;
  value?: string | number;
  required?: boolean;
  type?: string;
}) {
  return (
    <Field
      label={label}
      required={required}
      help={type === "date" ? "Укажите календарную дату." : undefined}
    >
      {type === "textarea" ? (
        <textarea
          name={name}
          defaultValue={value}
          required={required}
          maxLength={5000}
          rows={3}
        />
      ) : (
        <input
          name={name}
          type={type}
          defaultValue={value}
          required={required}
          maxLength={5000}
          step={type === "number" ? "0.01" : undefined}
          min={type === "number" ? 0 : undefined}
        />
      )}
    </Field>
  );
}
export function SelectField({
  name,
  label,
  items,
  value = "",
  required = true,
}: {
  name: string;
  label: string;
  items: { id: string; name?: unknown }[];
  value?: string;
  required?: boolean;
}) {
  return (
    <Field label={label} required={required}>
      <select name={name} defaultValue={value} required={required}>
        <option value="">Выберите…</option>
        {items.map((i) => (
          <option key={i.id} value={i.id}>
            {String(i.name || i.id)}
          </option>
        ))}
      </select>
    </Field>
  );
}
export const actions: Record<string, string> = {
  create: "Создано",
  revise: "Доработано",
  submit: "Передано заказчику",
  comment: "Замечание",
  return: "Возвращено",
  accept: "Принято заказчиком",
  start: "Начато внедрение",
  verify: "Внедрение принято",
  publish: "Опубликовано",
  save: "Сохранено",
  approve: "Согласовано",
  profile: "Профиль изменён",
  record: "Общая запись изменена",
  link: "Связь добавлена",
  unlink: "Связь удалена",
};
export function Timestamp({ value }: { value: string }) {
  return (
    <time dateTime={value}>{new Date(value).toLocaleString("ru-RU")}</time>
  );
}
