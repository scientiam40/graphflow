import React, { lazy, Suspense, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Workspace } from "./ssp/Workspace";
import "./ssp/workspace.css";
import "./ui/product.css";
import "./ui/usability.css";

const apiBaseUrl =
  import.meta.env.VITE_GRAPH_API_URL ||
  (window.location.pathname === "/graphflow" && window.location.port !== "5173"
    ? "http://127.0.0.1:8090"
    : "");
const caseMatch = window.location.pathname.match(/^\/719\/editor\/([0-9a-f-]{36})\/$/);
const legacy =
  window.location.pathname === "/graphflow" ||
  import.meta.env.VITE_GRAPHFLOW_LEGACY === "true";
const GraphViewer = lazy(() =>
  import("./components/GraphViewer").then((m) => ({ default: m.GraphViewer })),
);
if (legacy || caseMatch) void import("./styles.css");

function CaseEditor() {
  const [role, setRole] = useState<string | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!caseMatch) return;
    fetch("/719/api/cases/" + caseMatch[1], {credentials:"same-origin"})
      .then(async response => {
        if (!response.ok) throw new Error("Нет доступа к делу. Вернитесь в Граффлоу.");
        setRole((await response.json()).role);
      }).catch(error => setError(error.message));
  }, []);
  if(error) return <p role="alert">{error}</p>;
  if(!role || !caseMatch) return <div className="boot">Проверяем доступ к делу…</div>;
  return <Suspense fallback={<div className="boot">Загрузка схемы…</div>}><GraphViewer apiBaseUrl={"/719/api/cases/" + caseMatch[1] + "/legacy"} readOnly={role === "viewer"}/></Suspense>;
}

createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {caseMatch ? (
      <CaseEditor />
    ) : legacy ? (
      <Suspense fallback={<div className="boot">Загрузка GraphFlow…</div>}>
        <GraphViewer apiBaseUrl={apiBaseUrl} />
      </Suspense>
    ) : (
      <Workspace />
    )}
  </React.StrictMode>,
);
