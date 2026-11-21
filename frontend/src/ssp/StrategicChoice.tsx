import {Field as UIField} from "../ui";
import {StatePanel} from "../ui";
import {useEffect, useState, type FormEvent} from "react";
import {api, id} from "./model";
import {useConfirm} from "./Confirm";
import "./consulting.css";

type Criterion = {id: string; name: string; weight: number};
type Option = {id: string; name: string; description: string; risks: string; resources: string; scores: Record<string, number>};
type Payload = {criteria: Criterion[]; options: Option[]; selected_id: string; reason: string; finding_ids: string[]; goal_ids: string[]};
type Named = {id: string; name: string};
type Choice = {version: number; payload: Payload; context: string; role: string; approval_current: boolean;
  approved_at: string; approved_by: string; issues: string[]; findings: Named[]; goals: Named[];
  scores: Record<string, number | null>; history: {version: number; at: string; actor_name: string; action: string}[]};
type Snapshot = {payload: Payload; scores: Record<string, number | null>; evidence: {findings: Record<string, Named>; goals: Record<string, Named>}};

export function StrategicChoice({projectId, onOpen}: {projectId: string; onOpen: (page: string) => void}) {
  const ask = useConfirm();
  const [saved, setSaved] = useState<Choice | null>(null);
  const [draft, setDraft] = useState<Payload | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [retry, setRetry] = useState(0);
  const [snapshots, setSnapshots] = useState<Record<number, Snapshot>>({});
  const [historyState, setHistoryState] = useState<Record<number, string>>({});
  const dirty = !!saved && JSON.stringify(saved.payload) !== JSON.stringify(draft);
  const path = `projects/${projectId}/strategic-choice`;
  useEffect(() => {
    let active = true;
    setError("");
    api<Choice>(path).then(value => {if (active) {setSaved(value); setDraft(value.payload);}})
      .catch(e => {if (active) setError(e.message);});
    return () => {active = false;};
  }, [path, retry]);
  useEffect(() => {
    const leave = (event: Event) => {
      if (!dirty && !busy) return;
      event.preventDefault(); history.replaceState(null, "", "/#choice");
      setError(busy ? "Дождитесь завершения сохранения." : "Сохраните стратегический выбор или сбросьте изменения перед переходом.");
    };
    const unload = (event: BeforeUnloadEvent) => {if (dirty || busy) {event.preventDefault(); event.returnValue = "";}};
    window.addEventListener("preparation-leave", leave); window.addEventListener("beforeunload", unload);
    return () => {window.removeEventListener("preparation-leave", leave); window.removeEventListener("beforeunload", unload);};
  }, [dirty, busy]);
  async function reload() {
    if (dirty && !(await ask("Загрузить актуальные данные? Несохранённый текст будет заменён.", "Загрузить"))) return;
    setSaved(null); setDraft(null); setMessage(""); setRetry(n => n + 1);
  }
  async function command(action: "save" | "approve") {
    if (!saved || !draft) return;
    setBusy(true); setError(""); setMessage("");
    try {
      const next = await api<Choice>(path, {action, version: saved.version, context: saved.context, payload: draft}, "PUT");
      setSaved(next); setDraft(next.payload);
      setMessage(action === "approve" ? "Стратегическое решение согласовано." : "Сравнение вариантов сохранено.");
    } catch (e) {setError((e as Error).message);} finally {setBusy(false);}
  }
  async function loadSnapshot(version: number) {
    if (snapshots[version] || historyState[version] === "loading") return;
    setHistoryState(current => ({...current, [version]: "loading"}));
    try {const value = await api<Snapshot>(path + `/history/${version}`); setSnapshots(current => ({...current, [version]: value})); setHistoryState(current => ({...current, [version]: ""}));}
    catch (e) {setHistoryState(current => ({...current, [version]: (e as Error).message}));}
  }
  if (!saved || !draft) return <section className="panel access-panel">{error ? <><p role="alert">{error}</p><button onClick={() => setRetry(n => n + 1)}>Повторить</button></> : <StatePanel kind="loading" title="Загружаем стратегический выбор…"/>}</section>;
  const disabled = busy || saved.role === "viewer";
  function change(values: Partial<Payload>) {setDraft(current => current && ({...current, ...values})); setMessage("");}
  function optionChange(option: Option, values: Partial<Option>) {change({options: draft!.options.map(o => o.id === option.id ? {...o, ...values} : o)});}
  function submit(e: FormEvent) {e.preventDefault(); void command("save");}
  function refs(field: "finding_ids" | "goal_ids", items: Named[]) {
    return <fieldset disabled={disabled} className="diagnosis-evidence"><legend>{field === "finding_ids" ? "Основания из диагностики" : "Цели, реализующие решение"}</legend>
      {items.map(item => <label key={item.id}><input type="checkbox" checked={draft![field].includes(item.id)} onChange={e => change({[field]: e.target.checked ? [...draft![field], item.id] : draft![field].filter(ref => ref !== item.id)})} /><span>{item.name || "Без названия"}</span></label>)}
      {draft![field].filter(ref => !items.some(item => item.id === ref)).map(ref => <label key={ref}><input type="checkbox" checked onChange={() => change({[field]: draft![field].filter(r => r !== ref)})} /><span>Объект больше недоступен — снимите связь</span></label>)}
      {!items.length && <p className="muted">{field === "finding_ids" ? "Сначала внесите выводы диагностики." : "Цели можно добавить в разделе «Цели и показатели» и связать после создания."}</p>}
    </fieldset>;
  }
  return <div className="consulting-workspace">
    <section className="panel access-panel"><span className="eyebrow">СТРАТЕГИЧЕСКИЙ ВЫБОР</span><h2>Сравните варианты и примите решение</h2>
      <details className="gf-page-help"><summary>Как сравнивать варианты</summary><p className="muted">Оцените каждый вариант от 0 до 5: больше — предпочтительнее по критерию. Вес показывает важность. Итог помогает сравнению; выбор делает руководитель и объясняет причины, включая отказ от альтернатив.</p>
      <p className="muted">В проекте ведётся один пакет выбора стратегии. Предыдущие версии и отклонённые варианты сохраняются в истории.</p></details>
      <p className="consulting-state" role="status">{dirty ? "Есть несохранённые изменения" : saved.approval_current ? `Согласовано: ${saved.approved_by} · ${new Date(saved.approved_at).toLocaleString("ru-RU")}` : saved.approved_at ? "Основания изменились — требуется пересмотр решения" : "Черновик стратегического решения"}</p>
      <div className="consulting-actions"><button className="secondary" onClick={() => onOpen("diagnosis")}>Открыть диагностику</button><button className="secondary" onClick={() => onOpen("strategy")}>Цели и показатели</button><button className="secondary" onClick={() => onOpen("execution")}>Перейти к исполнению</button><button className="secondary" disabled={busy} onClick={() => void reload()}>Обновить данные</button></div>
      {error && <p role="alert" className="form-error">{error}</p>}
    </section>
    <form onSubmit={submit} className="consulting-workspace gf-plan-form">
      {saved.role !== "viewer" && <div className="gf-save-bar"><span className="gf-form-state" role="status">{busy?"Выполняется действие…":dirty?"Черновик изменён":"Нет несохранённого ввода"}</span><button className="primary" disabled={busy || !dirty}>Сохранить сравнение</button><button type="button" className="secondary" disabled={busy || !dirty} onClick={() => {setDraft(saved.payload); setMessage(""); setError("");}}>Сбросить изменения</button>{saved.role === "admin" && <button type="button" className="secondary" disabled={busy || dirty || saved.issues.length > 0 || saved.approval_current} onClick={() => void command("approve")}>Согласовать решение</button>}</div>}
      <section className="panel access-panel"><h2>Критерии сравнения</h2>
        {draft.criteria.map(c => <fieldset className="diagnosis-editor" disabled={disabled} key={c.id}><legend>{c.name || "Новый критерий"}</legend>
          <UIField label="Критерий" ><input maxLength={5000} value={c.name} onChange={e => change({criteria: draft.criteria.map(item => item.id === c.id ? {...item, name: e.target.value} : item)})} /></UIField>
          <UIField label="Вес" required><input type="number" min="0.01" max="100" step="0.01" required value={c.weight} onChange={e => change({criteria: draft.criteria.map(item => item.id === c.id ? {...item, weight: Number(e.target.value)} : item)})} /></UIField>
          <button type="button" className="secondary" onClick={() => change({criteria: draft.criteria.filter(item => item.id !== c.id), options: draft.options.map(o => ({...o, scores: Object.fromEntries(Object.entries(o.scores).filter(([key]) => key !== c.id))}))})}>Убрать критерий</button>
        </fieldset>)}
        {!disabled && <button type="button" className="secondary" disabled={draft.criteria.length >= 50} onClick={() => change({criteria: [...draft.criteria, {id: id(), name: "", weight: 1}]})}>Добавить критерий</button>}
      </section>
      <section className="panel access-panel"><h2>Стратегические альтернативы</h2>
        {draft.options.map(option => <fieldset disabled={disabled} className="diagnosis-editor choice-option" key={option.id}><legend>{option.name || "Новый вариант"}</legend>
          {([['name', 'Название'], ['description', 'Содержание и ожидаемый эффект'], ['risks', 'Риски и ограничения'], ['resources', 'Необходимые ресурсы и предположения']] as const).map(([key, label]) => <label key={key}>{label}<textarea rows={key === "name" ? 1 : 3} value={option[key]} maxLength={5000} onChange={e => optionChange(option, {[key]: e.target.value})} /></label>)}
          <div className="choice-scores">{draft.criteria.map(c => <label key={c.id}>{c.name || "Критерий без названия"} · вес {c.weight}<input type="number" min="0" max="5" step="0.1" value={option.scores[c.id] ?? ""} onChange={e => {
            const scores = {...option.scores}; if (e.target.value === "") delete scores[c.id]; else scores[c.id] = Number(e.target.value); optionChange(option, {scores});
          }} /></label>)}</div>
          <p>{dirty ? "Сохраните для расчёта итога" : `Взвешенная оценка: ${saved.scores[option.id] ?? "не все критерии оценены"}`}</p>
          <button type="button" className="secondary" onClick={() => change({options: draft.options.filter(o => o.id !== option.id), selected_id: draft.selected_id === option.id ? "" : draft.selected_id})}>Убрать вариант из черновика</button>
        </fieldset>)}
        {!disabled && <button type="button" className="secondary" disabled={draft.options.length >= 50} onClick={() => change({options: [...draft.options, {id: id(), name: "", description: "", risks: "", resources: "", scores: {}}]})}>Добавить вариант</button>}
      </section>
      <section className="panel access-panel"><h2>Решение и основания</h2><fieldset className="diagnosis-editor" disabled={disabled}>
        <legend>Выбор руководства</legend><UIField label="Выбранный вариант" ><select value={draft.selected_id} onChange={e => change({selected_id: e.target.value})}><option value="">Не выбран</option>{draft.options.map(o => <option key={o.id} value={o.id}>{o.name || "Без названия"}</option>)}</select></UIField>
        <UIField label="Почему выбран этот вариант, а остальные отклонены" ><textarea rows={5} maxLength={5000} value={draft.reason} onChange={e => change({reason: e.target.value})} /></UIField>
        {refs("finding_ids", saved.findings)}{refs("goal_ids", saved.goals)}
      </fieldset>
      {!dirty && saved.issues.length > 0 && <div className="diagnosis-issues"><strong>Перед согласованием:</strong><ul>{saved.issues.map(issue => <li key={issue}>{issue}</li>)}</ul></div>}

      <p className="muted">Изменение согласованного решения потребует повторного согласования. Это внутреннее решение проекта, а не отдельная приёмка представителем клиента.</p>
      {message && <p role="status">{message}</p>}
      </section>
    </form>
    <section className="panel access-panel"><h2>История решений</h2>{!saved.history.length && <p className="muted">Появится после первого сохранения.</p>}
      {saved.history.map(entry => {const snapshot = snapshots[entry.version]; return <details key={entry.version} onToggle={e => {if (e.currentTarget.open) void loadSnapshot(entry.version);}}><summary>{entry.action === "approve" ? "Согласование" : "Изменение"} · версия {entry.version} · {entry.actor_name} · {new Date(entry.at).toLocaleString("ru-RU")}</summary>
        {!snapshot ? <><p role="status">{historyState[entry.version] === "loading" ? "Загружаем…" : historyState[entry.version]}</p>{historyState[entry.version] !== "loading" && <button onClick={() => void loadSnapshot(entry.version)}>Повторить</button>}</> : <>
          <p>Выбор: {snapshot.payload.options.find(o => o.id === snapshot.payload.selected_id)?.name || "Не выбран"}</p><p className="diagnosis-text">{snapshot.payload.reason}</p>
          {snapshot.payload.options.map(o => <details key={o.id}><summary>{o.name || "Без названия"} · {snapshot.scores[o.id] ?? "Без полной оценки"}</summary><p className="diagnosis-text">{o.description}</p><p className="diagnosis-text">Риски: {o.risks}</p><p className="diagnosis-text">Ресурсы: {o.resources}</p><ul>{snapshot.payload.criteria.map(c => <li key={c.id}>{c.name}: {o.scores[c.id] ?? "Не оценено"} · вес {c.weight}</li>)}</ul></details>)}
          <p>Основания: {Object.values(snapshot.evidence.findings).map(f => f.name).join("; ") || "Не указаны"}</p><p>Цели: {Object.values(snapshot.evidence.goals).map(g => g.name).join("; ") || "Не связаны"}</p>
        </>}
      </details>;})}
    </section>
  </div>;
}
