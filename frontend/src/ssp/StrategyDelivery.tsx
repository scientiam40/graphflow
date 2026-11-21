import {Field as UIField} from "../ui";
import {StatePanel} from "../ui";
import {DataTable, StatusBadge} from "../ui";
import {useEffect, useRef, useState, type FormEvent} from "react";
import {CollectionToolbar} from "../ui/CollectionToolbar";
import {useObjectAnchor} from "../ui/useObjectAnchor";
import {ObjectPanel} from "../ui/ObjectPanel";
import {api, id, type Item} from "./model";
import {useConfirm} from "./Confirm";
import "./consulting.css";

type Initiative = {id: string; name: string; goal_ids: string[]; action_ids: string[]; owner_id: string; due: string; budget: number; resources: string; result: string; depends_on: string[]};
type Decision = {id: string; name: string; owner_id: string; due: string; action_id: string; check_result: string; followup_id: string};
type Review = {id: string; period: string; summary: string; explanations: Record<string, string>; decisions: Decision[]};
type Payload = {initiatives: Initiative[]; reviews: Review[]};
type Metric = {id: string; name: string; unit: string; actual: number | null; target: number; missing: boolean; off_track: boolean};
type Basis = {metrics: Metric[]; people: Record<string, Item>; tasks: Record<string, Item>; initiatives: Initiative[]};
type Snapshot = {review: Review; basis: Basis};
type Delivery = {version: number; payload: Payload; role: string; goals: Item[]; people: Item[]; actions: Item[];
  portfolio: Record<string, {done: number; total: number; percent: number | null; blocked: boolean}>;
  initiative_issues: Record<string, string[]>;
  reviews: Record<string, {context: string; metrics: Metric[]; issues: string[]; closed: boolean; at: string; actor: string; basis_changed: boolean}>;
  pending: (Decision & {period: string; task_status: string; reference: string})[];
  history: {version: number; at: string; actor: string; action: string}[]};

