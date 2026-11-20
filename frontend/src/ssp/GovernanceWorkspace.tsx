import {StatePanel} from "../ui";
import {Card} from "../ui";
import {useState} from "react";
import {id, type Item} from "./model";
import {actions, SelectField, TextField, Timestamp, useWork, WorkForm, WorkStatus, type Work} from "./WorkForm";

type Capacity={id:string; weekly_hours:number; user_id:string};
type Allocation={id:string; initiative_id:string; person_id:string; start:string; end:string; weekly_hours:number};
type ResourcePlan={budget:number; capacities:Capacity[]; allocations:Allocation[]};
type ReviewSnapshot={review:{period:string; summary:string; explanations:Record<string,string>}; basis:{metrics:{id:string; name:string; actual:number|null; target:number}[]}};
type Control={role:string; version:number; payload:ResourcePlan; context:string; approval_current:boolean; conflicts:string[]; people:Item[]; initiatives:Item[]; members:{id:string; name:string}[];
  blocked:Record<string,{blocked:boolean}>; overdue:{reference:string; name:string; owner_id:string; due:string; task_status:string}[];
  reminders:{reminder_id:string; name:string; due:string; read:boolean}[];
  reviews:{review_id:string; at:string; actor:string; review_payload:string; snapshot:ReviewSnapshot}[];
  corrections:{review_id:string; version:number; at:string; actor:string; reason:string; snapshot:ReviewSnapshot}[];
  history:{version:number; at:string; actor:string; action:string}[]};
