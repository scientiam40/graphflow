import "@fontsource-variable/inter";
import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { GraphViewer } from "./components/GraphViewer";
import "./styles.css";

const caseMatch = window.location.pathname.match(
  /^\/719\/editor\/([0-9a-f-]{36})\/$/,
);
const apiBaseUrl = caseMatch
  ? "/719/api/cases/" + caseMatch[1] + "/legacy"
  : import.meta.env.VITE_GRAPH_API_URL || "";

if (caseMatch) document.body.classList.add("workspace-mode");
if (new URLSearchParams(location.search).get("embedded") === "1")
  document.body.classList.add("workspace-embedded");

function WorkspaceEditor() {
  const [role, setRole] = useState<string | null>(
    caseMatch ? null : "coordinator",
  );
  const [error, setError] = useState("");
  useEffect(() => {
    if (!caseMatch) return;
    fetch("/719/api/cases/" + caseMatch[1], { credentials: "same-origin" })
      .then(async (r) => {
        if (!r.ok)
          throw Error("Нет доступа к делу. Вернитесь в рабочий кабинет.");
        const data = await r.json();
        setRole(data.role);
      })
      .catch((e) => setError(e.message));
  }, []);
  if (error) return <p role="alert">{error}</p>;
  if (!role) return <p>Проверяем доступ к редактору…</p>;
  return (
    <>
      {role === "viewer" && (
        <div className="readonly-notice">
          Режим просмотра · изменять схему могут исполнитель и координатор.
        </div>
      )}
      <GraphViewer apiBaseUrl={apiBaseUrl} readOnly={role === "viewer"} />
    </>
  );
}

createRoot(document.getElementById("root") as HTMLElement).render(
  <React.StrictMode>
    {caseMatch && (
      <header className="workspace-brand">
        <a href="/719/">
          <img
            src="/graph-assets/brand/mark.svg"
            width="32"
            height="32"
            alt=""
          />{" "}
          <strong>Граффлоу</strong>
          <span>Редактор связей</span>
        </a>
        <a href="/719/">← Вернуться к делам</a>
      </header>
    )}
    {!caseMatch && <nav className="platform-nav" aria-label="Модули Граффлоу">
      <strong>Граффлоу</strong><a href="/" aria-current="page">ССП · Графы</a><a href="/719/">ПП №719 · Документы</a>
    </nav>}
    <WorkspaceEditor />
  </React.StrictMode>,
);
