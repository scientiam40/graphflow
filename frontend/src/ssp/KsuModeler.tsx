import { useEffect, useRef, useState } from "react";
import { api, type Project, type User } from "./model";
export function KsuModeler({
  project,
  user,
  onProject,
  onDirty,
}: {
  project: Project;
  user: User;
  onProject: (p: Project) => void;
  onDirty: (dirty: boolean) => void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const latest = useRef(project);
  latest.current = project;
  const [source, setSource] = useState(""),
    [error, setError] = useState("");
  const queue = useRef(Promise.resolve());
  const generation = useRef(0);
  const pendingWrites = useRef(0);
  const docs = (p: Project) =>
    p.state.ksu_processes.map((r) => ({
      ...JSON.parse(String(r.content)),
      id: r.id,
    }));
  useEffect(() => {
    let active = true;
    Promise.all(
      ["modeler.css", "body.html", "adapter.js", "modeler.js"].map((n) =>
        fetch("/ksu-modeler/" + n).then((r) => {
          if (!r.ok) throw new Error("Не удалось загрузить модуль");
          return r.text();
        }),
      ),
    )
      .then(([css, body, adapter, js]) => {
        if (active)
          setSource(
            `<!doctype html><html lang="ru" data-theme="light"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; form-action 'none'"><style>${css}\n#prLogo,[data-prmore="reg"],#prMagicAi,#prMagicMic{display:none!important}body{margin:0;font:14px/1.45 system-ui,-apple-system,"Segoe UI",sans-serif} .prc{position:fixed;inset:0}.modal{z-index:9999}</style></head><body>${body}<div id="apps" hidden></div><script>${adapter}\n${js}\nparent.postMessage({channel:'graphflow-ksu',type:'ready'},'*');<\/script></body></html>`,
          );
      })
      .catch((e) => setError(e.message));
    return () => {
      active = false;
      onDirty(false);
    };
  }, [project.id]);
  useEffect(() => {
    const listener = (event: MessageEvent) => {
      if (
        event.source !== frame.current?.contentWindow ||
        event.data?.channel !== "graphflow-ksu"
      )
        return;
      const m = event.data;
      if (m.type === "ready")
        frame.current?.contentWindow?.postMessage(
          {
            channel: "graphflow-ksu",
            type: "init",
            user: {
              name: user.name,
              role: user.role === "viewer" ? "customer" : "designer",
            },
            readOnly: user.role === "viewer",
            documents: docs(latest.current),
          },
          "*",
        );
      if (m.type === "error") setError(m.message);
      if (m.type === "dirty") {
        generation.current = m.generation;
        onDirty(true);
      }
      if (m.type === "write") {
        pendingWrites.current++;
        onDirty(true);
        queue.current = queue.current.then(async () => {
          try {
            if (user.role === "viewer")
              throw new Error("Доступ только для просмотра");
            if (
              !["save", "delete"].includes(m.action) ||
              typeof m.id !== "string" ||
              !m.id
            )
              throw new Error("Некорректная команда");
            const p = latest.current;
            const item =
              m.action === "delete"
                ? null
                : {
                    id: m.id,
                    name: String(m.value?.title || "Процесс"),
                    content: JSON.stringify(m.value),
                  };
            const next = await api<Project>(
              `projects/${p.id}/objects/ksu_processes/${encodeURIComponent(m.id)}`,
              { version: p.state.object_meta[m.id]?.version || 0, item },
              "PUT",
            );
            latest.current = next;
            onProject(next);
            frame.current?.contentWindow?.postMessage(
              {
                channel: "graphflow-ksu",
                type: "result",
                requestId: m.requestId,
                documents: docs(next),
              },
              "*",
            );
            setError("");
            pendingWrites.current--;
            if (
              pendingWrites.current === 0 &&
              generation.current === (m.generation || 0)
            )
              onDirty(false);
          } catch (e) {
            pendingWrites.current--;
            const message = (e as Error).message;
            setError(message);
            frame.current?.contentWindow?.postMessage(
              {
                channel: "graphflow-ksu",
                type: "result",
                requestId: m.requestId,
                error: message,
              },
              "*",
            );
          }
        });
      }
    };
    window.addEventListener("message", listener);
    return () => window.removeEventListener("message", listener);
  }, [project.id, user.role]);
  return (
    <section>
      <p className="muted" style={{ marginBottom: 12 }}>
        Отдельный модуль 1С-КСУ. Схемы сохраняются в текущем клиентском проекте.
        Сервисы документации и конструктора форм исходного приложения не
        подключены.
      </p>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      {source ? (
        <iframe
          ref={frame}
          title="Моделирование процессов 1С-КСУ"
          sandbox="allow-scripts allow-downloads"
          srcDoc={source}
          style={{
            width: "100%",
            height: "80vh",
            border: "1px solid #ddd",
            borderRadius: 12,
            background: "white",
          }}
        />
      ) : (
        <p>Загрузка модуля моделирования</p>
      )}
    </section>
  );
}
