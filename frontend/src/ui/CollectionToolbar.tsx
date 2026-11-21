import {useId, type ReactNode} from "react";

/** Local collection controls. Server-paged registers keep their server search. */
export function CollectionToolbar({label,query,onQuery,total,shown,filter="",onFilter,options=[],actions}: {
  label:string;query:string;onQuery:(value:string)=>void;total:number;shown:number;
  filter?:string;onFilter?:(value:string)=>void;options?:{value:string;label:string}[];actions?:ReactNode;
}) {
  const name=useId();
  return <div className="gf-collection-toolbar" role="group" aria-label={`Управление списком: ${label}`}>
    <label htmlFor={name}><span className="sr-only">Поиск: {label}</span><input id={name} type="search" value={query} onChange={e=>onQuery(e.target.value)} placeholder="Поиск по списку"/></label>
    {onFilter&&<label><span className="sr-only">Фильтр: {label}</span><select value={filter} onChange={e=>onFilter(e.target.value)}><option value="">Все записи</option>{options.map(o=><option value={o.value} key={o.value}>{o.label}</option>)}</select></label>}
    {(query||filter)&&<button type="button" className="secondary" onClick={()=>{onQuery("");onFilter?.("");}}>Сбросить условия</button>}
    <span className="gf-collection-count" role="status">Показано: {shown} из {total}</span><div className="gf-collection-actions">{actions}</div>
  </div>;
}
