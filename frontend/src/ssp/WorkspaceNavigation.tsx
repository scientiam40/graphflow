import {useEffect,useState} from "react";
import {ProductIcon} from "../ui/ProductIcon";
import {groupNavigation} from "./navigation";

type Preferences={favorites:string[];closed:string[]};
function read(key:string,closed:string[]):Preferences {
  try {const v=JSON.parse(localStorage.getItem(key)||"{}");return {favorites:Array.isArray(v.favorites)?v.favorites.filter((s:unknown)=>typeof s==="string"):[],closed:Array.isArray(v.closed)?v.closed.filter((s:unknown)=>typeof s==="string"):closed};}catch{return {favorites:[],closed};}
}
export function WorkspaceNavigation({items,page,accountKey,onNavigate}: {
  items:readonly (readonly string[])[];page:string;accountKey:string;onNavigate:(route:string)=>void;
}) {
  const key=`graphflow-navigation:${accountKey}`;
  const groups=groupNavigation(items);
  const active=groups.find(g=>g.items.some(i=>i[0]===page))?.title;
  const [preferences,setPreferences]=useState(()=>read(key,groups.filter(g=>g.title!==active).map(g=>g.title)));
  const [query,setQuery]=useState("");
  function update(next:Preferences){setPreferences(next);try{localStorage.setItem(key,JSON.stringify(next));}catch{/* Navigation remains usable without storage. */}}
  const [expanded,setExpanded]=useState<string[]>(()=>groups.filter(g=>!preferences.closed.includes(g.title)).map(g=>g.title));
  useEffect(()=>{if(active)setExpanded(v=>v.includes(active)?v:[active]);},[active]);
  const matches=(item:readonly string[])=>item[1].toLocaleLowerCase("ru").includes(query.toLocaleLowerCase("ru"));
  const favorites=items.filter(i=>preferences.favorites.includes(i[0]));
  function row(item:readonly string[]) {
    const [route,label]=item;const favorite=preferences.favorites.includes(route);
    return <div className="gf-nav-row" key={route}>
      <button className={page===route?"active":""} aria-current={page===route?"page":undefined} title={label} onClick={()=>{onNavigate(route);setQuery("");}}><ProductIcon name={route}/><span>{label}</span></button>
      <button className="gf-favorite-toggle" aria-label={`${favorite?"Убрать из избранного":"Добавить в избранное"}: ${label}`} aria-pressed={favorite} onClick={()=>update({...preferences,favorites:favorite?preferences.favorites.filter(v=>v!==route):[...preferences.favorites,route]})}>{favorite?"★":"☆"}</button>
    </div>;
  }
  return <nav aria-label="Разделы Graphflow" className="gf-workspace-navigation">
    <label className="gf-navigation-search"><span className="sr-only">Поиск разделов</span><input type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Найти раздел"/></label>
    {!query&&favorites.length>0&&<section className="navigation-group"><h2>Избранное</h2>{favorites.map(row)}</section>}
    {groups.map(group=>{
      const visible=group.items.filter(matches).filter(i=>!!query||!preferences.favorites.includes(i[0]));
      if(!visible.length)return null;
      const open=!!query||expanded.includes(group.title);
      return <section className="navigation-group" key={group.title} aria-label={group.title}>
        <h2><button className="gf-nav-group-toggle" aria-label={group.title} aria-expanded={open} disabled={!!query} onClick={()=>{const next=open?expanded.filter(v=>v!==group.title):[group.title];setExpanded(next);update({...preferences,closed:groups.filter(g=>!next.includes(g.title)).map(g=>g.title)});}}><span aria-hidden="true">{open?"⌄":"›"}</span>{group.title}<small>{visible.length}</small></button></h2>
        <div hidden={!open}>{visible.map(row)}</div>
      </section>;
    })}
    {!items.some(matches)&&<p className="gf-nav-empty">Раздел не найден</p>}
  </nav>;
}
