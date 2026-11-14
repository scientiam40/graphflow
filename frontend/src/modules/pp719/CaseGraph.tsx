import {useEffect, useState} from "react";
import {Button, Label, Modal} from "@gravity-ui/uikit";
import {request} from "./api";

type Graph = {nodes: {id: string; label: string}[]; edges: {id: string; target: string; label: string}[]};
type Sync = {state: string; editor_url: string | null; published_at: string | null};
const status: Record<string,string> = {
  pending: "Схема обновляется", running: "Схема обновляется", done: "Схема готова",
  failed: "Не удалось обновить", not_scheduled: "Схема ещё не создана"
};

export function CaseGraph({caseId,canSync}: {caseId: string; canSync: boolean}) {
  const [graph,setGraph] = useState<Graph | null>(null);
  const [sync,setSync] = useState<Sync | null>(null);
  const [error,setError] = useState("");
  const [confirm,setConfirm] = useState(false);
  const [busy,setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    const load = async () => {
      try {
        const [g,s] = await Promise.all([
          request<Graph>("/719/api/cases/" + caseId + "/graph"),
          request<Sync>("/719/api/cases/" + caseId + "/sync")
        ]);
        if (active) {setGraph(g); setSync(s); setError("");}
      } catch (e) {if (active) setError(e instanceof Error ? e.message : "Не удалось загрузить связи. Повторим попытку автоматически.");}
    };
    void load();
    const timer = setInterval(load,5000);
    return () => {active = false; clearInterval(timer);};
  },[caseId]);
  const update = async () => {
    setBusy(true); setError("");
    try {setSync(await request<Sync>("/719/api/cases/" + caseId + "/sync",{method:"POST"})); setConfirm(false);}
    catch (e) {setError(e instanceof Error ? e.message : "Не удалось обновить схему. Попробуйте ещё раз.");}
    finally {setBusy(false);}
  };
  return <section className="card graph-card">
    <div className="graph-heading"><div><h2>Как связаны документы и продукция</h2>
      <p className="muted">Краткая схема дела. Откройте редактор, чтобы менять расположение элементов и добавлять пометки.</p></div>
      <Label theme={sync?.state === "failed" ? "danger" : sync?.state === "done" ? "success" : "normal"}>{status[sync?.state || ""] || "Загружаем схему…"}</Label>
    </div>
    {error && <div role="alert" className="error">{error}</div>}
    {!graph ? <p>Загружаем связи…</p> : <div className="graph-scroll">
      <svg role="img" aria-label="Связи дела, продукции и документов" width="880" height={Math.max(240,graph.edges.length*85+40)}>
        {graph.edges.map((edge,i) => {
          const y=25+i*85;
          return <g key={edge.id}><path d={"M 245 100 L 300 100 L 300 "+(y+25)+" L 370 "+(y+25)} fill="none" stroke="#c8cbd0" strokeWidth="2"/>
            <rect x="370" y={y} width="485" height="65" rx="14" fill="#f5f6f7"/>
            <text x="387" y={y+25} fontSize="14">{graph.nodes.find(n=>n.id===edge.target)?.label.slice(0,52)}</text>
            <text x="387" y={y+48} fontSize="12" fill="#666">{edge.label}</text></g>;
        })}
        <rect x="5" y="65" width="240" height="70" rx="14" fill="#ffda33"/>
        <text x="20" y="95" fontSize="14" fontWeight="600">Дело</text>
        <text x="20" y="118" fontSize="12">{graph.nodes[0]?.label.slice(0,30)}</text>
      </svg>
    </div>}
    <div className="graph-actions">
      {sync?.editor_url && <Button view="action" size="l" href={sync.editor_url}>Открыть редактор связей</Button>}
      {canSync && <Button size="l" disabled={busy || !sync || ["pending","running"].includes(sync.state)} loading={busy} onClick={()=>sync?.editor_url ? setConfirm(true) : void update()}>{sync?.editor_url ? "Обновить схему" : "Создать схему"}</Button>}
      {sync?.published_at && <span className="muted">Обновлена {new Date(sync.published_at).toLocaleString("ru-RU",{day:"numeric",month:"long",hour:"2-digit",minute:"2-digit"})}</span>}
    </div>
    <p className="context-note">Связи показывают состав дела. Они пока не подтверждают соответствие требованиям ПП №719.</p>
    <Modal container={window.document.querySelector<HTMLElement>(".pp719-module") || undefined} open={confirm} onClose={()=>!busy && setConfirm(false)} aria-labelledby="refresh-title">
      <div className="guide-modal"><h2 id="refresh-title">Обновить схему по документам дела?</h2>
        <p>Будет создана новая схема с актуальным составом документов. Сохранённые пометки, расположение элементов, группы и представления переносятся в новую схему.</p>
        <div className="modal-actions"><Button disabled={busy} onClick={()=>setConfirm(false)}>Отмена</Button><Button view="action" loading={busy} onClick={()=>void update()}>Обновить схему</Button></div>
      </div>
    </Modal>
  </section>;
}
