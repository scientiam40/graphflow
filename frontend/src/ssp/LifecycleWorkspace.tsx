import {ObjectPanel} from "../ui/ObjectPanel";
import {CollectionToolbar} from "../ui/CollectionToolbar";
import {useObjectAnchor} from "../ui/useObjectAnchor";
import {Field as UIField} from "../ui";
import {StatePanel} from "../ui";
import {Card, StatusBadge} from "../ui";
import {useEffect, useRef, useState} from "react";
import {id, type Item, type Project} from "./model";
import {request, type Case, type Page} from "../modules/pp719/api";
import {actions, SelectField, TextField, Timestamp, useWork, WorkForm, WorkStatus, type Work} from "./WorkForm";

type Deliverable = {id: string; version: number; status: string; payload: {name: string; content: string; criteria: string; reviewer_id: string}; history: {version: number; at: string; actor: string; action: string; note: string; snapshot: {status: string; payload: Deliverable["payload"]}}[]};
type Acceptance = {role: string; user_id: string; reviewers: {id: string; name: string}[]; items: Deliverable[]};
const statuses: Record<string, string> = {draft: "Черновик", submitted: "На приёмке у заказчика", returned: "Возвращено на доработку", accepted: "Принято заказчиком", proposed: "Предложено", implementing: "Внедряется", verified: "Внедрение принято", published: "Опубликовано"};

export function AcceptanceWorkspace({projectId}: {projectId: string}) {
  const w = useWork<Acceptance>(projectId, "acceptance");
  const v = w.value;
  const edit = v?.role !== "viewer";
  const [query,setQuery]=useState("");const [filter,setFilter]=useState("");
  const [selected,setSelected]=useState(()=>location.hash.split("/")[1]||"");
  const seen=useRef<string[]|null>(null);
  useEffect(()=>{
    if(!v)return;
    const ids=v.items.map(i=>i.id);
    const added=seen.current?ids.find(id=>!seen.current!.includes(id)):undefined;
    if(added)setSelected(added);
    else if(seen.current===null&&!selected&&ids.length===1)setSelected(ids[0]);
    seen.current=ids;
  },[v]);
  useObjectAnchor("acceptance",!!v);
  const results=v?.items.filter(i=>(!filter||i.status===filter)&&`${i.payload.name} ${i.payload.content}`.toLocaleLowerCase("ru").includes(query.toLocaleLowerCase("ru")))||[];
  function fields(item?: Deliverable) {return <div className="fields">
    <TextField name="name" label="Название результата" value={item?.payload.name}/>
    <TextField name="content" label="Содержание передаваемого результата" type="textarea" value={item?.payload.content}/>
    <TextField name="criteria" label="Критерии приёмки результата" type="textarea" value={item?.payload.criteria}/>
    <SelectField name="reviewer_id" label="Представитель заказчика" items={v?.reviewers || []} value={item?.payload.reviewer_id}/>
  </div>;}
  return <div className="consulting-workspace"><section className="panel access-panel"><h2>Приёмка результатов консалтинга</h2>
    <p className="muted">Выберите реального представителя заказчика среди участников проекта. Только назначенная учётная запись принимает или возвращает результат. При передаче фиксируется версия модели проекта.</p>
    <WorkStatus work={w}/>{!v ? (w.error ? null : <StatePanel kind="loading" title="Загружаем результаты…"/>) : <div key={w.epoch}>
      {edit && <details><summary>Добавить результат</summary><WorkForm work={w} id="new" action="Создать результат" hidden={{action:"create"}}>{fields()}</WorkForm></details>}
      {!!v.items.length&&<CollectionToolbar label="Результаты консалтинга" query={query} onQuery={value=>{if(w.canSwitch())setQuery(value);}} filter={filter} onFilter={value=>{if(w.canSwitch())setFilter(value);}} options={["draft","submitted","returned","accepted"].map(value=>({value,label:statuses[value]}))} total={v.items.length} shown={results.length}/>}
      {!!v.items.length&&!results.length&&<StatePanel kind="empty" title="По этим условиям результатов нет">Измените поиск или сбросьте фильтр.</StatePanel>}
      {!v.items.length && <StatePanel kind="empty" title="Результатов на приёмке пока нет.">{v.role==="viewer"?"Ожидайте передачи результата консультантом или обратитесь к руководителю проекта.":"Откройте «Добавить результат», укажите содержание, критерии и представителя заказчика."}</StatePanel>}
      {!!v.items.length&&<div className="gf-master-detail"><div className="gf-master-list" role="group" aria-label="Результаты консалтинга">{results.map(item=><button type="button" className="gf-initiative-row" key={item.id} title={item.payload.name} aria-pressed={selected===item.id} onClick={()=>{if(w.canSwitch())setSelected(item.id);}}><span><strong>{item.payload.name}</strong><small>{statuses[item.status]}</small></span><span>Версия {item.version}</span></button>)}</div>
      {v.items.filter(item=>item.id===selected).map(item=><ObjectPanel key={item.id} objectId={item.id} title={item.payload.name} label="Результат консалтинга" onClose={()=>{if(w.canSwitch())setSelected("");}}><Card className="work-card" id={`acceptance-${item.id}`} tabIndex={-1}><p role="status"><StatusBadge status={item.status} label={statuses[item.status]}/> · версия {item.version}</p>
        <p className="preserve-lines">{item.payload.content}</p><p><strong>Критерии:</strong> {item.payload.criteria}</p><p>Заказчик: {v.reviewers.find(r => r.id === item.payload.reviewer_id)?.name || "Доступ представителя отозван"}</p>
        {edit && ["draft", "returned"].includes(item.status) && <details><summary>Доработать результат</summary><WorkForm key={item.version} work={w} id={`edit-${item.id}`} action="Сохранить доработку" hidden={{action:"revise", id:item.id, version:item.version}}>{fields(item)}</WorkForm></details>}
        {edit && item.status === "draft" && <button className="primary" disabled={w.busy} onClick={() => void w.execute({action:"submit", id:item.id, version:item.version})}>Передать заказчику</button>}
        {item.status === "submitted" && <WorkForm key={item.version} work={w} id={`decision-${item.id}`} action="Зафиксировать решение" hidden={{id:item.id, version:item.version}}>
          <SelectField name="action" label="Действие приёмки" items={[{id:"comment",name:"Оставить замечание"}, ...(item.payload.reviewer_id === v.user_id ? [{id:"return",name:"Вернуть на доработку"},{id:"accept",name:"Принять результат"}] : [])]}/>
          <TextField name="note" label="Замечание или основание решения" type="textarea"/>
        </WorkForm>}
        <details><summary>Версии и решения ({item.history.length})</summary>{item.history.map(e => <section key={e.version} className="work-history"><strong>Версия {e.version} · {actions[e.action]}</strong><p>{e.actor} · <Timestamp value={e.at}/></p>{e.note && <p>{e.note}</p>}<p>{e.snapshot.payload.content}</p><p>Критерии: {e.snapshot.payload.criteria}</p></section>)}</details>
      </Card></ObjectPanel>)}</div>}
    </div>}
  </section></div>;
}

