import {Table} from "../../ui";
import { useEffect, useState } from "react";
import { Button, Select, Text } from "@gravity-ui/uikit";
import { request, type Page } from "./api";
const roles = [
  { value: "coordinator", content: "Координатор" },
  { value: "contributor", content: "Исполнитель" },
  { value: "viewer", content: "Наблюдатель" },
];
type Person = { user_id: number; username: string; role: string };
export function Participants({
  caseId,
  canManage,
}: {
  caseId: string;
  canManage: boolean;
}) {
  const [people, setPeople] = useState<Person[]>([]),
    [available, setAvailable] = useState<Person[]>([]),
    [user, setUser] = useState(""),
    [role, setRole] = useState("viewer"),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const base = "/719/api/cases/" + caseId + "/participants";
  const load = async () => {
    const r = await request<{ items: Person[]; available?: Person[] }>(base);
    setPeople(r.items);
    setAvailable(r.available || []);
  };
  const act = async (id: number, r: string) => {
    setBusy(true);
    setError("");
    try {
      await request(base, {
        method: "POST",
        body: JSON.stringify({ user_id: id, role: r }),
      });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Ошибка изменения доступа.");
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    void load().catch((e) => setError(e.message));
  }, [caseId]);
  return (
    <section className="card">
      <div className="card-toolbar">
        <Text variant="subheader-3">Участники дела</Text>
      </div>
      <p className="admin-note">
        Координатор управляет делом и доступом. Исполнитель загружает документы
        и редактирует схему. Наблюдатель просматривает материалы.
      </p>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      <div className="table-scroll">
        <Table>
          <thead>
            <tr>
              <th>Логин</th>
              <th>Роль в деле</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {people.map((p) => (
              <tr key={p.user_id}>
                <td>{p.username}</td>
                <td>
                  {canManage ? (
                    <Select
                      value={[p.role]}
                      disabled={busy}
                      options={roles}
                      onUpdate={(v) => void act(p.user_id, v[0])}
                    />
                  ) : (
                    roles.find((r) => r.value === p.role)?.content
                  )}
                </td>
                <td>
                  {canManage && (
                    <Button
                      view="flat-danger"
                      disabled={busy}
                      onClick={() => {
                        if (
                          window.confirm(
                            "Закрыть доступ к делу для " + p.username + "?",
                          )
                        )
                          void act(p.user_id, "remove");
                      }}
                    >
                      Закрыть доступ
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
      {canManage && (
        <div className="admin-row">
          <Select
            placeholder="Коллега из организации"
            value={user ? [user] : []}
            options={available
              .filter((a) => !people.some((p) => p.user_id === a.user_id))
              .map((p) => ({ value: String(p.user_id), content: p.username }))}
            onUpdate={(v) => setUser(v[0] || "")}
          />
          <Select
            value={[role]}
            options={roles}
            onUpdate={(v) => setRole(v[0])}
          />
          <Button
            disabled={!user || busy}
            onClick={() => void act(Number(user), role)}
          >
            Добавить в дело
          </Button>
        </div>
      )}
    </section>
  );
}

type Job = {
  id: number;
  kind: string;
  state: string;
  attempts: number;
  last_error: string;
  available_at: string;
};
const states: Record<string, string> = {
  pending: "Ожидает выполнения",
  running: "Выполняется",
  done: "Готово",
  failed: "Нужен повтор",
};
export function Processing({
  caseId,
  canRetry,
}: {
  caseId: string;
  canRetry: boolean;
}) {
  const [jobs, setJobs] = useState<Job[]>([]),
    [page, setPage] = useState(1),
    [count, setCount] = useState(0),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const base = "/719/api/cases/" + caseId + "/processing";
  const load = async () => {
    const r = await request<Page<Job>>(base + "?page=" + page);
    setJobs(r.items);
    setCount(r.count);
  };
  useEffect(() => {
    let alive = true;
    const refresh = async () => {
      try {
        const r = await request<Page<Job>>(base + "?page=" + page);
        if (alive) {
          setJobs(r.items);
          setCount(r.count);
        }
      } catch (e) {
        if (alive)
          setError(e instanceof Error ? e.message : "Ошибка загрузки заданий.");
      }
    };
    void refresh();
    const timer = setInterval(() => void refresh(), 5000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [caseId, page]);
  return (
    <section className="card">
      <div className="card-toolbar">
        <Text variant="subheader-3">Обработка документов и схемы</Text>
      </div>
      <p className="admin-note">
        Задания выполняются в фоне. При временной ошибке система повторяет
        попытку автоматически — до 8 раз. После этого координатор может
        запустить повтор.
      </p>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      <div role="status" className="admin-note">
        {jobs.some((j) => j.state === "failed")
          ? "Некоторые задания требуют внимания координатора."
          : jobs.some((j) => j.state === "pending" || j.state === "running")
            ? "Идёт обработка. Статусы обновляются автоматически."
            : "Все показанные задания завершены."}
      </div>
      <div className="table-scroll">
        <Table>
          <thead>
            <tr>
              <th>Задание</th>
              <th>Состояние</th>
              <th>Попытки</th>
              <th>Действия</th>
            </tr>
          </thead>
          <tbody>
            {jobs.map((j) => (
              <tr key={j.id}>
                <td>
                  {j.kind === "scan"
                    ? "Проверка файла на угрозы"
                    : "Обновление схемы"}
                  <small className="cell-sub">№ {j.id}</small>
                </td>
                <td>
                  {states[j.state] || j.state}
                  {j.last_error && j.state === "pending" && (
                    <small className="cell-sub">
                      Повтор после{" "}
                      {new Date(j.available_at).toLocaleString("ru-RU")}
                    </small>
                  )}
                </td>
                <td>{j.attempts}</td>
                <td>
                  {canRetry && j.state === "failed" && (
                    <Button
                      disabled={busy}
                      onClick={async () => {
                        setBusy(true);
                        setError("");
                        try {
                          await request(base, {
                            method: "POST",
                            body: JSON.stringify({ job_id: j.id }),
                          });
                          await load();
                        } catch (e) {
                          setError(
                            e instanceof Error
                              ? e.message
                              : "Не удалось запустить повтор.",
                          );
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      Повторить
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      </div>
      {!jobs.length && <p className="admin-note">Заданий пока нет.</p>}
      <div className="admin-pagination">
        <Button disabled={page === 1} onClick={() => setPage(page - 1)}>
          Назад
        </Button>
        <span>Страница {page}</span>
        <Button disabled={page * 25 >= count} onClick={() => setPage(page + 1)}>
          Далее
        </Button>
      </div>
    </section>
  );
}
