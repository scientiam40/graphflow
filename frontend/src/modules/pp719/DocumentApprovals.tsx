import { useEffect, useState } from "react";
import { Button } from "@gravity-ui/uikit";
import { request } from "./api";
import { SigningQueue } from "./SigningQueue";
type Approval = {
  id: string;
  name: string;
  reviewer: string;
  state: string;
  comment: string;
  current: boolean;
  can_decide: boolean;
};
type Context = {
  documents: { id: string; name: string; number: number }[];
  participants: { id: number; username: string }[];
};
const labels: Record<string, string> = {
  pending: "Ожидает согласования",
  approved: "Согласовано",
  returned: "Возвращено на доработку",
  stale: "Требует повторной проверки",
};
export function DocumentApprovals({
  caseId,
  role,
}: {
  caseId: string;
  role: string;
}) {
  const [items, setItems] = useState<Approval[]>([]);
  const [context, setContext] = useState<Context | null>(null);
  const [version, setVersion] = useState("");
  const [reviewer, setReviewer] = useState("");
  const [comment, setComment] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const base = `/719/api/cases/${caseId}/approvals`;
  const load = async () => {
    const [a, c] = await Promise.all([
      request<{ items: Approval[] }>(base),
      request<Context>(`/719/api/cases/${caseId}/process`),
    ]);
    setItems(a.items);
    setContext(c);
  };
  useEffect(() => {
    void load().catch((e) => setError(e.message));
  }, [caseId]);
  const act = async (data: Record<string, unknown>) => {
    setBusy(true);
    setError("");
    try {
      await request(base, { method: "POST", body: JSON.stringify(data) });
      await load();
      setComment("");
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Не удалось выполнить действие.",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <section>
      <h2>Согласование документов</h2>
      <p>
        Решение относится к конкретной версии файла. Новую версию нужно
        согласовать отдельно. Незавершённые назначенные согласования
        препятствуют фиксации комплекта.
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {role === "coordinator" && (
        <form
          className="guided-form"
          onSubmit={(e) => {
            e.preventDefault();
            void act({
              action: "request",
              version_id: version,
              reviewer_id: Number(reviewer),
            });
          }}
        >
          <label>
            Актуальный документ
            <select
              required
              value={version}
              onChange={(e) => setVersion(e.target.value)}
            >
              <option value="">Выберите документ</option>
              {context?.documents.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} · версия {d.number}
                </option>
              ))}
            </select>
          </label>
          <label>
            Проверяющий
            <select
              required
              value={reviewer}
              onChange={(e) => setReviewer(e.target.value)}
            >
              <option value="">Выберите участника дела</option>
              {context?.participants.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.username}
                </option>
              ))}
            </select>
          </label>
          <Button view="action" type="submit" loading={busy}>
            Направить на согласование
          </Button>
        </form>
      )}
      {items.map((a) => (
        <article className="source-document" key={a.id}>
          <h3>{a.name}</h3>
          <p>
            {a.reviewer} ·{" "}
            {a.current ? labels[a.state] || a.state : "Историческая версия"}
          </p>
          <p>{a.comment}</p>
          {a.can_decide && a.current && (
            <div className="guided-form">
              <label>
                Комментарий проверяющего
                <textarea
                  value={comment}
                  maxLength={6000}
                  onChange={(e) => setComment(e.target.value)}
                />
              </label>
              <div className="guided-actions">
                <Button
                  view="action"
                  disabled={busy}
                  onClick={() =>
                    void act({ action: "approved", approval_id: a.id, comment })
                  }
                >
                  Согласовать версию
                </Button>
                <Button
                  disabled={busy || !comment.trim()}
                  onClick={() =>
                    void act({ action: "returned", approval_id: a.id, comment })
                  }
                >
                  Вернуть с замечаниями
                </Button>
              </div>
            </div>
          )}
        </article>
      ))}
      {items.length === 0 && <p>Согласования ещё не назначены.</p>}
      <SigningQueue caseId={caseId} role={role} />
    </section>
  );
}
