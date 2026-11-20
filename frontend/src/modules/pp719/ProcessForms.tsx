import {Table} from "../../ui";
import { useEffect, useRef, useState } from "react";
import { Button, Select, TextInput } from "@gravity-ui/uikit";
import { request, type DocumentFile, type Page } from "./api";

type Template = { id: string; title: string; placeholders: string[]; state: string; builtin_key: string | null; version_id: string };
type Draft = { template_id: string; id: string; title: string; number: number; state: string; created_at: string; author: string; download_url: string; values: Record<string, string> };
type Row = { id: string | null; title: string; builtin_key: string | null; required: boolean; stages: string[]; status: string; prepared: boolean; fields_total: number; fields_filled: number; missing: string[]; versions_count: number; values: Record<string, string> };
type Dashboard = { percent: number; tasks_done: number; tasks_total: number; stages_done: number; stages_total: number; documents_done: number; documents_total: number; uploaded: number; fields_filled: number; fields_total: number; fields_missing: number; route_confirmed: boolean; ready: boolean };
type Material = { id: string; title: string; expected: string[]; state: string; evidence: {version_id: string; name: string; clean: boolean; accepted: boolean; current: boolean}[] };
type Forms = { drafts: Draft[]; materials: Material[]; optional_fields: string[]; items: Template[]; defaults: Record<string, string>; content_defaults: Record<string, string>; field_labels: Record<string, string>; revision: number; checklist: Row[]; dashboard: Dashboard };
type Edit = { number: number; values: Record<string, string>; created_at: string; author: string };
type Workspace = { template_text: string; revision: number; values: Record<string, string>; edit_number: number; edits: Edit[]; drafts: Draft[]; templates: {version_id: string; name: string; state: string; current: boolean; created_at: string; author: string; download_url: string}[] };
const labels: Record<string, string> = { prepared: "Проект сформирован", outdated: "Нужно сформировать заново", blocked: "Файл заблокирован", scanning: "Проверяется файл", editing: "В работе", missing: "Не подготовлен", no_template: "Нет шаблона" };
const fileLabel = (state: string) => ({clean:"Проверка безопасности пройдена", quarantine:"Ожидает проверки безопасности", infected:"Файл заблокирован"})[state] || "Проверка безопасности не завершена";
const when = (value: string) => new Date(value).toLocaleString("ru-RU");
const announce = () => window.dispatchEvent(new Event("preparation-updated"));