export function StrategyDelivery({projectId, modelRevision, onOpen, onTask, onObservation}: {
  projectId: string; modelRevision: number; onOpen: (page: string) => void;
  onTask: (item?: Item) => void; onObservation: (metric: string, period: string) => void;
}) {
  const ask = useConfirm();
  const sending = useRef(false);
  const [selected, setSelected] = useState(()=>location.hash.split("/")[1] === "decision" ? "" : location.hash.split("/")[1] || "");
  const [initiativeFilter,setInitiativeFilter] = useState("");
  const [query, setQuery] = useState("");
  const [saved, setSaved] = useState<Delivery | null>(null);
  const [draft, setDraft] = useState<Payload | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [retry, setRetry] = useState(0);
  const [snapshots, setSnapshots] = useState<Record<string, Snapshot>>({});
  const [snapshotErrors, setSnapshotErrors] = useState<Record<string, string>>({});
  const [followupTargets, setFollowupTargets] = useState<Record<string, string>>({});
  const [versions, setVersions] = useState<Record<number, Payload>>({});
  const [versionErrors, setVersionErrors] = useState<Record<number, string>>({});
  const path = `projects/${projectId}/execution`;
  const dirty = !!saved && JSON.stringify(draft) !== JSON.stringify(saved.payload);
  useEffect(() => {
    let active = true;
    api<Delivery>(path).then(value => {if (active) {setSaved(value); setDraft(value.payload); setError("");}})
      .catch(e => {if (active) setError(e.message);});
    return () => {active = false;};
  }, [path, modelRevision, retry]);
  useEffect(() => {
    const leave = (e: Event) => {if (dirty || busy) {e.preventDefault(); history.replaceState(null, "", "/#execution"); setError(busy ? "Дождитесь сохранения." : "Сохраните план исполнения или сбросьте изменения перед переходом.");}};
    const unload = (e: BeforeUnloadEvent) => {if (dirty || busy) {e.preventDefault(); e.returnValue = "";}};
    window.addEventListener("preparation-leave", leave); window.addEventListener("beforeunload", unload);
    return () => {window.removeEventListener("preparation-leave", leave); window.removeEventListener("beforeunload", unload);};
  }, [dirty, busy]);
  async function refresh() {
    if (dirty && !(await ask("Загрузить актуальные данные? Несохранённый план будет заменён.", "Загрузить"))) return;
    setSaved(null); setDraft(null); setMessage(""); setRetry(n => n + 1);
  }
  async function command(action: "save" | "close", reviewId?: string) {
    if (!saved || !draft || sending.current) return;
    if (action === "close" && !(await ask("Закрыть обзор? Итог, объяснения и решения будут зафиксированы без возможности правки; исходные показатели и задачи останутся доступны для работы.", "Закрыть обзор"))) return;
    if (sending.current) return;
    sending.current = true;
    setBusy(true); setError(""); setMessage("");
    try {
      const next = await api<Delivery>(path, {action, version: saved.version, payload: draft,
        review_id: reviewId, context: reviewId ? saved.reviews[reviewId]?.context : undefined}, "PUT");
      setSaved(next); setDraft(next.payload); setMessage(action === "close" ? "Обзор закрыт. Снимок данных и решений сохранён." : "План исполнения сохранён.");
    } catch (e) {setError((e as Error).message);} finally {sending.current = false; setBusy(false);}
  }
  async function loadSnapshot(reviewId: string) {
    if (snapshots[reviewId]) return;
    try {const value = await api<Snapshot>(path + `/reviews/${reviewId}`); setSnapshots(s => ({...s, [reviewId]: value})); setSnapshotErrors(s => ({...s, [reviewId]: ""}));}
    catch (e) {setSnapshotErrors(s => ({...s, [reviewId]: (e as Error).message}));}
  }
  async function loadVersion(version: number) {
    if (versions[version]) return;
    try {const value = await api<Payload>(path + `/history/${version}`); setVersions(current => ({...current, [version]: value})); setVersionErrors(current => ({...current, [version]: ""}));}
    catch (e) {setVersionErrors(current => ({...current, [version]: (e as Error).message}));}
  }
  useObjectAnchor("decision",!!saved);
  if (!saved || !draft) return <section className="panel access-panel">{error ? <><p role="alert">{error}</p><button onClick={() => setRetry(n => n + 1)}>Повторить</button></> : <StatePanel kind="loading" title="Загружаем исполнение стратегии…"/>}</section>;
  const readOnly = saved.role === "viewer";
  const disabled = busy || readOnly;
  const taskDisabled = disabled || dirty;
  const change = (values: Partial<Payload>) => {setDraft(current => current && ({...current, ...values})); setMessage("");};
  const changeInitiative = (item: Initiative, values: Partial<Initiative>) => change({initiatives: draft.initiatives.map(i => i.id === item.id ? {...i, ...values} : i)});
  const changeReview = (review: Review, values: Partial<Review>) => change({reviews: draft.reviews.map(r => r.id === review.id ? {...r, ...values} : r)});
  const ownerSelect = (value: string, set: (value: string) => void) => <UIField label="Ответственный" ><select value={value} onChange={e => set(e.target.value)}><option value="">Не назначен</option>{value && !saved.people.some(p => p.id === value) && <option value={value}>Сотрудник недоступен</option>}{saved.people.map(p => <option value={p.id} key={p.id}>{String(p.name)}</option>)}</select></UIField>;
  function refs(label: string, selected: string[], items: {id: string; name: string}[], set: (ids: string[]) => void) {
    return <fieldset className="diagnosis-evidence"><legend>{label}</legend>{items.map(item => <label key={item.id}><input type="checkbox" checked={selected.includes(item.id)} onChange={e => set(e.target.checked ? [...selected, item.id] : selected.filter(v => v !== item.id))} /><span>{item.name || "Без названия"}</span></label>)}{selected.filter(key => !items.some(item => item.id === key)).map(key => <label key={key}><input type="checkbox" checked onChange={() => set(selected.filter(v => v !== key))} /><span>Ссылка недоступна — снимите связь</span></label>)}</fieldset>;
  }
  function metricTable(metrics: Metric[]) {
    return <DataTable caption="План и факт показателей" rows={metrics} rowKey={m=>m.id} searchText={m=>m.name+" "+m.unit} filters={[{id:"state",label:"Состояние показателя",options:[{value:"missing",label:"Нет факта"},{value:"off",label:"Отклонение"},{value:"reached",label:"План достигнут"}],matches:(m,value)=>value==="missing"?m.missing:value==="off"?!m.missing&&m.off_track:!m.missing&&!m.off_track}]} columns={[
      {key:"name",label:"Показатель",sort:m=>m.name,render:m=>m.name+" · "+m.unit},
      {key:"target",label:"План",sort:m=>m.target,render:m=>m.target},
      {key:"actual",label:"Факт",render:m=>m.actual??"Нет данных"},
      {key:"state",label:"Состояние",render:m=><StatusBadge status={m.missing?"draft":m.off_track?"stale":"approved"} label={m.missing?"Нет факта за месяц":m.off_track?"Отклонение от плана":"План достигнут"}/>}
    ]}/>;
  }
  const visibleInitiatives=draft.initiatives.filter(item => `${item.name} ${saved.people.find(p => p.id === item.owner_id)?.name || ""} ${item.due}`.toLocaleLowerCase("ru").includes(query.toLocaleLowerCase("ru")) && (!initiativeFilter || (initiativeFilter==="assigned"?!!item.owner_id:!item.owner_id)));
  function addInitiative() {const key=id(); change({initiatives:[...draft!.initiatives,{id:key,name:"",owner_id:"",due:"",budget:0,resources:"",result:"",goal_ids:[],action_ids:[],depends_on:[]}]});setQuery("");setInitiativeFilter("");setSelected(key);}
  function submit(e: FormEvent) {e.preventDefault(); void command("save");}
  return <div className="consulting-workspace gf-execution">
    <section className="panel access-panel gf-execution-intro"><h2>От инициатив к управленческим решениям</h2><p className="muted">Назначайте ответственных и сроки, связывайте инициативы с целями. Результат подтверждается показателями и решениями обзоров.</p>
      <p role="status" className="consulting-state">{dirty ? "Есть несохранённые изменения" : "План исполнения сохранён"}</p>
      <div className="consulting-actions"><button className="secondary" onClick={() => onOpen("choice")}>Стратегическое решение</button><button className="secondary" onClick={() => onOpen("strategy")}>Цели и показатели</button><button className="secondary" disabled={busy} onClick={() => void refresh()}>Обновить данные</button></div>
      {error && <p role="alert" className="form-error">{error}</p>}
    </section>
    <form onSubmit={submit} className="consulting-workspace gf-plan-form">
      {!readOnly && <section className="gf-save-bar"><span className="gf-form-state" role="status">{busy?"Выполняется действие…":dirty?"Черновик изменён":"Нет несохранённого ввода"}</span><div className="consulting-actions"><button className="primary" disabled={busy || !dirty}>Сохранить план исполнения</button><button type="button" className="secondary" disabled={busy || !dirty} onClick={() => {setDraft(saved.payload); setError(""); setMessage("");}}>Сбросить изменения</button></div>{message && <p role="status">{message}</p>}</section>}
      <section className="panel access-panel"><h2>Портфель инициатив</h2><p className="muted">Ресурсы описываются командой; бюджет плановый, в рублях. Загрузка сотрудников и согласование ресурсов доступны в разделе «Контроль исполнения».</p>
        <CollectionToolbar label="Инициативы" query={query} onQuery={setQuery} filter={initiativeFilter} onFilter={setInitiativeFilter} total={draft.initiatives.length} shown={visibleInitiatives.length} options={[{value:"assigned",label:"С ответственным"},{value:"unassigned",label:"Без ответственного"}]} actions={!readOnly&&<button type="button" className="primary" disabled={busy||draft.initiatives.length>=200} onClick={addInitiative}>Добавить инициативу</button>}/>
        <div className="gf-master-detail"><div className="gf-master-list">

          <div role="group" aria-label="Инициативы стратегии">{visibleInitiatives.map(item => <button className="gf-initiative-row" type="button" key={item.id} aria-pressed={selected === item.id} onClick={() => setSelected(item.id)}><span><strong>{item.name || "Новая инициатива"}</strong><small>{String(saved.people.find(p => p.id === item.owner_id)?.name || "Не назначен")}</small></span><span>{item.due ? new Date(item.due + "T12:00:00").toLocaleDateString("ru-RU") : "Без срока"}</span></button>)}</div>
          {!draft.initiatives.length && <StatePanel kind="empty" title="Инициатив пока нет">Добавьте инициативу, свяжите её с целью и назначьте ответственного.</StatePanel>}
          {!!draft.initiatives.length && !visibleInitiatives.length && <p className="muted">По этому запросу ничего не найдено. Измените поиск.</p>}
        </div>{draft.initiatives.filter(item => item.id === selected).map(item => <ObjectPanel key={item.id} objectId={item.id} title={item.name || "Новая инициатива"} onClose={() => setSelected("")}><fieldset className="diagnosis-editor choice-option" disabled={disabled}><legend>Данные инициативы</legend>
          <UIField label="Название инициативы" ><input value={item.name} maxLength={5000} onChange={e => changeInitiative(item, {name: e.target.value})} /></UIField>{ownerSelect(item.owner_id, owner_id => changeInitiative(item, {owner_id}))}
          <UIField label="Срок инициативы" ><input type="date" value={item.due} onChange={e => changeInitiative(item, {due: e.target.value})} /></UIField><UIField label="Плановый бюджет, ₽" ><input type="number" min="0" max="1000000000000000" step="0.01" value={item.budget} onChange={e => changeInitiative(item, {budget: Number(e.target.value)})} /></UIField>
          <UIField label="Необходимые ресурсы" ><textarea rows={2} value={item.resources} maxLength={5000} onChange={e => changeInitiative(item, {resources: e.target.value})} /></UIField><UIField label="Ожидаемый бизнес-эффект" ><textarea rows={3} value={item.result} maxLength={5000} onChange={e => changeInitiative(item, {result: e.target.value})} /></UIField>
          {refs("Цели инициативы", item.goal_ids, saved.goals.map(g => ({id: g.id, name: String(g.name)})), goal_ids => changeInitiative(item, {goal_ids}))}
          {refs("Задачи инициативы", item.action_ids, saved.actions.map(a => ({id: a.id, name: String(a.name)})), action_ids => changeInitiative(item, {action_ids}))}
          {refs("Зависит от инициатив", item.depends_on, draft.initiatives.filter(i => i.id !== item.id), depends_on => changeInitiative(item, {depends_on}))}
          {!dirty && saved.portfolio[item.id] && <p role="status">Задач выполнено: {saved.portfolio[item.id].done} из {saved.portfolio[item.id].total} · {saved.portfolio[item.id].percent === null ? "Задачи не назначены" : `${saved.portfolio[item.id].percent}%`}{saved.portfolio[item.id].blocked ? " · Есть незавершённые предпосылки" : ""}. Бизнес-эффект оценивается отдельно по KPI.</p>}
          {!dirty && saved.initiative_issues[item.id]?.map(issue => <p className="muted" key={issue}>{issue}</p>)}
          <button type="button" className="secondary" onClick={() => change({initiatives: draft.initiatives.filter(i => i.id !== item.id).map(i => ({...i, depends_on: i.depends_on.filter(key => key !== item.id)}))})}>Убрать инициативу из плана</button>
        </fieldset></ObjectPanel>)}</div>

      </section>
      <section className="panel access-panel"><h2>Управленческие обзоры</h2><p className="muted">Один обзор на месяц. Закрытие фиксирует встречу и её данные; поручения могут оставаться в работе. Это не блокировка ввода новых фактов в ССП.</p>
        {draft.reviews.map(review => {const info = saved.reviews[review.id]; const frozen = snapshots[review.id]; return <article className="choice-option" key={review.id}>
          <h3>{review.period ? `Обзор ${review.period}` : "Новый обзор"}</h3>
          {info?.closed ? <><p>Закрыт: {info.actor} · {new Date(info.at).toLocaleString("ru-RU")}</p><p className="diagnosis-text">{review.summary}</p>{info.basis_changed && <p className="diagnosis-issues">После обзора рабочие данные изменились. Исторический снимок сохранён.</p>}
            <button type="button" className="secondary" onClick={() => void loadSnapshot(review.id)}>Показать зафиксированный обзор</button>{snapshotErrors[review.id] && <p role="alert">{snapshotErrors[review.id]}</p>}
            {frozen && <div className="delivery-snapshot">{metricTable(frozen.basis.metrics)}{frozen.basis.metrics.filter(m => m.missing || m.off_track).map(m => <p className="diagnosis-text" key={m.id}>{m.name}: {frozen.review.explanations[m.id]}</p>)}{frozen.review.decisions.map(d => <div key={d.id}><strong>{d.name}</strong><p>Ответственный: {String(frozen.basis.people[d.owner_id]?.name || "Не указан")} · срок {d.due}</p><p>Задача: {String(frozen.basis.tasks[d.action_id]?.name || "Не указана")}</p><p className="diagnosis-text">Проверка эффекта: {d.check_result || "Предстоит"}</p></div>)}<p>Инициативы на момент обзора: {frozen.basis.initiatives.map(i => i.name || "Без названия").join("; ") || "Не внесены"}</p></div>}
          </> : <><fieldset disabled={disabled} className="diagnosis-editor"><legend>Данные обзора</legend><UIField label="Отчётный месяц" ><input type="month" value={review.period} onChange={e => changeReview(review, {period: e.target.value})} /></UIField><UIField label="Итог обзора" ><textarea rows={4} maxLength={5000} value={review.summary} onChange={e => changeReview(review, {summary: e.target.value})} /></UIField>
            {info && saved.payload.reviews.find(r => r.id === review.id)?.period === review.period && <>{metricTable(info.metrics)}{info.metrics.map(m => <div key={m.id} className="delivery-metric"><label>{`Объяснение: ${m.name}${m.missing || m.off_track ? " (обязательно)" : ""}`}<textarea rows={2} maxLength={5000} value={review.explanations[m.id] || ""} onChange={e => changeReview(review, {explanations: {...review.explanations, [m.id]: e.target.value}})} /></label><button type="button" className="secondary" disabled={taskDisabled || !review.period} onClick={() => onObservation(m.id, review.period)}>Внести факт: {m.name}</button></div>)}</>}
            {dirty && <p className="muted">Сохраните план, чтобы обновить показатели и проверку готовности.</p>}
            {info && Object.keys(review.explanations).filter(key => !info.metrics.some(m => m.id === key)).map(key => <div key={key}><p>Показатель объяснения больше недоступен в проекте.</p><button type="button" className="secondary" onClick={() => changeReview(review, {explanations: Object.fromEntries(Object.entries(review.explanations).filter(([id]) => id !== key))})}>Убрать объяснение удалённого показателя</button></div>)}
            {review.decisions.map(decision => <fieldset className="diagnosis-editor choice-option" key={decision.id}><legend>{decision.name || "Новое решение"}</legend>
              {decision.followup_id && <p className="muted">Проверка поручения из предыдущего закрытого обзора. Завершение задачи требует оценки бизнес-эффекта.</p>}
              <UIField label="Управленческое решение" ><textarea rows={2} maxLength={5000} value={decision.name} onChange={e => changeReview(review, {decisions: review.decisions.map(d => d.id === decision.id ? {...d, name: e.target.value} : d)})} /></UIField>
              {ownerSelect(decision.owner_id, owner_id => changeReview(review, {decisions: review.decisions.map(d => d.id === decision.id ? {...d, owner_id} : d)}))}
              <UIField label="Срок решения" ><input type="date" value={decision.due} onChange={e => changeReview(review, {decisions: review.decisions.map(d => d.id === decision.id ? {...d, due: e.target.value} : d)})} /></UIField>
              <UIField label="Задача исполнения" ><select value={decision.action_id} onChange={e => changeReview(review, {decisions: review.decisions.map(d => d.id === decision.id ? {...d, action_id: e.target.value} : d)})}><option value="">Не связана</option>{decision.action_id && !saved.actions.some(a => a.id === decision.action_id) && <option value={decision.action_id}>Задача недоступна</option>}{saved.actions.map(a => <option key={a.id} value={a.id}>{String(a.name)}</option>)}</select></UIField>
              <UIField label="Проверка бизнес-эффекта" ><textarea rows={3} value={decision.check_result} maxLength={5000} onChange={e => changeReview(review, {decisions: review.decisions.map(d => d.id === decision.id ? {...d, check_result: e.target.value} : d)})} /></UIField>
              <button type="button" className="secondary" onClick={() => changeReview(review, {decisions: review.decisions.filter(d => d.id !== decision.id)})}>Убрать решение из черновика</button>
            </fieldset>)}
            <button type="button" className="secondary" onClick={() => changeReview(review, {decisions: [...review.decisions, {id: id(), name: "", owner_id: "", due: "", action_id: "", check_result: "", followup_id: ""}]})} disabled={review.decisions.length >= 50}>Добавить решение обзора</button>
            <button type="button" className="secondary" onClick={() => change({reviews: draft.reviews.filter(r => r.id !== review.id)})}>Убрать черновик обзора</button>
          </fieldset>
          {!dirty && info?.issues.length > 0 && <div className="diagnosis-issues"><strong>Перед закрытием:</strong><ul>{info.issues.map((issue, i) => <li key={i}>{issue}</li>)}</ul></div>}
          {saved.role === "admin" && <button type="button" className="primary" disabled={busy || dirty || !info || info.issues.length > 0} onClick={() => void command("close", review.id)}>Закрыть обзор {review.period}</button>}
          </>}
        </article>;})}
        {!readOnly && <button type="button" className="secondary" disabled={busy || draft.reviews.length >= 200} onClick={() => change({reviews: [...draft.reviews, {id: id(), period: "", summary: "", explanations: {}, decisions: []}]})}>Добавить управленческий обзор</button>}
      </section>

    </form>
    <section className="panel access-panel"><h2>Задачи исполнения</h2><p className="muted">Перед редактированием задач и фактов сохраните черновик плана. Для завершения задачи укажите подтверждение результата в её карточке.</p>
      <div className="delivery-task-list">{saved.actions.map(task => <button key={task.id} className="secondary" disabled={busy || dirty} onClick={() => onTask(task)}>{String(task.name)} · {task.status === "done" ? "Завершено" : task.status === "doing" ? "В работе" : "Запланировано"}</button>)}</div>
      {!readOnly && <button className="primary" disabled={taskDisabled} onClick={() => onTask()}>Создать задачу</button>}
    </section>

    <section className="panel access-panel"><h2>Поручения, требующие контроля</h2>{!saved.pending.length && <p className="muted">Нет поручений без проверки исполнения и эффекта.</p>}{saved.pending.map(d => <article className="delivery-pending" id={`decision-${d.reference}`} tabIndex={-1} key={d.reference}><strong>{d.name}</strong><p>Обзор {d.period} · срок {d.due} · {d.task_status === "missing" ? "Связанная задача недоступна" : d.task_status === "doing" ? "В работе" : d.task_status === "done" ? "Задача завершена — оцените бизнес-эффект на обзоре" : "Запланировано"}</p>{saved.actions.find(a => a.id === d.action_id) && <button className="secondary" disabled={busy || dirty} onClick={() => onTask(saved.actions.find(a => a.id === d.action_id))}>Открыть задачу поручения</button>}
      {!readOnly && <div className="diagnosis-editor"><UIField label="Обзор для проверки поручения" ><select disabled={busy} value={followupTargets[d.reference] || ""} onChange={e => setFollowupTargets(current => ({...current, [d.reference]: e.target.value}))}><option value="">Выберите открытый обзор</option>{draft.reviews.filter(r => !saved.reviews[r.id]?.closed).map(r => <option key={r.id} value={r.id}>{r.period || "Обзор без месяца"}</option>)}</select></UIField><button className="secondary" disabled={busy || !followupTargets[d.reference]} onClick={() => {
        const review = draft.reviews.find(r => r.id === followupTargets[d.reference] && !saved.reviews[r.id]?.closed);
        if (!review) {setError("Выберите открытый обзор для проверки поручения."); return;}
        if (review.decisions.some(item => item.followup_id === d.reference)) {setError("Поручение уже добавлено в этот обзор."); return;}
        changeReview(review, {decisions: [...review.decisions, {id: id(), name: `Проверка: ${d.name}`, owner_id: d.owner_id, due: d.due, action_id: d.action_id, check_result: "", followup_id: d.reference}]});
      }}>Добавить проверку поручения</button></div>}
    </article>)}</section>
    <section className="panel access-panel"><h2>История плана исполнения</h2>{!saved.history.length && <p className="muted">Появится после первого сохранения.</p>}{saved.history.map(entry => <details key={entry.version} onToggle={e => {if (e.currentTarget.open) void loadVersion(entry.version);}}><summary>{entry.action === "close" ? "Закрытие обзора" : "Изменение плана"} · версия {entry.version} · {entry.actor} · {new Date(entry.at).toLocaleString("ru-RU")}</summary>{versionErrors[entry.version] && <p role="alert">{versionErrors[entry.version]}</p>}{versions[entry.version] ? <><ul>{versions[entry.version].initiatives.map(i => <li key={i.id}><strong>{i.name || "Без названия"}</strong> · срок {i.due || "Не указан"} · бюджет {i.budget} ₽<p className="diagnosis-text">{i.result}</p></li>)}</ul>{versions[entry.version].reviews.map(r => <p className="diagnosis-text" key={r.id}>{r.period || "Без месяца"}: {r.summary}</p>)}</> : <button className="secondary" onClick={() => void loadVersion(entry.version)}>Загрузить версию</button>}</details>)}</section>
  </div>;
}
