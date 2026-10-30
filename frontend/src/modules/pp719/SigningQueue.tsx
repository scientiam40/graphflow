import { useEffect, useState } from "react";
import { Button } from "@gravity-ui/uikit";
import { request } from "./api";
type Handoff = {
  id: string;
  package_id: string;
  sha256: string;
  signer: string;
  state: string;
  reference: string;
  can_record: boolean;
};
type Context = {
  packages: { id: string; created_at: string }[];
  participants: { id: number; username: string }[];
};
export function SigningQueue({
  caseId,
  role,
}: {
  caseId: string;
  role: string;
}) {
  const [items, setItems] = useState<Handoff[]>([]);
  const [ctx, setCtx] = useState<Context | null>(null);
  const [pack, setPack] = useState("");
  const [signer, setSigner] = useState("");
  const [reference, setReference] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const base = `/719/api/cases/${caseId}/signing`;
  const load = async () => {
    const [h, c] = await Promise.all([
      request<{ items: Handoff[] }>(base),
      request<Context>(`/719/api/cases/${caseId}/process`),
    ]);
    setItems(h.items);
    setCtx(c);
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
      setReference("");
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Не удалось выполнить действие.",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="source-document">
      <h2>Передача комплекта на подписание</h2>
      <p>
        Назначьте ответственного за подписание конкретного зафиксированного
        комплекта. Это внутренняя очередь задач: электронная подпись и отправка
        в ГИСП выполняются отдельно.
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
              action: "assign",
              package_id: pack,
              signer_id: Number(signer),
            });
          }}
        >
          <label>
            Зафиксированный комплект
            <select
              required
              value={pack}
              onChange={(e) => setPack(e.target.value)}
            >
              <option value="">Выберите комплект</option>
              {ctx?.packages.map((p) => (
                <option key={p.id} value={p.id}>
                  {new Date(p.created_at).toLocaleString("ru-RU")}
                </option>
              ))}
            </select>
          </label>
          <label>
            Ответственный за подписание
            <select
              required
              value={signer}
              onChange={(e) => setSigner(e.target.value)}
            >
              <option value="">Выберите сотрудника</option>
              {ctx?.participants.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.username}
                </option>
              ))}
            </select>
          </label>
          <Button type="submit" view="action" loading={busy}>
            Передать ответственному
          </Button>
        </form>
      )}
      {items.map((h) => (
        <article className="source-document" key={h.id}>
          <strong>
            {h.signer} ·{" "}
            {h.state === "queued"
              ? "Ожидает действий ответственного"
              : "Результат внесён пользователем"}
          </strong>
          <p>
            Контрольная сумма комплекта: <code>{h.sha256}</code>
          </p>
          <a href={`/719/api/cases/${caseId}/packages/${h.package_id}/download`}>
            Скачать переданный комплект
          </a>
          <p>{h.reference}</p>
          {h.can_record && (
            <form
              className="guided-form"
              onSubmit={(e) => {
                e.preventDefault();
                void act({ action: "record", handoff_id: h.id, reference });
              }}
            >
              <label>
                Номер или ссылка на результат внешнего действия
                <input
                  required
                  maxLength={240}
                  value={reference}
                  onChange={(e) => setReference(e.target.value)}
                />
              </label>
              <Button type="submit" disabled={busy}>
                Зафиксировать результат
              </Button>
            </form>
          )}
        </article>
      ))}
      <small>
        Запись результата не является криптографической проверкой подписи и не
        подтверждает приём заявления ГИСП.
      </small>
    </section>
  );
}
