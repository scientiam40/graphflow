import {Field as UIField} from "../ui";
import {StatePanel} from "../ui";
import {useEffect, useState, type FormEvent} from "react";
import {api, id} from "./model";
import {useConfirm} from "./Confirm";
import "./consulting.css";

type Source = {id: string; name: string; kind: "interview" | "material"; date: string; reference: string; summary: string};
type Finding = {id: string; name: string; kind: "problem" | "conclusion"; description: string;
  status: "unverified" | "supported" | "assumption" | "contradicted";
  source_ids: string[]; reason: string; owner_id: string; check_due: string; object_ref: string};
type Payload = {sources: Source[]; findings: Finding[]; summary: string};
type Evidence = {name: string; source_kind?: string; reference?: string; summary?: string; date?: string; quote?: string; excerpt?: string};
type Snapshot = {payload: Payload; evidence: {sources: Record<string, Evidence | null>; owners: Record<string, {name: string} | null>}};
type Diagnosis = {version: number; payload: Payload; approved_at: string; approved_by: string;
  approval_current: boolean; context: string; role: string; issues: string[];
  people: {id: string; name: string}[]; objects: {id: string; name: string}[];
  catalog: Record<string, Evidence>;
  metadata: Record<string, {created_at: string; created_by: string; updated_at: string; updated_by: string}>;
  history: {version: number; at: string; actor_name: string; action: string}[]};
const statuses = {unverified: "Требует проверки", supported: "Подтверждено источниками", assumption: "Допущение", contradicted: "Есть противоречия"};

