import {StatePanel} from "../ui";
import { useEffect, useState, type FormEvent } from "react";
import { api } from "./model";
import { useConfirm } from "./Confirm";
import "./consulting.css";

type CharterFields = Record<"problem" | "outcome" | "scope" | "exclusions" | "sponsor", string>;
type Charter = {
  version: number; fields: CharterFields; approved_at: string; approved_by: string; role: string;
  history: {version: number; at: string; actor_name: string; action: string; snapshot: string}[];
};
const fields: {key: keyof CharterFields; label: string; help: string}[] = [
  {key: "problem", label: "Проблема организации", help: "Что происходит сейчас? Укажите наблюдения и исходные данные."},
  {key: "outcome", label: "Ожидаемый результат и критерии успеха", help: "Что должно измениться и как заказчик проверит результат?"},
  {key: "scope", label: "Границы работ", help: "Какие направления, подразделения, периоды и результаты входят в проект?"},
  {key: "exclusions", label: "Что не входит в проект", help: "Зафиксируйте исключения и ограничения. Если исключений нет, укажите это явно."},
  {key: "sponsor", label: "Заказчик и порядок приёмки", help: "Кто со стороны клиента принимает результат? Как и когда проходит приёмка?"},
];
const stages = [
  ["Постановка задачи", "Проблема, ожидаемый результат, границы и заказчик."],
  ["Диагностика", "Факты, источники, интервью и исходная модель компании."],
  ["Стратегический выбор", "Альтернативы, приоритеты и основания решений."],
  ["Целевая модель", "Необходимые изменения процессов, структуры и ресурсов."],
  ["План реализации", "Цели, показатели, инициативы и ответственность."],
  ["Исполнение и пересмотр", "Отклонения, управленческие решения и проверка эффекта."],
];