export function CaseReadiness({caseId, refreshKey, onNavigate, compact = false, role}: {caseId: string; refreshKey: string; compact?: boolean; role?: string; onNavigate?: (tab: "products" | "forms" | "workflow" | "processing", target?: string) => void}) {
  const [data, setData] = useState<Dashboard | null>(null);
  const [checklist, setChecklist] = useState<Row[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    const load = async () => {
      try { const result = await request<Forms>(`/719/api/cases/${caseId}/forms`); if(active) {setData(result.dashboard); setChecklist(result.checklist); setError("");} }
      catch { if(active) setError("Не удалось обновить показатели готовности."); }
    };
    void load();
    const refresh = () => { if(!document.hidden) void load(); };
    window.addEventListener("preparation-updated", refresh);
    const timer = setInterval(refresh, 15000);
    return () => {active=false; clearInterval(timer); window.removeEventListener("preparation-updated", refresh);};
  }, [caseId, refreshKey]);
  if(!data) return <p role="status" className="muted">{error || "Считаем готовность заявки…"}</p>;
  const nextDocument = checklist.find(row => row.required && !row.prepared && row.id);
  if (compact) return <details className="case-progress-compact"><summary>Состояние подготовки · {data.documents_done} из {data.documents_total} документов · {data.route_confirmed ? "маршрут подтверждён" : "маршрут требует проверки"}</summary><p>Работ выполнено: {data.tasks_done} из {data.tasks_total}. Не заполнено полей: {data.fields_missing}. Это показатели подготовки, а не заключение о соответствии.</p>{error && <p role="alert">{error}</p>}</details>;
  return <section className="readiness-panel" aria-label="Состояние подготовки">
    <div className="readiness-heading"><div><strong>Состояние подготовки</strong><p className="muted">{data.ready ? "Условия внутренней подготовки выполнены. Проверьте комплект перед подачей." : "Подготовка, проверка содержания и безопасность файлов учитываются отдельно."}</p></div></div>
    <div className="readiness-metrics">
      <div><b>{data.documents_done} / {data.documents_total}</b><span>проектов документов</span></div>
      <div><b>{data.stages_done} / {data.stages_total}</b><span>этапов подготовки</span></div>
      <div><b>{data.tasks_done} / {data.tasks_total}</b><span>работ выполнено</span></div>
      <div><b>{data.uploaded}</b><span>исходных документов загружено</span></div>
      <div><b>{data.fields_filled} / {data.fields_total}</b><span>полей заполнено · не хватает {data.fields_missing}</span></div>
    </div>
    {onNavigate && <div className="next-actions" aria-label="Следующие действия">
      {!data.route_confirmed ? <div><strong>Следующий шаг: уточнить исходные сведения</strong><p>{role === "coordinator" ? "Проверьте паспорт продукции, затем согласуйте основание и состав работ в разделе «Требования и работы»." : "Координатор должен подтвердить основание и состав работ. Пока можно изучить паспорт продукции."}</p><Button view="action" onClick={() => onNavigate("products")}>Открыть паспорт продукции</Button></div>
      : nextDocument ? <div><strong>Следующий шаг: {nextDocument.title}</strong><p>{nextDocument.missing.length ? "Не заполнено: " + nextDocument.missing.slice(0, 3).join(", ") + (nextDocument.missing.length > 3 ? " и другие поля" : "") : labels[nextDocument.status] || "Проверьте сведения и подготовьте проект документа."}</p><Button view="action" onClick={() => onNavigate("forms", nextDocument.id || undefined)}>Открыть документ</Button></div>
      : !data.documents_total ? <div><strong>Подготовка шаблонов</strong><p>Если шаблоны ещё не появились, проверьте очередь обработки.</p><Button onClick={() => onNavigate("processing")}>Проверить обработку</Button></div> : !data.ready ? <div><strong>Следующий шаг: завершить работы</strong><p>Проекты документов подготовлены. Проверьте незавершённые работы и подтверждения.</p><Button view="action" onClick={() => onNavigate("workflow")}>Открыть работы</Button></div> : null}
      {data.ready && <div><strong>Проверьте и зафиксируйте комплект</strong><p>Показатели подготовки выполнены. Зафиксированный комплект доступен в процессе заявки.</p><Button onClick={() => onNavigate("workflow")}>Перейти к комплекту</Button></div>}
    </div>}
    <details className="readiness-method"><summary>Основание и смысл показателей</summary><p>{data.route_confirmed ? "Состав маршрута подтверждён." : "Состав и применимость требований необходимо подтвердить."} Сформированный проект документа не означает согласование его содержания. Проверка безопасности файла не подтверждает соответствие продукции. Эти показатели не являются заключением о соответствии или статусом заявки в ГИСП.</p></details>
    {error && <p role="alert">{error}</p>}
  </section>;
}