function ResourceForm({work,v}: {work:Work;v:Control}) {
  const [capacities,setCapacities]=useState(v.payload.capacities.map(c=>({...c,key:id()})));
  const [allocations,setAllocations]=useState(v.payload.allocations);
  function remove(key:string,capacity:boolean) {if(capacity)setCapacities(s=>s.filter(x=>x.key!==key));else setAllocations(s=>s.filter(x=>x.id!==key));work.mark("resources",true);}
  return <WorkForm onReset={()=>{setCapacities(v.payload.capacities.map(c=>({...c,key:id()})));setAllocations(v.payload.allocations);}} work={work} id="resources" action="Сохранить ресурсный план" hidden={{action:"save",version:v.version}} data={f=>({payload:{budget:Number(f.get("budget")),capacities:capacities.map(c=>({id:String(f.get(`person-${c.key}`)),weekly_hours:Number(f.get(`hours-${c.key}`)),user_id:String(f.get(`user-${c.key}`))})),allocations:allocations.map(a=>({id:a.id,initiative_id:String(f.get(`initiative-${a.id}`)),person_id:String(f.get(`person-${a.id}`)),start:String(f.get(`start-${a.id}`)),end:String(f.get(`end-${a.id}`)),weekly_hours:Number(f.get(`hours-${a.id}`))}))}})}>
    <TextField name="budget" label="Доступный бюджет портфеля" value={v.payload.budget} type="number"/>
    <h3>Доступность сотрудников</h3><p className="muted">Учётная запись связывает ответственного с его личными напоминаниями внутри Graphflow.</p>
    {capacities.map(c=><div className="work-card" key={c.key}><div className="fields"><SelectField name={`person-${c.key}`} label="Сотрудник ресурса" items={v.people} value={c.id}/><TextField name={`hours-${c.key}`} label="Доступно часов в неделю" value={c.weekly_hours} type="number"/><SelectField name={`user-${c.key}`} label="Учётная запись ответственного" items={v.members} value={c.user_id} required={false}/></div><button type="button" className="secondary" onClick={()=>remove(c.key,true)}>Убрать доступность</button></div>)}
    <button type="button" className="secondary" onClick={()=>{setCapacities(s=>[...s,{key:id(),id:"",weekly_hours:40,user_id:""}]);work.mark("resources",true);}}>Добавить доступность сотрудника</button>
    <h3>Распределение загрузки</h3><p className="muted">Часы резервируются на каждую затронутую неделю целиком, включая неполную неделю. Все суммы бюджета указываются в одной согласованной валюте проекта.</p>
    {allocations.map(a=><div className="work-card" key={a.id}><div className="fields"><SelectField name={`initiative-${a.id}`} label="Инициатива загрузки" items={v.initiatives} value={a.initiative_id}/><SelectField name={`person-${a.id}`} label="Исполнитель загрузки" items={v.people} value={a.person_id}/><TextField name={`start-${a.id}`} label="Начало загрузки" value={a.start} type="date"/><TextField name={`end-${a.id}`} label="Конец загрузки" value={a.end} type="date"/><TextField name={`hours-${a.id}`} label="Часов в неделю на инициативу" value={a.weekly_hours} type="number"/></div><button type="button" className="secondary" onClick={()=>remove(a.id,false)}>Убрать загрузку</button></div>)}
    <button type="button" className="secondary" onClick={()=>{setAllocations(s=>[...s,{id:id(),initiative_id:"",person_id:"",start:"",end:"",weekly_hours:0}]);work.mark("resources",true);}}>Добавить загрузку</button>
  </WorkForm>;
}
export function GovernanceWorkspace({projectId,onOpen}: {projectId:string;onOpen:(page:string)=>void}) {
  const w=useWork<Control>(projectId,"governance");const v=w.value;
  return <div className="consulting-workspace"><section className="panel access-panel"><h2>Контроль исполнения и ресурсов</h2><p className="muted">Согласование фиксирует состав инициатив и ресурсный план. Изменение состава или ресурсов требует нового согласования.</p><button className="secondary" onClick={()=>onOpen("execution")}>Открыть инициативы и управленческие обзоры</button><WorkStatus work={w}/>
    {!v ? (w.error ? null : <StatePanel kind="loading" title="Загружаем контроль исполнения…"/>):<div key={w.epoch}>
      <h3>Портфель инициатив</h3><p role="status">{v.approval_current?"Портфель и ресурсы согласованы":"Требуется согласование актуального портфеля"}</p>
      {v.conflicts.length?<ul className="work-conflicts">{v.conflicts.map((c,i)=><li key={i}>{c}</li>)}</ul>:<p>Конфликтов бюджета, сроков и загрузки не обнаружено.</p>}
      {v.initiatives.filter(i=>v.blocked[i.id]?.blocked).map(i=><p key={i.id}>Инициатива «{String(i.name)}» ожидает выполнения зависимостей.</p>)}
      {v.role==="admin"?<><details><summary>Редактировать ресурсный план</summary><ResourceForm key={`${w.epoch}-${v.version}`} work={w} v={v}/></details><button disabled={w.busy||!!v.conflicts.length||!v.initiatives.length||v.approval_current} className="primary" onClick={()=>void w.execute({action:"approve",version:v.version,context:v.context})}>Согласовать состав и ресурсы</button></>:<><p>Доступный бюджет: {v.payload.budget}</p><p>Ресурсный план изменяет руководитель проекта.</p></>}
      <details><summary>История согласования портфеля</summary>{v.history.map(e=><p key={e.version}>Версия {e.version} · {actions[e.action]} · {e.actor} · <Timestamp value={e.at}/></p>)}</details>
      <h3>Просроченные решения</h3>{!v.overdue.length&&<p>Просроченных поручений без проверки эффекта нет.</p>}{v.overdue.map(d=><Card key={d.reference} className="work-card"><strong>{d.name}</strong><p>Срок: {d.due} · Ответственный: {String(v.people.find(p=>p.id===d.owner_id)?.name||"Отсутствует")}</p><p>{d.task_status==="done"?"Задача завершена; требуется оценка эффекта":"Исполнение требует внимания"}</p></Card>)}
      <h3>Мои напоминания</h3><p className="muted">Формируются автоматически по просроченным решениям и привязке учётной записи к ответственному. Отметка о прочтении сохраняется, само поручение остаётся на контроле до проверки эффекта.</p>{!v.reminders.length&&<p>Личных напоминаний нет.</p>}{v.reminders.map(r=><Card key={r.reminder_id} className="work-card"><strong>{r.name}</strong><p>Срок: {r.due} · {r.read?"Прочитано":"Новое напоминание"}</p>{!r.read&&<button disabled={w.busy} onClick={()=>void w.execute({action:"read",reference:r.reminder_id})}>Отметить прочитанным</button>}</Card>)}
      <h3>Корректировки закрытых протоколов</h3><p className="muted">Уточнение сохраняется отдельной версией с причиной. Факты и поручения исходного обзора сохраняются: изменение фактических данных и проверка исполнения оформляются следующим обзором.</p>
      {v.reviews.map(r=>{const original=r.snapshot;const corrections=v.corrections.filter(c=>c.review_id===r.review_id);const latest=corrections.at(-1);const current=latest?.snapshot||original;return <Card className="work-card" key={r.review_id}><h4>Обзор {original.review.period}</h4><p>Актуальный итог: {current.review.summary}</p><details><summary>Исходный закрытый протокол</summary><p>{original.review.summary}</p><ul>{original.basis.metrics.map(m=><li key={m.id}>{m.name}: план {m.target}, факт {m.actual??"не внесён"}</li>)}</ul></details>
        {v.role==="admin"&&<details><summary>Уточнить итог и пояснения</summary><WorkForm key={latest?.version||0} work={w} id={`correct-${r.review_id}`} action="Зафиксировать корректировку протокола" hidden={{action:"correct",review_id:r.review_id,version:latest?.version||0}} data={f=>({explanations:Object.fromEntries(original.basis.metrics.map(m=>[m.id,String(f.get(`explanation-${m.id}`)||"")]))})}><TextField name="reason" label="Причина корректировки протокола" type="textarea"/><TextField name="summary" label="Уточнённый итог обзора" value={current.review.summary} type="textarea"/>{original.basis.metrics.map(m=><TextField key={m.id} name={`explanation-${m.id}`} label={`Уточнённое пояснение: ${m.name}`} value={current.review.explanations[m.id]||""} required={false} type="textarea"/>)}</WorkForm></details>}
        <details><summary>История корректировок ({corrections.length})</summary>{corrections.map(c=><section className="work-history" key={c.version}><strong>Уточнение {c.version}</strong><p>{c.actor} · <Timestamp value={c.at}/></p><p>Причина: {c.reason}</p><p>{c.snapshot.review.summary}</p>{Object.entries(c.snapshot.review.explanations).map(([k,text])=><p key={k}>{original.basis.metrics.find(m=>m.id===k)?.name}: {text}</p>)}</section>)}</details>
      </Card>;})}
    </div>}
  </section></div>;
}