export function ConsultingWorkspace({projectId, onOpen}: {
  projectId: string; onOpen: (page: string) => void;
}) {
  const ask = useConfirm();
  const [saved, setSaved] = useState<Charter | null>(null);
  const [draft, setDraft] = useState<CharterFields | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const dirty = !!saved && JSON.stringify(draft) !== JSON.stringify(saved.fields);
  const path = `projects/${projectId}/consulting`;
  useEffect(() => {
    let active = true;
    setError("");
    api<Charter>(path).then(value => {
      if (active) {setSaved(value); setDraft(value.fields);}
    }).catch(e => {if (active) setError(e.message);});
    return () => {active = false;};
  }, [path, retry]);
  useEffect(() => {
    function leave(e: Event) {
      if (!dirty && !busy) return;
      e.preventDefault();
      history.replaceState(null, "", "/#consulting");
      setError(busy ? "Дождитесь завершения сохранения." : "Сохраните изменения или сбросьте их перед переходом.");
    }
    function unload(e: BeforeUnloadEvent) {
      if (dirty || busy) {e.preventDefault(); e.returnValue = "";}
    }
    window.addEventListener("preparation-leave", leave);
    window.addEventListener("beforeunload", unload);
    return () => {
      window.removeEventListener("preparation-leave", leave);
      window.removeEventListener("beforeunload", unload);
    };
  }, [dirty, busy]);
  async function command(action: "save" | "approve") {
    if (!saved || !draft) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const next = await api<Charter>(path, {action, version: saved.version, fields: draft}, "PUT");
      setSaved(next); setDraft(next.fields);
      setMessage(action === "approve" ? "Постановка задачи согласована руководителем проекта." : "Постановка задачи сохранена.");
    } catch (e) {setError((e as Error).message);}
    finally {setBusy(false);}
  }
  function submit(e: FormEvent) {e.preventDefault(); void command("save");}
  async function reload() {
    if (dirty && !(await ask("Загрузить актуальную постановку задачи? Несохранённый текст будет заменён.", "Загрузить"))) return;
    setSaved(null); setDraft(null); setMessage(""); setRetry(v => v + 1);
  }
  if (!saved || !draft) return <section className="panel access-panel">
    {error ? <><p role="alert">{error}</p><button onClick={() => setRetry(v => v + 1)}>Повторить загрузку</button></> : <StatePanel kind="loading" title="Загружаем проект…"/>}
  </section>;
  const canEdit = saved.role !== "viewer";
  const complete = fields.every(f => draft[f.key].trim());
  return <div className="consulting-workspace">
    <section className="panel access-panel">
      <span className="eyebrow">КОНСАЛТИНГОВЫЙ ПРОЕКТ</span>
      <h2>Сначала договоримся о результате</h2>
      <p className="muted">Зафиксируйте задачу до разработки стратегии. Согласование выполняет руководитель проекта; приёмка со стороны клиента оформляется по указанному ниже порядку.</p>
      <p className="consulting-state" role="status">{dirty ? "Есть несохранённые изменения" : saved.approved_at
        ? `Согласовано: ${saved.approved_by} · ${new Date(saved.approved_at).toLocaleString("ru-RU")}`
        : "Черновик · постановка задачи ещё не согласована"}</p>
      <form onSubmit={submit}>
        <div className="consulting-fields">
          {fields.map(field => <label key={field.key}>
            <strong>{field.label}</strong>
            <span className="muted" id={`help-${field.key}`}>{field.help}</span>
            <textarea value={draft[field.key]} rows={3} maxLength={5000}
              aria-describedby={`help-${field.key}`} disabled={!canEdit || busy}
              onChange={e => {setDraft({...draft, [field.key]: e.target.value}); setMessage("");}} />
          </label>)}
        </div>
        {canEdit && <div className="consulting-actions">
          <button className="primary" disabled={busy || !dirty}>Сохранить постановку задачи</button>
          <button type="button" className="secondary" disabled={busy || !dirty}
            onClick={() => {setDraft(saved.fields); setError(""); setMessage("");}}>Сбросить изменения</button>
          {saved.role === "admin" && <button type="button" className="secondary"
            disabled={busy || dirty || !complete || !!saved.approved_at}
            onClick={() => void command("approve")}>Согласовать постановку задачи</button>}
        </div>}
      </form>
      {canEdit && <p className="muted">Для согласования заполните все пять полей и сохраните. Изменение согласованной задачи потребует повторного согласования.</p>}
      {error && <p role="alert" className="form-error">{error}</p>}
      {error && <button className="secondary" disabled={busy} onClick={() => void reload()}>Загрузить актуальную версию</button>}
      {message && <p role="status">{message}</p>}
    </section>
    <section className="panel access-panel">
      <h2>Маршрут проекта</h2>
      <p className="muted">Постановка задачи, диагностика и стратегический выбор поддерживают отдельное согласование. Инициативы и управленческие обзоры доступны в исполнении стратегии; приёмка целевой модели организации пока не подключена.</p>
      <ol className="consulting-stages">{stages.map(([title, description], i) => <li key={title}>
        <div><strong>{title}</strong><p>{description}</p></div>
        <span>{i === 0 ? (saved.approved_at && !dirty ? "Согласовано" : "Текущий этап") : i === 1 ? "Откройте диагностику для проверки состояния" : i === 2 ? "Откройте стратегический выбор для проверки состояния" : i >= 4 ? "Откройте исполнение стратегии" : "Предстоит"}</span>
      </li>)}</ol>
      <div className="consulting-actions">
        <button className="primary" onClick={() => onOpen("diagnosis")}>Перейти к диагностике</button>
        <button className="secondary" onClick={() => onOpen("choice")}>Стратегический выбор</button>
        <button className="secondary" onClick={() => onOpen("execution")}>Исполнение стратегии</button>
        <button className="secondary" onClick={() => onOpen("company")}>Цифровой профиль организации</button>
        <button className="secondary" onClick={() => onOpen("swot")}>Материалы анализа</button>
      </div>
    </section>
    <section className="panel access-panel">
      <h2>История постановки задачи</h2>
      {!saved.history.length && <p className="muted">Появится после первого сохранения.</p>}
      {saved.history.map(entry => <details key={entry.version}>
        <summary>{entry.action === "approve" ? "Согласование" : "Изменение"} · версия {entry.version} · {entry.actor_name} · {new Date(entry.at).toLocaleString("ru-RU")}</summary>
        <dl>{fields.map(field => <div key={field.key}><dt>{field.label}</dt>
          <dd>{(JSON.parse(entry.snapshot).fields as CharterFields)[field.key] || "Не указано"}</dd></div>)}</dl>
      </details>)}
    </section>
  </div>;
}