export function DiagnosisWorkspace({projectId, onOpen}: {projectId: string; onOpen: (page: string) => void}) {
  const ask = useConfirm();
  const [saved, setSaved] = useState<Diagnosis | null>(null);
  const [draft, setDraft] = useState<Payload | null>(null);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const [editing, setEditing] = useState("");
  const [snapshots, setSnapshots] = useState<Record<number, Snapshot>>({});
  const [historyState, setHistoryState] = useState<Record<number, string>>({});
  const dirty = !!saved && JSON.stringify(draft) !== JSON.stringify(saved.payload);
  const path = `projects/${projectId}/diagnosis`;
  useEffect(() => {
    let active = true;
    setError("");
    api<Diagnosis>(path).then(value => {
      if (active) {setSaved(value); setDraft(value.payload);}
    }).catch(e => {if (active) setError(e.message);});
    return () => {active = false;};
  }, [path, retry]);
  useEffect(() => {
    function leave(e: Event) {
      if (!dirty && !busy) return;
      e.preventDefault(); history.replaceState(null, "", "/#diagnosis");
      setError(busy ? "Дождитесь окончания сохранения." : "Сохраните диагностику или сбросьте изменения перед переходом.");
    }
    function unload(e: BeforeUnloadEvent) {if (dirty || busy) {e.preventDefault(); e.returnValue = "";}}
    window.addEventListener("preparation-leave", leave);
    window.addEventListener("beforeunload", unload);
    return () => {window.removeEventListener("preparation-leave", leave); window.removeEventListener("beforeunload", unload);};
  }, [dirty, busy]);
  async function reload() {
    if (dirty && !(await ask("Загрузить актуальную диагностику? Несохранённый текст будет заменён.", "Загрузить"))) return;
    setSaved(null); setDraft(null); setEditing(""); setMessage(""); setRetry(n => n + 1);
  }
  async function command(action: "save" | "approve") {
    if (!saved || !draft) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const next = await api<Diagnosis>(path, {action, version: saved.version, context: saved.context, payload: draft}, "PUT");
      setSaved(next); setDraft(next.payload);
      setMessage(action === "save" ? "Диагностика сохранена." : "Исходная картина согласована руководителем проекта.");
    } catch (e) {setError((e as Error).message);} finally {setBusy(false);}
  }
  async function loadSnapshot(version: number) {
    if (snapshots[version] || historyState[version] === "loading") return;
    setHistoryState(current => ({...current, [version]: "loading"}));
    try {
      const value = await api<{snapshot: Snapshot}>(path + `/history/${version}`);
      setSnapshots(current => ({...current, [version]: value.snapshot}));
      setHistoryState(current => ({...current, [version]: ""}));
    } catch (e) {setHistoryState(current => ({...current, [version]: (e as Error).message}));}
  }
  function submit(e: FormEvent) {e.preventDefault(); void command("save");}
  if (!saved || !draft) return <section className="panel access-panel">
    {error ? <><p role="alert">{error}</p><button onClick={() => setRetry(n => n + 1)}>Повторить загрузку</button></> : <StatePanel kind="loading" title="Загружаем диагностику…"/>}
  </section>;
  const canEdit = saved.role !== "viewer";
  const disabled = busy || !canEdit;
  const sources: Record<string, Evidence> = Object.fromEntries(Object.entries(saved.catalog).filter(([key]) => !key.startsWith("sources:")));
  for (const source of draft.sources) sources["sources:" + source.id] = {...source, source_kind: source.kind};
  function changeSource(item: Source, values: Partial<Source>) {
    setDraft(current => current && ({...current, sources: current.sources.map(s => s.id === item.id ? {...s, ...values} : s)})); setMessage("");
  }
  function changeFinding(item: Finding, values: Partial<Finding>) {
    setDraft(current => current && ({...current, findings: current.findings.map(f => f.id === item.id ? {...f, ...values} : f)})); setMessage("");
  }
  return <div className="consulting-workspace">
    <section className="panel access-panel">
      <span className="eyebrow">ДИАГНОСТИКА ОРГАНИЗАЦИИ</span>
      <h2>На чём основана исходная картина</h2>
      <p className="muted">Соберите проблемы и выводы, укажите основания и отделите допущения от подтверждённых сведений. Существующие документы и факты проекта доступны как источники.</p>
      <p className="consulting-state" role="status">{dirty ? "Есть несохранённые изменения" : saved.approval_current
        ? `Согласовано: ${saved.approved_by} · ${new Date(saved.approved_at).toLocaleString("ru-RU")}`
        : saved.approved_at ? "Требуется пересмотр: постановка задачи или использованные сведения изменились"
        : "Черновик · исходная картина ещё не согласована"}</p>
      <div className="consulting-actions">
        <button className="secondary" onClick={() => onOpen("consulting")}>Постановка задачи</button>
        <button className="secondary" onClick={() => onOpen("company")}>Профиль организации</button>
        <button className="secondary" disabled={busy} onClick={() => void reload()}>Обновить данные</button>
      </div>
    </section>
    <form onSubmit={submit} className="consulting-workspace">
      <section className="panel access-panel">
        <h2>Интервью и внешние материалы</h2>
        <p className="muted">Зафиксируйте, с кем проведено интервью или откуда получен материал, дату и содержание. Запись интервью сама по себе не подтверждает вывод.</p>
        {draft.sources.map(source => <article className="diagnosis-record" key={source.id}>
          <button type="button" className="diagnosis-record-title" aria-expanded={editing === source.id}
            onClick={() => setEditing(editing === source.id ? "" : source.id)}>
            <strong>{source.name || "Новый источник"}</strong><span>{source.kind === "interview" ? "Интервью" : "Материал"} · {source.date || "Дата не указана"}</span>
          </button>
          {editing === source.id && <fieldset disabled={disabled} className="diagnosis-editor"><legend>Сведения об источнике</legend>
            {saved.metadata["sources:" + source.id] && <p className="muted">Внёс: {saved.metadata["sources:" + source.id].created_by} · {new Date(saved.metadata["sources:" + source.id].created_at).toLocaleString("ru-RU")}</p>}
            <UIField label="Название" ><input value={source.name} maxLength={5000} onChange={e => changeSource(source, {name: e.target.value})} /></UIField>
            <UIField label="Вид" ><select value={source.kind} onChange={e => changeSource(source, {kind: e.target.value as Source["kind"]})}><option value="interview">Интервью</option><option value="material">Внешний материал</option></select></UIField>
            <UIField label="Дата получения" ><input type="date" value={source.date} onChange={e => changeSource(source, {date: e.target.value})} /></UIField>
            <UIField label="Участники или ссылка на материал" ><input value={source.reference} maxLength={5000} onChange={e => changeSource(source, {reference: e.target.value})} /></UIField>
            <UIField label="Содержание и ограничения" ><textarea rows={4} value={source.summary} maxLength={5000} onChange={e => changeSource(source, {summary: e.target.value})} /></UIField>
            <button type="button" className="secondary" onClick={() => {
              const ref = "sources:" + source.id;
              if (draft.findings.some(f => f.source_ids.includes(ref))) {setError("Сначала уберите связь с этим источником из выводов."); return;}
              setDraft({...draft, sources: draft.sources.filter(s => s.id !== source.id)}); setEditing("");
            }}>Убрать источник из черновика</button>
          </fieldset>}
        </article>)}
        {!draft.sources.length && <p className="muted">Интервью и внешние материалы пока не добавлены. Документы проекта можно выбрать непосредственно в выводе.</p>}
        {canEdit && <button type="button" className="secondary" disabled={busy || draft.sources.length >= 300} onClick={() => {
          const source: Source = {id: id(), name: "", kind: "interview", date: "", reference: "", summary: ""};
          setDraft({...draft, sources: [...draft.sources, source]}); setEditing(source.id);
        }}>Добавить источник</button>}
      </section>
      <section className="panel access-panel">
        <h2>Проблемы и выводы</h2>
        <p className="muted">«Подтверждено источниками» — оценка команды проекта. Для допущения опишите, что остаётся проверить, назначьте ответственного и срок.</p>
        {draft.findings.map(finding => <article className="diagnosis-record" key={finding.id}>
          <button type="button" className="diagnosis-record-title" aria-expanded={editing === finding.id}
            onClick={() => setEditing(editing === finding.id ? "" : finding.id)}>
            <strong>{finding.name || "Новая запись"}</strong><span>{finding.kind === "problem" ? "Проблема" : "Вывод"} · {statuses[finding.status]} · Источников: {finding.source_ids.length}</span>
          </button>
          {editing === finding.id && <fieldset disabled={disabled} className="diagnosis-editor"><legend>Основания и ответственность</legend>
            {saved.metadata["findings:" + finding.id] && <p className="muted">Автор: {saved.metadata["findings:" + finding.id].created_by} · {new Date(saved.metadata["findings:" + finding.id].created_at).toLocaleString("ru-RU")}<br />Последнее изменение: {saved.metadata["findings:" + finding.id].updated_by} · {new Date(saved.metadata["findings:" + finding.id].updated_at).toLocaleString("ru-RU")}</p>}
            <UIField label="Название" ><input value={finding.name} maxLength={5000} onChange={e => changeFinding(finding, {name: e.target.value})} /></UIField>
            <UIField label="Вид" ><select value={finding.kind} onChange={e => changeFinding(finding, {kind: e.target.value as Finding["kind"]})}><option value="problem">Проблема</option><option value="conclusion">Вывод</option></select></UIField>
            <UIField label="Наблюдения и последствия" ><textarea rows={3} value={finding.description} maxLength={5000} onChange={e => changeFinding(finding, {description: e.target.value})} /></UIField>
            <UIField label="Степень подтверждения" ><select value={finding.status} onChange={e => changeFinding(finding, {status: e.target.value as Finding["status"]})}>{Object.entries(statuses).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></UIField>
            <UIField label="Обоснование, ограничения и способ проверки" ><textarea rows={3} value={finding.reason} maxLength={5000} onChange={e => changeFinding(finding, {reason: e.target.value})} /></UIField>
            <UIField label="Ответственный" ><select value={finding.owner_id} onChange={e => changeFinding(finding, {owner_id: e.target.value})}>
              <option value="">Не назначен</option>{finding.owner_id && !saved.people.some(p => p.id === finding.owner_id) && <option value={finding.owner_id}>Сотрудник больше недоступен</option>}{saved.people.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select></UIField>
            <label>Срок проверки {finding.status === "assumption" ? "(обязательно для допущения)" : "(при необходимости)"}<input type="date" value={finding.check_due} onChange={e => changeFinding(finding, {check_due: e.target.value})} /></label>
            <UIField label="Связанный объект компании" ><select value={finding.object_ref} onChange={e => changeFinding(finding, {object_ref: e.target.value})}>
              <option value="">Вся организация</option>{finding.object_ref && !saved.objects.some(o => o.id === finding.object_ref) && <option value={finding.object_ref}>Объект больше недоступен</option>}{saved.objects.map(o => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select></UIField>
            <fieldset className="diagnosis-evidence"><legend>Источники вывода</legend>
              {Object.entries(sources).map(([ref, source]) => <label key={ref}>
                <input type="checkbox" checked={finding.source_ids.includes(ref)} onChange={e => changeFinding(finding, {source_ids: e.target.checked ? [...finding.source_ids, ref] : finding.source_ids.filter(r => r !== ref)})} />
                <span>{source.name || "Источник без названия"}<small>{source.source_kind === "documents" ? "Документ проекта" : source.source_kind === "facts" ? "Факт из документа" : source.source_kind === "interview" ? "Интервью" : "Материал"}</small></span>
              </label>)}
              {finding.source_ids.filter(ref => !sources[ref]).map(ref => <label key={ref}><input type="checkbox" checked onChange={() => changeFinding(finding, {source_ids: finding.source_ids.filter(r => r !== ref)})} /><span>Источник больше недоступен — снимите связь</span></label>)}
              {!Object.keys(sources).length && <p className="muted">Добавьте интервью, внешний материал или документ проекта.</p>}
            </fieldset>
            {finding.source_ids.map(ref => sources[ref] && <details key={ref}><summary>{sources[ref].name || "Содержание источника"}</summary><p className="diagnosis-text">{sources[ref].summary || sources[ref].quote || sources[ref].excerpt || "Просмотрите оригинальный документ в проекте."}</p></details>)}
            <button type="button" className="secondary" onClick={() => {setDraft({...draft, findings: draft.findings.filter(f => f.id !== finding.id)}); setEditing("");}}>Убрать запись из черновика</button>
          </fieldset>}
        </article>)}
        {!draft.findings.length && <p className="muted">Начните с одной наблюдаемой проблемы организации.</p>}
        {canEdit && <button type="button" className="secondary" disabled={busy || draft.findings.length >= 300} onClick={() => {
          const finding: Finding = {id: id(), name: "", kind: "problem", description: "", status: "unverified", source_ids: [], reason: "", owner_id: "", check_due: "", object_ref: ""};
          setDraft({...draft, findings: [...draft.findings, finding]}); setEditing(finding.id);
        }}>Добавить проблему или вывод</button>}
      </section>
      <section className="panel access-panel">
        <h2>Итог и согласование исходной картины</h2>
        <label className="diagnosis-summary">Основные выводы и ограничения диагностики<textarea rows={5} value={draft.summary} disabled={disabled} maxLength={10000} onChange={e => {setDraft({...draft, summary: e.target.value}); setMessage("");}} /></label>
        <p className="muted">Согласование фиксирует исходную картину, включая явно обозначенные допущения. Его выполняет руководитель проекта; приёмка клиента следует порядку, указанному в постановке задачи.</p>
        {!dirty && saved.issues.length > 0 && <div className="diagnosis-issues"><strong>Перед согласованием:</strong><ul>{saved.issues.map((issue, i) => <li key={i}>{issue}</li>)}</ul></div>}
        {dirty && <p className="muted">Сохраните черновик, чтобы обновить проверку готовности.</p>}
        {canEdit && <div className="consulting-actions">
          <button className="primary" disabled={busy || !dirty}>Сохранить диагностику</button>
          <button type="button" className="secondary" disabled={busy || !dirty} onClick={() => {setDraft(saved.payload); setEditing(""); setError(""); setMessage("");}}>Сбросить изменения</button>
          {saved.role === "admin" && <button type="button" className="secondary" disabled={busy || dirty || saved.issues.length > 0 || saved.approval_current} onClick={() => void command("approve")}>Согласовать исходную картину</button>}
        </div>}
        {error && <p role="alert" className="form-error">{error}</p>}{message && <p role="status">{message}</p>}
      </section>
    </form>
    <section className="panel access-panel"><h2>История диагностики</h2>
      {!saved.history.length && <p className="muted">Появится после первого сохранения.</p>}
      {saved.history.map(entry => {
        const snapshot = snapshots[entry.version];
        return <details key={entry.version} onToggle={e => {if (e.currentTarget.open) void loadSnapshot(entry.version);}}><summary>{entry.action === "approve" ? "Согласование" : "Изменение"} · версия {entry.version} · {entry.actor_name} · {new Date(entry.at).toLocaleString("ru-RU")}</summary>
          {!snapshot ? historyState[entry.version] === "loading" ? <StatePanel kind="loading" title="Загружаем версию…"/> : <div><p role="alert">{historyState[entry.version]}</p><button className="secondary" onClick={() => void loadSnapshot(entry.version)}>Повторить загрузку</button></div> : <>
          <p className="diagnosis-text">{snapshot.payload.summary || "Итог не указан"}</p>
          {snapshot.payload.findings.map(f => <div className="diagnosis-history-finding" key={f.id}><strong>{f.name || "Без названия"} · {statuses[f.status]}</strong><p className="diagnosis-text">{f.description}</p><p className="diagnosis-text">Обоснование: {f.reason || "Не указано"}</p><p>Ответственный: {snapshot.evidence.owners[f.owner_id]?.name || "Не назначен"}{f.check_due ? ` · Проверить до: ${f.check_due}` : ""}</p></div>)}
          <details><summary>Источники на момент сохранения</summary>{Object.entries(snapshot.evidence.sources).map(([ref, source]) => <div key={ref}><strong>{source?.name || "Источник отсутствует"}</strong><p className="diagnosis-text">{source?.summary || source?.quote || source?.excerpt || "Сохранены реквизиты документа"}</p></div>)}</details>
          </>}
        </details>;
      })}
    </section>
  </div>;
}
