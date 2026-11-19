import {useEffect, useRef, useState, type ReactNode, type FormEvent} from "react";
import {api} from "./model";
import {useConfirm} from "./Confirm";
import "./consulting.css";

export function useWork<T>(projectId: string, resource: string) {
  const ask = useConfirm();
  const [value, setValue] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [epoch, setEpoch] = useState(0);
  const dirty = useRef(new Set<string>());
  const path = `projects/${projectId}/${resource}`;
  useEffect(() => {
    const controller = new AbortController();
    api<T>(path).then(v => {if (!controller.signal.aborted) {setValue(v); setError("");}})
      .catch(e => {if (!controller.signal.aborted) setError(e.message);});
    return () => controller.abort();
  }, [path, epoch]);
  useEffect(() => {
    const leave = (e: Event) => {if (dirty.current.size || busy) {e.preventDefault(); setError("Сохраните или сбросьте введённые данные перед переходом.");}};
    const unload = (e: BeforeUnloadEvent) => {if (dirty.current.size || busy) {e.preventDefault(); e.returnValue = "";}};
    window.addEventListener("preparation-leave", leave); window.addEventListener("beforeunload", unload);
    return () => {window.removeEventListener("preparation-leave", leave); window.removeEventListener("beforeunload", unload);};
  }, [busy]);
  async function execute(data: unknown, formId?: string) {
    if (busy) return false;
    if ([...dirty.current].some(id => id !== formId)) {
      setMessage(""); setError("Сначала сохраните или сбросьте изменения в других формах этого раздела."); return false;
    }
    setBusy(true); setError(""); setMessage("");
    try {setValue(await api<T>(path, data, "PUT")); if (formId) dirty.current.delete(formId); setMessage("Изменения сохранены."); return true;}
    catch (e) {setError((e as Error).message); return false;}
    finally {setBusy(false);}
  }
  async function refresh() {
    if (busy) return;
    if (dirty.current.size && !(await ask("Сбросить введённые данные и загрузить актуальную версию?", "Сбросить"))) return;
    dirty.current.clear(); setValue(null); setEpoch(v => v + 1);
  }
  return {value, error, message, busy, epoch, execute, refresh,
    reportError: (e: Error) => setError(e.message),
    canSwitch: () => {if (dirty.current.size || busy) {setError("Сначала сохраните или сбросьте ввод формы."); return false;} return true;},
    mark: (id: string, changed: boolean) => {if (changed) {dirty.current.add(id); setMessage("");} else dirty.current.delete(id);}};
}
export type Work = Pick<ReturnType<typeof useWork>, "busy" | "execute" | "mark">;
export function WorkStatus({work}: {work: Pick<ReturnType<typeof useWork>, "error" | "message" | "refresh" | "busy">}) {
  return <><div aria-live="polite">{work.error && <p role="alert" className="form-error">{work.error}</p>}{work.message && <p role="status">{work.message}</p>}</div><button className="secondary small" disabled={work.busy} onClick={() => void work.refresh()}>Обновить / сбросить ввод</button></>;
}
export function WorkForm({work, id, action, children, data, hidden = {}, onReset}: {
  work: Work; id: string; action: string; children: ReactNode;
  data?: (form: FormData) => object; hidden?: object; onReset?: () => void;
}) {
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); const form = e.currentTarget;
    const values = new FormData(form);
    if (await work.execute({...Object.fromEntries(values), ...hidden, ...(data ? data(values) : {})}, id)) form.reset();
  }
  useEffect(() => () => work.mark(id, false), [id]);
  return <form className="work-form" onSubmit={submit} onChange={() => work.mark(id, true)}>
    <fieldset disabled={work.busy}>{children}<button className="primary" type="submit">{action}</button></fieldset>
    <button type="reset" className="secondary small" disabled={work.busy} onClick={() => {onReset?.(); work.mark(id, false);}}>Сбросить ввод формы</button>
  </form>;
}
export function TextField({name, label, value = "", required = true, type = "text"}: {name: string; label: string; value?: string | number; required?: boolean; type?: string}) {
  return <label>{label}{type === "textarea" ? <textarea aria-label={label} name={name} defaultValue={value} required={required} maxLength={5000} rows={3}/> : <input aria-label={label} name={name} type={type} defaultValue={value} required={required} maxLength={5000} step={type === "number" ? "0.01" : undefined} min={type === "number" ? 0 : undefined}/>}</label>;
}
export function SelectField({name, label, items, value = "", required = true}: {name: string; label: string; items: {id: string; name?: unknown}[]; value?: string; required?: boolean}) {
  return <label>{label}<select aria-label={label} name={name} defaultValue={value} required={required}><option value="">Выберите…</option>{items.map(i => <option key={i.id} value={i.id}>{String(i.name || i.id)}</option>)}</select></label>;
}
export const actions: Record<string, string> = {create: "Создано", revise: "Доработано", submit: "Передано заказчику", comment: "Замечание", return: "Возвращено", accept: "Принято заказчиком", start: "Начато внедрение", verify: "Внедрение принято", publish: "Опубликовано", save: "Сохранено", approve: "Согласовано", profile: "Профиль изменён", record: "Общая запись изменена", link: "Связь добавлена", unlink: "Связь удалена"};
export function Timestamp({value}: {value: string}) {return <time dateTime={value}>{new Date(value).toLocaleString("ru-RU")}</time>;}
