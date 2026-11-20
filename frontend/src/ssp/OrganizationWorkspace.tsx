import {Field as UIField} from "../ui";
import {StatePanel} from "../ui";
import {Card} from "../ui";
import {useState} from "react";
import {type Item} from "./model";
import {actions, SelectField, TextField, Timestamp, useWork, WorkForm, WorkStatus} from "./WorkForm";

type RecordItem = {id: string; version: number; kind: string; linked: boolean; payload: {name: string; description: string; owner_id: string; unit_id: string; source?: {project: string; kind: string; id: string}}};
type Organization = {company_id: string; version: number; role: string; payload: {name: string; industry: string; description: string}; records: RecordItem[]; projects: {project_id: string; name: string}[]; history: {at: string; actor: string; action: string}[]};
const kinds: Record<string,string> = {units:"Подразделения",people:"Ответственные",processes:"Процессы",metrics:"Показатели"};
export function OrganizationWorkspace({projectId, data, onOpen}: {projectId: string; data: Record<string, Item[]>; onOpen: (page: string) => void}) {
  const w = useWork<Organization>(projectId, "organization");
  const [kind, setKind] = useState("units");
  const v=w.value;
  function recordFields(item?: RecordItem) {return <div className="fields"><TextField name="name" label="Название общей записи" value={item?.payload.name}/><TextField name="description" label="Описание общей записи" type="textarea" value={item?.payload.description}/><SelectField name="owner_id" label="Ответственный из общего профиля" required={false} value={item?.payload.owner_id} items={v?.records.filter(r=>r.kind==="people").map(r=>({id:r.id,name:r.payload.name})) || []}/><SelectField name="unit_id" label="Подразделение из общего профиля" required={false} value={item?.payload.unit_id} items={v?.records.filter(r=>r.kind==="units").map(r=>({id:r.id,name:r.payload.name})) || []}/></div>;}
  return <div className="consulting-workspace"><section className="panel access-panel"><h2>Общий цифровой профиль организации</h2><p className="muted">Общие записи доступны проектам одной организации. Рабочие модели и фактические значения показателей остаются внутри проектов. Руководитель явно публикует нужные сведения в общий профиль; совпадение названий не объединяет компании.</p><WorkStatus work={w}/>
    {!v ? (w.error ? null : <StatePanel kind="loading" title="Загружаем профиль…"/>) : <div key={w.epoch}><h3>{v.payload.name}</h3><p>{v.payload.industry}</p><p>{v.payload.description}</p><p>Доступные вам проекты этой организации: {v.projects.map(p=>p.name).join(", ")}</p>
      <p className="muted">Чтобы создать ещё один проект этой компании, выберите существующую организацию в форме нового проекта.</p><button className="secondary" onClick={()=>onOpen("settings")}>Открыть управление проектами</button> <button className="secondary" onClick={()=>onOpen("company/requisites")}>Реквизиты и продукция в 719</button>
      {v.role === "admin" && <details><summary>Изменить общий профиль</summary><WorkForm key={v.version} work={w} id="profile" action="Сохранить общий профиль" hidden={{action:"profile",version:v.version}}><div className="fields"><TextField name="name" label="Название организации" value={v.payload.name}/><TextField name="industry" label="Отрасль организации" value={v.payload.industry}/><TextField name="description" label="Описание организации" value={v.payload.description} type="textarea"/></div></WorkForm></details>}
      <UIField label="Раздел общего профиля" ><select value={kind} onChange={e=>{if(w.canSwitch())setKind(e.target.value);}}>{Object.entries(kinds).map(([k,n])=><option key={k} value={k}>{n}</option>)}</select></UIField>
      {v.role === "admin" && <><details><summary>Добавить общую запись</summary><WorkForm key={kind} work={w} id="new" action="Создать общую запись" hidden={{action:"record",kind,version:0}}>{recordFields()}</WorkForm></details>
        <details><summary>Опубликовать сведения текущего проекта</summary><WorkForm work={w} key={kind} id="publish" action="Опубликовать в общий профиль" hidden={{action:"publish",kind,version:0}}><SelectField name="source_id" label="Объект текущего проекта" items={(data[kind] || []).filter(i=>!v.records.some(r=>r.payload.source?.project===projectId && r.payload.source?.kind===kind && r.payload.source?.id===i.id))}/></WorkForm></details></>}
      {!v.records.some(r=>r.kind===kind)&&<StatePanel kind="empty" title="В этом разделе общего профиля пока нет записей.">{v.role==="admin"?"Добавьте общую запись или опубликуйте объект текущего проекта.":"Обратитесь к руководителю, чтобы добавить сведения в общий профиль организации."}</StatePanel>}
      {v.records.filter(r=>r.kind===kind).map(r=><Card key={r.id} className="work-card"><h3>{r.payload.name}</h3><p>{r.payload.description}</p><p>{r.linked ? "Используется текущим проектом" : "Общая запись организации"} · версия {r.version}</p><p>Ответственный: {v.records.find(p=>p.id===r.payload.owner_id)?.payload.name || "Не указан"} · Подразделение: {v.records.find(p=>p.id===r.payload.unit_id)?.payload.name || "Не указано"}</p>
        {v.role !== "viewer" && <button className="secondary" disabled={w.busy} onClick={()=>void w.execute({action:r.linked?"unlink":"link",id:r.id})}>{r.linked?"Убрать из профиля проекта":"Использовать в проекте"}</button>}
        {r.payload.source?.project===projectId && <button className="secondary" onClick={()=>onOpen(r.kind==="processes"?`processes/${r.payload.source!.id}`:r.kind==="metrics"?"strategy":"company")}>Открыть исходный объект проекта</button>}
        {v.role === "admin" && <details><summary>Изменить общую запись</summary><WorkForm key={r.version} work={w} id={`record-${r.id}`} action="Сохранить общую запись" hidden={{action:"record",kind:r.kind,id:r.id,version:r.version}}>{recordFields(r)}</WorkForm></details>}
      </Card>)}
      <details><summary>История общего профиля</summary>{v.history.map((e,i)=><p key={i}>{actions[e.action]} · {e.actor} · <Timestamp value={e.at}/></p>)}</details>
    </div>}
  </section></div>;
}