type Adoption = {id: string; version: number; status: string; payload: {process_id: string; scenario_id: string; owner_id: string; initiative_id: string; criteria: string; acceptance_evidence?: string; action_ids: string[]; target: {process_steps: Item[]}; previous_model?: {process_steps: Item[]}}; history: {version: number; at: string; actor: string; action: string}[]};
type Implementation = {revision:number; diagrams:Item[]; steps:Item[]; flows:Item[]; role: string; processes: Item[]; scenarios: Item[]; people: Item[]; actions: Item[]; initiatives: Item[]; items: Adoption[]};
function TargetEditor({work,v,scenario}: {work:Work;v:Implementation;scenario:Item}) {
  const originalSteps=v.steps.filter(s=>s.scenario_id===scenario.id);
  const originalFlows=v.flows.filter(s=>s.scenario_id===scenario.id);
  const [steps,setSteps]=useState(originalSteps);
  const [flows,setFlows]=useState(originalFlows);
  const formId=`target-${scenario.id}`;
  return <WorkForm work={work} id={formId} action="Сохранить целевую модель" hidden={{action:"target",scenario_id:scenario.id,revision:v.revision}} onReset={()=>{setSteps(originalSteps);setFlows(originalFlows);}} data={f=>({steps:steps.map(s=>({id:s.id,name:String(f.get(`name-${s.id}`)),description:String(f.get(`description-${s.id}`)),kind:String(f.get(`kind-${s.id}`))})),flows:flows.map(s=>({id:s.id,from_step_id:String(f.get(`from-${s.id}`)),to_step_id:String(f.get(`to-${s.id}`)),name:String(f.get(`label-${s.id}`))}))})}>
    <h4>Шаги целевого процесса</h4>{steps.map((s,i)=><section className="work-card" key={s.id}><TextField name={`name-${s.id}`} label={`Название шага ${i+1}`} value={String(s.name||"")}/><TextField name={`description-${s.id}`} label={`Описание шага ${i+1}`} value={String(s.description||"")} required={false} type="textarea"/><SelectField name={`kind-${s.id}`} label={`Тип шага ${i+1}`} value={String(s.kind||"operation")} items={[{id:"operation",name:"Действие"},{id:"decision",name:"Проверка / решение"}]}/><button className="secondary" type="button" onClick={()=>{setSteps(x=>x.filter(a=>a.id!==s.id));setFlows(x=>x.filter(a=>a.from_step_id!==s.id&&a.to_step_id!==s.id));work.mark(formId,true);}}>Убрать шаг и его переходы</button></section>)}
    <button type="button" className="secondary" onClick={()=>{setSteps(x=>[...x,{id:id(),name:"",description:"",kind:"operation"}]);work.mark(formId,true);}}>Добавить шаг целевой модели</button>
    <h4>Переходы целевого процесса</h4>{flows.map((f,i)=><section className="work-card" key={f.id}><SelectField name={`from-${f.id}`} label={`Начальный шаг перехода ${i+1}`} value={String(f.from_step_id||"")} items={steps.map((s,j)=>({id:s.id,name:`Шаг ${j+1} · ${String(s.name||"Новый")}`}))}/><SelectField name={`to-${f.id}`} label={`Конечный шаг перехода ${i+1}`} value={String(f.to_step_id||"")} items={steps.map((s,j)=>({id:s.id,name:`Шаг ${j+1} · ${String(s.name||"Новый")}`}))}/><TextField name={`label-${f.id}`} label={`Условие перехода ${i+1}`} value={String(f.name||"")} required={false}/><button type="button" className="secondary" onClick={()=>{setFlows(x=>x.filter(a=>a.id!==f.id));work.mark(formId,true);}}>Убрать переход</button></section>)}
    <button type="button" className="secondary" onClick={()=>{setFlows(x=>[...x,{id:id(),from_step_id:"",to_step_id:"",name:""}]);work.mark(formId,true);}}>Добавить переход целевой модели</button>
  </WorkForm>;
}
export function ImplementationWorkspace({projectId, onProject, onOpen}: {projectId: string; onProject: (p: Project) => void; onOpen: (p: string) => void}) {
  const w = useWork<Implementation>(projectId, "implementation");
  const v = w.value;
  const [query,setQuery]=useState("");const [filter,setFilter]=useState("");
  const adoptions=v?.items.filter(i=>(!filter||i.status===filter)&&`${v.processes.find(p=>p.id===i.payload.process_id)?.name||""} ${i.payload.criteria}`.toLocaleLowerCase("ru").includes(query.toLocaleLowerCase("ru")))||[];

  useEffect(()=>{let active=true; if(v) void import("./model").then(({api})=>api<Project>(`projects/${projectId}`)).then(p=>{if(active)onProject(p);}).catch(e=>{if(active)w.reportError(e);});return ()=>{active=false;};},[v?.revision,projectId]);
  async function publish(item: Adoption) {
    await w.execute({action:"publish", id:item.id, version:item.version});
  }
  return <div className="consulting-workspace"><section className="panel access-panel"><h2>Внедрение целевой модели процессов</h2>
    <p className="muted">Выберите целевой вариант и задачи из связанной инициативы. После начала модель фиксируется. Публикация доступна руководителю после приёмки выполнения всех задач. Прежние схемы сохраняются в истории, действующая схема заменяется блок-схемой целевой модели.</p>
    <button className="secondary" onClick={() => onOpen("processes")}>Открыть моделирование процессов</button> <button className="secondary" onClick={() => onOpen("execution")}>Открыть инициативы и задачи</button>
    <WorkStatus work={w}/>{!v ? (w.error ? null : <StatePanel kind="loading" title="Загружаем внедрения…"/>) : <div key={w.epoch}>
      {v.role !== "viewer" && <details><summary>Подготовить целевой вариант процесса</summary><WorkForm work={w} id="scenario" action="Создать целевой вариант" hidden={{action:"scenario",revision:v.revision}}><SelectField name="process_id" label="Исходный процесс" items={v.processes}/><TextField name="name" label="Название целевого варианта"/><SelectField name="diagram_id" label="Исходная сохранённая схема" items={v.diagrams} required={false}/><p className="muted">Блок-схему или межфункциональную схему можно взять за основу шагов. Если шаги уже описаны, оставьте выбор пустым. Остальные нотации автоматически не преобразуются.</p></WorkForm>
        {v.scenarios.map(s=><details key={s.id}><summary>{String(s.name)} · редактировать шаги и переходы</summary><TargetEditor key={`${s.id}-${v.revision}`} work={w} v={v} scenario={s}/><button disabled={w.busy} className="secondary" onClick={()=>void w.execute({action:"plan",scenario_id:s.id,revision:v.revision})}>Сформировать задачи изменений</button></details>)}
      </details>}
      {v.role !== "viewer" && <details><summary>Предложить внедрение</summary><WorkForm work={w} id="new" action="Создать внедрение" hidden={{action:"create"}} data={f => ({action_ids:f.getAll("action_ids")})}>
        <div className="fields"><SelectField name="scenario_id" label="Целевой вариант" items={v.scenarios}/><SelectField name="owner_id" label="Ответственный за внедрение" items={v.people}/><SelectField name="initiative_id" label="Инициатива стратегии" items={v.initiatives}/><TextField name="criteria" label="Критерии приёмки внедрения" type="textarea"/></div>
        <fieldset><legend>Задачи внедрения из инициативы</legend>{v.actions.map(a => <label className="work-check" key={a.id}><input type="checkbox" name="action_ids" value={a.id}/>{String(a.name)} · {String(a.status)}</label>)}</fieldset>
      </WorkForm></details>}
      {!!v.items.length&&<CollectionToolbar label="Внедрения процессов" query={query} onQuery={value=>{if(w.canSwitch())setQuery(value);}} filter={filter} onFilter={value=>{if(w.canSwitch())setFilter(value);}} options={["proposed","implementing","verified","published"].map(value=>({value,label:statuses[value]}))} total={v.items.length} shown={adoptions.length}/>}
      {!!v.items.length&&!adoptions.length&&<StatePanel kind="empty" title="Внедрения по этим условиям не найдены">Измените поиск или сбросьте фильтр.</StatePanel>}
      {!v.items.length && <StatePanel kind="empty" title="Внедрения ещё не предложены.">{v.role==="viewer"?"Обратитесь к руководителю проекта, чтобы уточнить план внедрения.":"Подготовьте целевой вариант, сформируйте задачи и включите их в инициативу перед предложением внедрения."}</StatePanel>}
      {adoptions.map(item => <Card className="work-card" key={item.id}><h3>{String(v.processes.find(p => p.id === item.payload.process_id)?.name || "Процесс удалён")}</h3><p role="status"><StatusBadge status={item.status} label={statuses[item.status]}/> · версия {item.version}</p><p>Критерии: {item.payload.criteria}</p><p>Ответственный: {String(v.people.find(p => p.id === item.payload.owner_id)?.name || "Отсутствует")}</p>
        <ul>{item.payload.action_ids.map(id => <li key={id}>{String(v.actions.find(a => a.id === id)?.name || "Задача удалена")} · {String(v.actions.find(a => a.id === id)?.status || "нет")}</li>)}</ul>
        {item.status === "proposed" && v.role !== "viewer" && <button disabled={w.busy} onClick={() => void w.execute({action:"start",id:item.id,version:item.version})}>Начать внедрение</button>}
        {item.status === "implementing" && v.role === "admin" && <WorkForm work={w} id={`verify-${item.id}`} action="Принять внедрение" hidden={{action:"verify",id:item.id,version:item.version}}><TextField name="evidence" label="Подтверждение выполнения критериев" type="textarea"/></WorkForm>}
        {item.status === "verified" && v.role === "admin" && <button disabled={w.busy} onClick={() => void publish(item)}>Опубликовать действующую модель</button>}
        {item.payload.acceptance_evidence && <p>Подтверждение: {item.payload.acceptance_evidence}</p>}
        <details><summary>Зафиксированная целевая модель</summary><ol>{item.payload.target.process_steps.map(s => <li key={s.id}>{String(s.name)} · {String(s.description || "")}</li>)}</ol></details>
        {item.payload.previous_model && <details><summary>Предыдущая действующая модель</summary><ol>{item.payload.previous_model.process_steps.map(s => <li key={s.id}>{String(s.name)} · {String(s.description || "")}</li>)}</ol><button className="secondary" onClick={() => {const url=URL.createObjectURL(new Blob([JSON.stringify(item.payload.previous_model,null,2)],{type:"application/json"})); const a=document.createElement("a"); a.href=url; a.download="previous-process.json"; a.click(); setTimeout(() => URL.revokeObjectURL(url),1000);}}>Скачать архив предыдущей модели и схем</button></details>}
        <details><summary>История внедрения</summary>{item.history.map(e => <p key={e.version}>{actions[e.action]} · {e.actor} · <Timestamp value={e.at}/></p>)}</details>
      </Card>)}
    </div>}
  </section></div>;
}

