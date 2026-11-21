import {useEffect,useState} from "react";
import {StatePanel,StatusBadge} from "../ui";
import {CollectionToolbar} from "../ui/CollectionToolbar";
import {ObjectPanel} from "../ui/ObjectPanel";
import {api,str,type Project,type Item} from "./model";

type Notice={id:string;kind:string;name:string;reason:string;route:string;action:string;due?:string;owner?:string;urgent?:boolean};
type Governance={conflicts:string[];initiatives:Item[];blocked:Record<string,{blocked:boolean}>;overdue:{reference:string;name:string;due:string;owner_id:string;task_status:string}[];people:Item[];approval_current:boolean};
type Acceptance={items:{id:string;status:string;payload:{name:string;reviewer_id:string}}[];user_id:string};
export function DecisionCenter({project,onOpen,onMetric,onObservation}: {project:Project;onOpen:(route:string)=>void;onMetric:(id:string)=>void;onObservation?:(id:string,period:string)=>void}) {
  const [notices,setNotices]=useState<Notice[]>([]),[errors,setErrors]=useState<string[]>([]),[loading,setLoading]=useState(true),[retry,setRetry]=useState(0);
  const [query,setQuery]=useState(""),[filter,setFilter]=useState(""),[selected,setSelected]=useState(""),[limit,setLimit]=useState(10);
  useEffect(()=>{
    let active=true;setLoading(true);setErrors([]);
    const prefix=`projects/${project.id}/`;
    void Promise.allSettled([api<Governance>(prefix+"governance"),api<Acceptance>(prefix+"acceptance")]).then(([governance,acceptance])=>{
      if(!active)return;
      const items:Notice[]=[],issues:string[]=[];
      if(governance.status==="fulfilled"){
        const v=governance.value;
        v.conflicts.forEach((reason,i)=>items.push({id:`resource-${i}`,kind:"Ресурсы",name:"Конфликт портфеля",reason,route:"governance",action:"Разобрать конфликт",urgent:true}));
        v.overdue.forEach(d=>items.push({id:`decision-${d.reference}`,kind:"Поручения",name:d.name,reason:d.task_status==="done"?"Задача завершена, но эффект ещё не проверен.":"Срок поручения прошёл; исполнение требует решения.",due:d.due,owner:String(v.people.find(p=>p.id===d.owner_id)?.name||"Не назначен"),route:`execution/decision/${encodeURIComponent(d.reference)}`,action:"Открыть поручения",urgent:true}));
        v.initiatives.filter(i=>v.blocked[i.id]?.blocked).forEach(i=>items.push({id:`initiative-${i.id}`,kind:"Инициативы",name:String(i.name),reason:"Инициатива заблокирована незавершёнными зависимостями. Проверьте предпосылки в плане исполнения.",route:`execution/${i.id}`,action:"Проверить зависимости"}));
        if(!v.approval_current&&v.initiatives.length)items.push({id:"portfolio",kind:"Согласования",name:"Портфель требует согласования",reason:"Актуальные состав инициатив и ресурсный план не согласованы.",route:"governance",action:"Рассмотреть портфель"});
      }else issues.push("Контроль исполнения: "+governance.reason.message);
      if(acceptance.status==="fulfilled")acceptance.value.items.filter(i=>["submitted","returned"].includes(i.status)).forEach(i=>items.push({id:`acceptance-${i.id}`,kind:"Приёмка",name:i.payload.name,reason:i.status==="returned"?"Заказчик вернул результат. Ознакомьтесь с замечаниями и подготовьте новую версию.":i.payload.reviewer_id===acceptance.value.user_id?"Результат ожидает вашего решения как назначенного представителя заказчика.":"Результат передан назначенному представителю заказчика; ожидается решение.",route:`acceptance/${i.id}`,action:i.status==="returned"?"Открыть замечания":"Открыть приёмку"}));
      else issues.push("Приёмка: "+acceptance.reason.message);
      project.state.metrics.forEach(metric=>{
        const result=project.state.metric_results[metric.id];
        if(!result||result.actual===null)items.push({id:`metric-${metric.id}`,kind:"Показатели",name:str(metric,"name"),reason:"Фактическое значение не внесено. Без факта результат оценить нельзя.",route:"dashboard",action:"Открыть показатели"});
        else if(result.progress!==null&&result.progress<100)items.push({id:`metric-${metric.id}`,kind:"Показатели",name:str(metric,"name"),reason:`Цель не достигнута в последнем расчёте${result.period?` за ${result.period}`:""}: факт ${result.actual}, целевое значение ${result.target??metric.target??"не задано"}.`,route:"dashboard",action:"Разобрать показатель"});
      });
      setNotices(items.sort((a,b)=>Number(!!b.urgent)-Number(!!a.urgent)||(a.due||"9999").localeCompare(b.due||"9999")));setErrors(issues);setLoading(false);
    });return()=>{active=false;};
  },[project.id,project.revision,retry,project.state]);
  const visible=notices.filter(n=>(!filter||n.kind===filter)&&`${n.name} ${n.reason} ${n.owner||""}`.toLocaleLowerCase("ru").includes(query.toLocaleLowerCase("ru")));
  const current=notices.find(n=>n.id===selected);
  return <div className="gf-decision-center">
    <div className="gf-center-heading"><p>Что требует внимания и какое решение нужно принять.</p><button className="secondary" disabled={loading} onClick={()=>setRetry(v=>v+1)}>Обновить центр</button></div>
    {loading&&<StatePanel kind="loading" title="Собираем управленческие решения…"/>}
    {!!errors.length&&<StatePanel kind="error" title="Часть данных недоступна" onRetry={()=>setRetry(v=>v+1)}>{errors.map(e=><p key={e}>{e}</p>)}<p>Количество ниже учитывает только загруженные источники.</p></StatePanel>}
    {!loading&&<><div className="gf-center-counters" aria-label="Состояние проекта">{[["Требует внимания",notices.length],["Срочно",notices.filter(n=>n.urgent).length],["Ожидает приёмки",notices.filter(n=>n.kind==="Приёмка").length]].map(([label,count])=><div key={label}><strong>{count}</strong><span>{label}</span></div>)}</div>
      <CollectionToolbar label="Управленческие решения" query={query} onQuery={v=>{setQuery(v);setLimit(10);}} filter={filter} onFilter={v=>{setFilter(v);setLimit(10);}} options={["Ресурсы","Поручения","Инициативы","Согласования","Приёмка","Показатели"].map(v=>({value:v,label:v}))} total={notices.length} shown={visible.length}/>
      <div className="gf-master-detail"><div className="gf-master-list">{visible.slice(0,limit).map(n=><button type="button" className="gf-initiative-row" key={n.id} aria-pressed={selected===n.id} onClick={()=>setSelected(n.id)}><span><strong>{n.name}</strong><small>{n.kind} · {n.owner||"Команда проекта"}</small></span><span>{n.urgent?"Требует решения":"Рассмотреть"}</span></button>)}
        {!visible.length&&<StatePanel kind="empty" title={query||filter?"Ничего не найдено":errors.length?"В загруженных данных нет открытых вопросов":"Открытых вопросов по проверенным правилам нет"}>{query||filter?"Измените условия поиска.":"Проверьте план инициатив и полноту исходных данных."}</StatePanel>}
        {visible.length>limit&&<button className="secondary" onClick={()=>setLimit(v=>v+10)}>Показать ещё 10</button>}
      </div>{current&&<ObjectPanel objectId={current.id} title={current.name} label={current.kind} onClose={()=>setSelected("")}><StatusBadge status={current.urgent?"stale":"draft"} label={current.urgent?"Требует решения":"На рассмотрении"}/><h3>Почему это здесь</h3><p>{current.reason}</p>{current.owner&&<p>Ответственный: {current.owner}</p>}{current.due&&<p>Срок: {current.due}</p>}<button className="primary" onClick={()=>current.kind==="Показатели"?onMetric(current.id.slice("metric-".length)):onOpen(current.route)}>{current.action}</button>{current.kind==="Показатели"&&onObservation&&<button className="secondary" onClick={()=>{const metricId=current.id.slice("metric-".length);onObservation(metricId,project.state.metric_results[metricId]?.period||new Date().toISOString().slice(0,7));}}>Внести или уточнить факт</button>}</ObjectPanel>}</div>
    </>}
  </div>;
}
