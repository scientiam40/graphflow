import {StatePanel} from "../../ui";
import {useEffect, useState} from "react";
import {configure, ThemeProvider} from "@gravity-ui/uikit";
import {request, type Session} from "./api";
import {CompanyWorkspace} from "./CompanyWorkspace";
import {SystemStatus} from "./SystemStatus";
import "@gravity-ui/uikit/styles/styles.css";
import "./styles.css";
configure({lang:"ru"});

export function CompanyHub() {
  const [session, setSession] = useState<Session | null>(null);
  const [error, setError] = useState("");
  const [revision, retry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setError("");
    void request<Session>("/719/api/session", {signal:controller.signal}).then(value => {
      if (!controller.signal.aborted) setSession(value);
    }).catch(e => {if (!controller.signal.aborted) setError(e.message);});
    return () => controller.abort();
  }, [revision]);
  return <section className="pp719-module" aria-label="Общие сведения компании"><ThemeProvider theme="light">
    <SystemStatus compact />
    {error ? <div role="alert"><p>{error}</p><button onClick={() => retry(v=>v+1)}>Повторить</button></div>
      : !session ? <StatePanel kind="loading" title="Открываем общие сведения компании…"/>
      : !session.authenticated ? <p role="alert">Войдите в Граффлоу, чтобы открыть сведения компании.</p>
      : !session.organizations?.length ? <p>В выбранном проекте нет доступной компании.</p>
      : <CompanyWorkspace organizations={session.organizations} />}
  </ThemeProvider></section>;
}