type Links = {role: string; processes: Item[]; initiatives: Item[]; items: {id: string; version: number; case_id: string; object_kind: "processes" | "initiatives"; object_id: string; title: string; verified_at: string}[]};
export function Shared719Workspace({projectId, onOpen}: {projectId: string; onOpen: (p: string) => void}) {
  const w = useWork<Links>(projectId, "shared719");
  const [cases, setCases] = useState<Case[]>([]);
  const [page, setPage] = useState(1);
  const [count, setCount] = useState(0);
  const [error, setError] = useState("");
  const [kind, setKind] = useState<"processes" | "initiatives">("processes");
  async function loadCases(next: number) {try {const result=await request<Page<Case>>(`/719/api/cases?page=${next}`,{headers:{"X-Graphflow-Project":projectId}}); setCases(result.items); setCount(result.count); setPage(next); setError("");} catch(e) {setError((e as Error).message);}}
  const v = w.value;
  return <div className="consulting-workspace"><section className="panel access-panel"><h2>Связи с модулем 719</h2><p className="muted">Связываются существующие дела текущей организации. Компания и пользователь определяются общим входом Graphflow. Копии дел и отдельные учётные записи не создаются.</p><WorkStatus work={w}/>{error && <p role="alert">{error}</p>}
    {!v ? (w.error ? null : <StatePanel kind="loading" title="Загружаем связи…"/>) : <div key={w.epoch}>
      {v.role !== "viewer" && <><button className="secondary" disabled={w.busy} onClick={() => void loadCases(1)}>Загрузить дела 719</button>{count > 25 && <div><button disabled={page <= 1} onClick={() => void loadCases(page-1)}>Предыдущие дела</button> Страница {page} <button disabled={page*25 >= count} onClick={() => void loadCases(page+1)}>Следующие дела</button></div>}
        <WorkForm work={w} id="new" action="Связать с делом" hidden={{action:"link",object_kind:kind}}>
          <SelectField name="case_id" label="Дело 719" items={cases.map(c => ({id:c.id,name:c.title}))}/>
          <UIField label="Тип объекта" ><select value={kind} onChange={e => setKind(e.target.value as typeof kind)}><option value="processes">Процесс</option><option value="initiatives">Инициатива</option></select></UIField>
          <SelectField key={kind} name="object_id" label="Объект Graphflow" items={v[kind]}/>
        </WorkForm></>}
      {!v.items.length && <StatePanel kind="empty" title="Связанных дел пока нет.">{v.role==="viewer"?"Связи может добавить участник проекта с правом редактирования.":"Загрузите существующие дела 719 и выберите процесс или инициативу для связи."}</StatePanel>}
      {v.items.filter(i=>!location.hash.split("/")[1] || i.case_id===location.hash.split("/")[1]).map(i => <Card className="work-card" key={i.id}><h3>{i.title}</h3><p>{i.object_kind === "processes" ? "Процесс" : "Инициатива"}: {String(v[i.object_kind].find(x => x.id === i.object_id)?.name || "Объект удалён")}</p><p className="muted">Доступ к делу проверен: <Timestamp value={i.verified_at}/></p>
        <button onClick={() => onOpen(`pp719/cases/${i.case_id}/overview?project=${projectId}`)}>Открыть дело 719</button> <button className="secondary" onClick={() => onOpen(i.object_kind === "processes" ? `processes/${i.object_id}` : "execution")}>Открыть {i.object_kind === "processes" ? "процесс" : "инициативы"}</button>
        {v.role !== "viewer" && <button className="secondary" disabled={w.busy} onClick={() => void w.execute({action:"unlink",id:i.id,version:i.version})}>Убрать связь</button>}
      </Card>)}
    </div>}
  </section></div>;
}