export function ProcessForms({caseId, role, onOpenNode, initialDocument, onDocumentChange}: {caseId: string; role: string; onOpenNode?: (id:string)=>void; initialDocument?: string | null; onDocumentChange?: (id:string | null)=>void; documents?: {id: string; name: string; number: number; state?: string}[]}) {
  const base = `/719/api/cases/${caseId}/forms`;
  const [data, setData] = useState<Forms | null>(null);
  const [selected, setSelected] = useState("");
  const [workspace, setWorkspace] = useState<Workspace | null>(null);
  const [values, setValues] = useState<Record<string,string>>({});
  const [dirty, setDirty] = useState(false);
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [sourcesLoaded, setSourcesLoaded] = useState(false);
  const sectionRef = useRef<HTMLElement>(null);
  const [title, setTitle] = useState("");
  const [source, setSource] = useState("");
  const [sources, setSources] = useState<DocumentFile[]>([]);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<{document_id: string; id: string; target: string; template_version_id: string; title: string} | null>(null);
  const uploadRef = useRef<HTMLInputElement>(null);
  const [uploadTarget, setUploadTarget] = useState("");
  const readonly = role === "viewer";
  const template = data?.items.find(item=>item.id===selected);
  const row = data?.checklist.find(item=>item.id===selected);
  const load = async () => { const result = await request<Forms>(base); setData(result); return result; };
  const readWorkspace = async (id: string) => request<Workspace>(`${base}/${id}/workspace`);
  const open = async (id: string) => {
    if(dirty && !window.confirm("Есть несохранённые изменения. Перейти без сохранения?")) return;
    setBusy(true); setError("");
    try { const result = await readWorkspace(id); setWorkspace(result); setValues(result.values); setSelected(id); onDocumentChange?.(id); setDirty(false); setNotice(""); requestAnimationFrame(()=>sectionRef.current?.scrollIntoView({block:"start"})); }
    catch(e) {setError(e instanceof Error ? e.message : "Не удалось открыть документ.");}
    finally {setBusy(false);}
  };
  useEffect(()=>{
    if(!initialDocument || !data) return;
    const target=data.items.find(t=>t.id===initialDocument || t.builtin_key===initialDocument);
    if(target && target.id !== selected) void open(target.id);
    else if(target) return;
    else setError("Документ по ссылке не найден в этой заявке. Выберите документ из перечня.");
  },[initialDocument,!!data]);
  const act = async (action: ()=>Promise<unknown>, message: string) => {
    setBusy(true); setError(""); setNotice("");
    try {await action(); await load(); announce(); setNotice(message);}
    catch(e) {setError(e instanceof Error ? e.message : "Не удалось выполнить действие.");}
    finally {setBusy(false);}
  };
  useEffect(()=>{setData(null); setSelected(""); setWorkspace(null); setDirty(false); void load().catch(e=>setError(e.message));},[caseId]);
  useEffect(()=>{
    if(!data?.items.some(item=>item.state==="quarantine") && !data?.checklist.some(item=>item.status==="scanning")) return;
    const timer=setInterval(()=>void load().then(async()=>{if(selected) setWorkspace(await readWorkspace(selected));announce();}).catch(e=>setError(e.message)),4000);
    return ()=>clearInterval(timer);
  },[caseId,selected,data?.items.some(item=>item.state==="quarantine"),data?.checklist.some(item=>item.status==="scanning")]);
  useEffect(()=>{
    if(!dirty) return;
    const prevent = (event: BeforeUnloadEvent) => {event.preventDefault();};
    const leave = (event: Event) => {if(!window.confirm("Есть несохранённые изменения документа. Перейти без сохранения?")) event.preventDefault();};
    window.addEventListener("beforeunload",prevent);
    window.addEventListener("preparation-leave",leave);
    return ()=>{window.removeEventListener("beforeunload",prevent);window.removeEventListener("preparation-leave",leave);};
  },[dirty]);
  useEffect(()=>{
    try { const saved=sessionStorage.getItem(`pending-template:${caseId}`); if(saved) setPending(JSON.parse(saved)); } catch { /* A broken local hint never blocks the workspace. */ }
  },[caseId]);
  useEffect(()=>{
    try {if(pending) sessionStorage.setItem(`pending-template:${caseId}`,JSON.stringify(pending)); else sessionStorage.removeItem(`pending-template:${caseId}`);} catch { /* Uploaded files remain accessible in Documents. */ }
    if(!pending) return;
    let stopped=false, registering=false;
    const poll=async()=>{
      try {
        const result=await request<Page<DocumentFile>>(`/719/api/documents/${pending.document_id}/versions`);
        const file=result.items.find(item=>item.id===pending.id);
        if(stopped || !file || registering) return;
        if(file.state==="infected") {setPending(null);setError("Шаблон заблокирован проверкой безопасности.");return;}
        if(file.state!=="clean") return;
        registering=true;
        await request(pending.target ? `${base}/${pending.target}/workspace` : base, {method:"POST",body:JSON.stringify(pending.target ? {action:"template.replace",version_id:file.id,template_version_id:pending.template_version_id} : {version_id:file.id,title:pending.title})});
        try {sessionStorage.removeItem(`pending-template:${caseId}`);} catch { /* Registration is already saved on the server. */ }
        if(stopped) return;
        setPending(null); await load(); announce(); setNotice("Шаблон добавлен. Все предыдущие версии сохранены.");
        if(pending.target) {const ws=await readWorkspace(pending.target);setWorkspace(ws);setValues(ws.values);setDirty(false);}
      } catch(e) {if(!stopped) {setPending(null);setError(e instanceof Error ? e.message : "Не удалось зарегистрировать шаблон.");}}
    };
    void poll(); const timer=setInterval(()=>void poll(),2500);
    return ()=>{stopped=true;clearInterval(timer);};
  },[pending,caseId]);
  const loadSources=async()=>{
    const all:DocumentFile[]=[]; let page=1;
    while(true) {const result=await request<Page<DocumentFile>>(`/719/api/cases/${caseId}/documents?page=${page}`);all.push(...result.items);if(all.length>=result.count || !result.items.length) break;page++;}
    setSourcesLoaded(true);
    setSources(all.filter(item=>item.state==="clean" && item.name.toLowerCase().endsWith(".docx")));
  };
  const registerExisting=async(target:string)=>{
    await request(target ? `${base}/${target}/workspace` : base,{method:"POST",body:JSON.stringify(target ? {action:"template.replace",version_id:source,template_version_id:template?.version_id} : {title,version_id:source})});
    if(target) {const ws=await readWorkspace(target);setWorkspace(ws);setValues(ws.values);setDirty(false);}
    setSource("");
  };
  const upload=async(file:File)=>{
    if(!file.name.toLowerCase().endsWith(".docx")) {setError("Выберите шаблон в формате DOCX.");return;}
    await act(async()=>{
      const form=new FormData();form.append("file",file);
      const result=await request<DocumentFile>(`/719/api/cases/${caseId}/documents`,{method:"POST",body:form});
      setPending({document_id:result.document_id,id:result.id,target:uploadTarget,template_version_id:template?.version_id || "",title:title.trim() || file.name.replace(/\.docx$/i,"")});
    },"Шаблон загружен. После проверки безопасности он появится в перечне.");
  };
  const save=async()=>{
    if(!template || !workspace) return;
    const result=await request<Workspace>(`${base}/${selected}/workspace`,{method:"POST",body:JSON.stringify({action:"edit.save",template_version_id:template.version_id,expected_edit:workspace.edit_number,values})});
    setWorkspace(result);setDirty(false);
    return result;
  };
  const missing=template?.placeholders.filter(key=>!data?.optional_fields.includes(key) && !values[key]?.trim()) || [];
  const fieldTotal=template?.placeholders.filter(key=>!data?.optional_fields.includes(key)).length || 0;
  const fieldPercent=fieldTotal ? Math.round(100*(fieldTotal-missing.length)/fieldTotal) : 100;
  const versions=workspace?.drafts || [];
  const rows=(data?.checklist || []).filter(item=>!search.trim() || `${item.title} ${item.stages.join(" ")}`.toLocaleLowerCase("ru").includes(search.trim().toLocaleLowerCase("ru"))).filter(item=>filter==="all" || (filter==="prepared" ? item.prepared : !item.prepared));
  const templateTools=(target:string)=><div className="template-tools">
    <p className="muted">Загрузите DOCX с полями {"{{product.name}}"}, {"{{organization.name}}"}, {"{{document.content}}"}. Исходный файл можно скачать и отредактировать в Word. Новая версия не удаляет предыдущие.</p>
    {!target && <label>Название шаблона<TextInput value={title} onUpdate={setTitle}/></label>}
    <div className="document-actions"><Button disabled={busy || !!pending || (target!=="" && dirty)} onClick={()=>{setUploadTarget(target);uploadRef.current?.click();}}>{target ? "Загрузить новую версию с компьютера" : "Загрузить шаблон с компьютера"}</Button><Button disabled={busy} onClick={()=>void act(loadSources,"Доступные DOCX обновлены.")}>Выбрать из документов дела</Button></div>
    {sourcesLoaded && !sources.length && <p className="muted">В деле пока нет проверенных DOCX. Загрузите шаблон с компьютера или дождитесь проверки ранее загруженного файла.</p>}
    {sources.length>0 && <div className="document-actions"><Select aria-label="Файл шаблона из документов дела" width="max" value={source?[source]:[]} options={sources.map(file=>({value:file.id,content:`${file.name} · версия ${file.number}`}))} onUpdate={value=>setSource(value[0] || "")}/><Button disabled={!source || busy || (!target && !title.trim()) || dirty} onClick={()=>void act(()=>registerExisting(target),"Шаблон сохранён.")}>Использовать файл</Button></div>}
  </div>;
  const priorities=["product.name","organization.name","product.purpose","product.models","product.sites","product.code","document.recipient","document.reference","document.content","route.basis","document.date","document.author"];
  const ordered=[...(template?.placeholders || [])].sort((a,b)=>(priorities.indexOf(a)<0?99:priorities.indexOf(a))-(priorities.indexOf(b)<0?99:priorities.indexOf(b)));
  const field=(key:string)=><label key={key}>{data?.field_labels[key] || key}{data?.optional_fields.includes(key) ? " (необязательно)" : " *"}<textarea rows={key==="document.content" ? 10 : 2} maxLength={key==="document.content" ? 120000 : 6000} aria-required={!data?.optional_fields.includes(key)} value={values[key] || ""} disabled={readonly || busy} onChange={event=>{setValues(old=>({...old,[key]:event.target.value}));setDirty(true);}}/></label>;
  return <section ref={sectionRef} className="card document-preparation">
    <input type="file" accept=".docx" ref={uploadRef} hidden onChange={event=>{const file=event.target.files?.[0];event.target.value="";if(file) void upload(file);}}/>
    <div className="card-toolbar"><div><h2>{template ? template.title : "Подготовка документов"}</h2><p className="muted">{template ? "Заполните сведения, сохраните изменения и сформируйте Word." : "Перечень рабочих документов текущего процесса. Откройте документ, чтобы заполнить его и получить файл."}</p></div>{selected && <Button disabled={busy} onClick={()=>{if(!dirty || window.confirm("Есть несохранённые изменения. Вернуться без сохранения?")){setSelected("");onDocumentChange?.(null);setWorkspace(null);setDirty(false);}}}>К перечню документов</Button>}</div>
    {error && <div className="error" role="alert">{error}</div>}
    {notice && <p role="status">{notice}</p>}
    {pending && <p role="status">Проверяется файл шаблона. Не закрывайте этот раздел до завершения регистрации.</p>}
    {!data ? <p>Загружаем документы…</p> : !template ? <>
      <p className="muted">Это рабочие формы подготовки. Состав обязательных документов зависит от продукции и подтверждается специалистом. Ответ на замечания готовится при их получении.</p>
      <div className="document-actions document-list-controls"><label>Найти документ<TextInput value={search} onUpdate={setSearch} placeholder="Название документа или этапа" hasClear/></label><label>Показать<Select value={[filter]} options={[{value:"all",content:"Все документы"},{value:"needs",content:"Требуют подготовки"},{value:"prepared",content:"Проекты сформированы"}]} onUpdate={value=>setFilter(value[0] || "all")}/></label><Button disabled={busy} onClick={()=>void act(load,"Готовность обновлена.")}>Обновить</Button>{role==="coordinator" && data.checklist.some(item=>!item.id) && <Button loading={busy} onClick={()=>void act(()=>request(base,{method:"POST",body:JSON.stringify({action:"library.install"})}),"Рабочие шаблоны добавлены и проверяются.")}>Добавить рабочие шаблоны</Button>}</div>
      <p className="document-list-count">Показано {rows.length} из {data.checklist.length} · проектов сформировано: {data.checklist.filter(item=>item.prepared).length}</p>
      <div className="document-table-wrap"><Table className="preparation-table"><thead><tr><th>Документ и этап</th><th>Состояние</th><th>Заполнение</th><th>Версии</th><th>Действие</th></tr></thead><tbody>{rows.map(item=><tr key={item.id || item.builtin_key}><td><strong>{item.title}</strong><small>{item.stages.join(" · ") || (item.builtin_key ? "Рабочая форма подготовки" : "Собственный шаблон")}{!item.required ? " · по необходимости" : ""}</small>{item.missing.length>0 && <small>Не хватает: {item.missing.join(", ")}</small>}</td><td><span className={`document-status ${item.status}`}>{labels[item.status]}</span></td><td><b>{item.fields_filled} / {item.fields_total}</b><progress aria-label={`Заполнение: ${item.title}`} max={item.fields_total || 1} value={item.fields_filled}/></td><td>{item.versions_count}</td><td><Button disabled={!item.id || busy} onClick={()=>item.id && void open(item.id)}>{item.prepared ? "Открыть" : "Подготовить"}</Button>{item.prepared && data.drafts.find(d=>d.template_id===item.id && d.state==="clean") && <a className="row-download" href={data.drafts.find(d=>d.template_id===item.id && d.state==="clean")!.download_url}>Скачать Word</a>}</td></tr>)}</tbody></Table></div>
      {!rows.length && <p className="muted">По выбранному фильтру документов нет.</p>}
      {role==="coordinator" && <details className="template-section"><summary>Добавить собственный шаблон</summary>{templateTools("")}</details>}
      <h3>Материалы и сведения по этапам</h3><p className="muted">Состав материалов из текущего процесса. Наличие вложения не означает, что оно подтверждает все условия этапа.</p>
      <div className="document-table-wrap"><Table className="preparation-table"><thead><tr><th>Этап</th><th>Что необходимо</th><th>Подтверждения</th><th>Действие</th></tr></thead><tbody>{data.materials.map(stage=><tr key={stage.id}><td><strong>{stage.title}</strong><small>{stage.state}</small></td><td>{stage.expected.map((value,index)=><small key={index}>{value}</small>)}</td><td>{!stage.evidence.length ? <span className="muted">Не приложены</span> : stage.evidence.map(file=><div key={file.version_id}>{file.clean ? <a href={`/719/api/documents/${file.version_id}/download`}>{file.name}</a> : <span>{file.name}</span>}<small>{!file.current ? "Неактуальная версия" : file.accepted && file.clean ? "Принято специалистом" : "Требует проверки"}</small></div>)}</td><td>{onOpenNode && <Button onClick={()=>onOpenNode(stage.id)}>Открыть этап</Button>}</td></tr>)}</tbody></Table></div>

    </> : <>
      <div className="document-editor-summary"><span className={`document-status ${row?.status || "missing"}`}>{labels[row?.status || "missing"]}</span><span>Поля заполнены: {fieldPercent}%</span><span>{dirty ? "Есть несохранённые изменения" : `Редакция полей: ${workspace?.edit_number || 0}`}</span>{template.state==="clean" && <a href={`/719/api/documents/${template.version_id}/download`}>Скачать текущий шаблон Word</a>}</div>
      <dl className="document-state-grid" aria-label="Содержание, файл и безопасность"><div><dt>Содержание</dt><dd>{dirty ? "Есть несохранённые изменения" : workspace?.edit_number ? "Редакция полей сохранена" : "Поля ещё не сохранены"}</dd></div><div><dt>Файл Word</dt><dd>{versions.length ? `Сформировано версий: ${versions.length}` : "Не сформирован"}</dd></div><div><dt>Безопасность шаблона</dt><dd>{fileLabel(template.state)}</dd></div></dl>
      {template.state!=="clean" && <p role="status">Формирование Word недоступно: {fileLabel(template.state).toLowerCase()}. Поля можно заполнять и сохранять. Проверка безопасности не подтверждает правильность содержания.</p>}
      <p className="muted">Поля со звёздочкой нужны для формирования Word. Незавершённую работу можно сохранить в любой момент.</p>
      <div className="document-fields">{ordered.filter(key=>!data.optional_fields.includes(key)).map(field)}</div>
      {ordered.some(key=>data.optional_fields.includes(key)) && <details className="optional-fields"><summary>Дополнительные сведения · необязательно</summary><div className="document-fields">{ordered.filter(key=>data.optional_fields.includes(key)).map(field)}</div></details>}
      {missing.length>0 && <p className="muted">Для формирования заполните: {missing.map(key=>data.field_labels[key] || key).join(", ")}. Незавершённый документ можно сохранить.</p>}
      <div className="document-actions document-save-bar" aria-label="Действия с документом"><Button loading={busy} disabled={readonly || !dirty} onClick={()=>void act(save,"Изменения сохранены. Предыдущие редакции доступны в истории.")}>Сохранить изменения</Button><Button view="action" loading={busy} disabled={readonly || template.state!=="clean" || missing.length>0} onClick={()=>void act(async()=>{
        const fresh=dirty ? await save() : await readWorkspace(selected);
        if(!fresh) return;
        if(!dirty && Object.keys(values).some(key=>fresh.values[key]!==values[key])) throw new Error("Документ изменён другим пользователем. Откройте его заново перед формированием.");
        await request<Draft>(`${base}/${selected}/generate`,{method:"POST",body:JSON.stringify({save:true,request_id:crypto.randomUUID(),revision:fresh.revision,template_version_id:template.version_id,values})});
        const ws=await readWorkspace(selected);setWorkspace(ws);setDirty(false);
      },"Новая версия Word сохранена. Скачать её можно после проверки файла.")}>Сформировать Word</Button><Button disabled={readonly || busy} onClick={()=>void act(async()=>{if(dirty && !window.confirm("Заменить несохранённые поля сведениями из дела?")) return;const fresh=await load();const current=fresh.items.find(item=>item.id===selected);if(current){setValues(Object.fromEntries(current.placeholders.map(key=>[key,key==="document.content" ? fresh.content_defaults[current.builtin_key || ""] || "" : fresh.defaults[key] || ""])));setDirty(true);}},"Поля обновлены по сведениям дела. Сохраните изменения.")}>Заполнить из сведений дела</Button></div>
      <h3>Версии документов · {versions.length}</h3>
      <Button disabled={busy} onClick={()=>void act(async()=>setWorkspace(await readWorkspace(selected)),"Версии обновлены.")}>Обновить версии</Button>
      {!versions.length && <p className="muted">Документ ещё не сформирован.</p>}
      {versions.map(version=><div className="document-version" key={version.id}><div><strong>Word · версия {version.number}</strong><p>{when(version.created_at)} · {version.author} · {fileLabel(version.state)}</p></div><div className="document-actions">{version.state==="clean" && <a href={version.download_url}>Скачать Word</a>}<Button disabled={readonly || busy} onClick={()=>{if(dirty && !window.confirm("Заменить несохранённые поля выбранной версией?"))return;setValues(Object.fromEntries(template.placeholders.map(key=>[key,version.values[key] || ""])));setDirty(true);setNotice("Значения версии загружены в редактор. Сохраните их как новую редакцию.");}}>Открыть значения</Button></div></div>)}
      <details className="template-section"><summary>История редактирования · {workspace?.edits.length || 0}</summary>{!workspace?.edits.length && <p className="muted">Сохранённых редакций полей пока нет.</p>}{workspace?.edits.map(edit=><details className="document-edit" key={edit.number}><summary>Редакция {edit.number} · {when(edit.created_at)} · {edit.author}</summary><dl>{Object.entries(edit.values).map(([key,value])=><div key={key}><dt>{data.field_labels[key] || key}</dt><dd>{value || "Не заполнено"}</dd></div>)}</dl><Button disabled={readonly || busy} onClick={()=>{if(dirty && !window.confirm("Заменить несохранённые поля выбранной редакцией?"))return;setValues(Object.fromEntries(template.placeholders.map(key=>[key,edit.values[key] || ""])));setDirty(true);}}>Восстановить в редакторе</Button></details>)}</details>
      <details className="template-section"><summary>Шаблон и его версии · {workspace?.templates.length || 0}</summary>{workspace?.template_text && <details className="document-edit"><summary>Посмотреть текст текущего шаблона</summary><pre className="template-preview">{workspace.template_text}</pre><p className="muted">Текстовый просмотр. Оформление и таблицы доступны в исходном Word.</p></details>}{workspace?.templates.map((version,index)=><div className="document-version" key={version.version_id}><div><strong>Шаблон · версия {index+1}{version.current ? " · текущая" : ""}</strong><p>{version.name} · {when(version.created_at)} · {version.author}</p></div>{version.state==="clean" && <a href={version.download_url}>Скачать шаблон</a>}</div>)}{role==="coordinator" && templateTools(selected)}</details>
    </>}
  </section>;
}
