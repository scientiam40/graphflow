import { useConfirm } from "./Confirm";
import { useEffect, useState, type FormEvent } from "react";
import { api, type Project, type User } from "./model";

export const projectRoles: Record<string, string> = {
  admin: "Руководитель проекта",
  analyst: "Консультант",
  expert: "Эксперт",
  viewer: "Наблюдатель",
};
export const projectStages: Record<string, string> = {
  strategy: "Стратегия и SWOT анализ",
  cascade: "Декомпозиция и каскадирование KPI",
  integration: "Сбор данных и интеграция",
  monitoring: "Мониторинг, анализ и корректировка",
};
export type ProjectAccessInfo = {
  project_id: string;
  client_id: string;
  company_id: string;
  name: string;
  stage: string;
  version: number;
  role: string;
};
type AuditEvent = {
  id: number;
  at: string;
  actor: string;
  action: string;
  subject_id: string;
  subject_name: string;
  actor_id: string;
  before_value: string;
  after_value: string;
};

export function NewProjectForm({
  onCreated,
}: {
  onCreated: (p: Project) => void;
}) {
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [organizations, setOrganizations] = useState<{id:string; name:string; engagement_name?:string; role:string}[]>([]);
  const [organization, setOrganization] = useState("");
  useEffect(() => {api<typeof organizations>("projects").then(setOrganizations).catch(e=>setError(e.message));}, []);
  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setBusy(true);
    setError("");
    try {
      const p = await api<Project>(
        "projects",
        Object.fromEntries(new FormData(form)),
      );
      form.reset();
      onCreated(p);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel access-panel">
      <h2>Новый клиентский проект</h2>
      <p className="muted">
        Создатель получает роль руководителя проекта. Остальных участников нужно
        добавить отдельно.
      </p>
      <form onSubmit={submit}>
        <div className="fields">
          <label>Организация проекта<select name="organization_project" value={organization} onChange={e=>setOrganization(e.target.value)}><option value="">Новая отдельная организация</option>{organizations.filter(p=>p.role==="admin").map(p=><option key={p.id} value={p.id}>{p.name} · {p.engagement_name}</option>)}</select></label>
          <label>
            Компания
            <input name="name" required={!organization} maxLength={180} disabled={!!organization} />
          </label>
          <label>
            Название проекта
            <input
              name="engagement_name"
              required
              maxLength={180}
              defaultValue="Внедрение ССП"
            />
          </label>
        </div>
        <button className="primary" disabled={busy}>
          Создать проект
        </button>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
      </form>
    </section>
  );
}

export function Accounts() {
  const [users, setUsers] = useState<User[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api<User[]>("users")
      .then(setUsers)
      .catch((e) => setError(e.message));
  }, []);
  async function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setBusy(true);
    setError("");
    try {
      await api("users", Object.fromEntries(new FormData(form)));
      setUsers(await api<User[]>("users"));
      form.reset();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="panel access-panel">
      <h2>Учётные записи</h2>
      <p className="muted">
        Учётная запись позволяет войти в приложение. Доступ к клиентским данным
        назначает руководитель каждого проекта.
      </p>
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Имя</th>
              <th>Электронная почта</th>
              <th>Права в приложении</th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id}>
                <td>{u.name}</td>
                <td>{u.email}</td>
                <td>
                  {u.role === "admin"
                    ? "Управление пользователями"
                    : "Участник"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <details>
        <summary>Создать учётную запись</summary>
        <form onSubmit={create}>
          <div className="fields">
            <label>
              Имя
              <input name="name" required />
            </label>
            <label>
              Электронная почта
              <input name="email" type="email" required />
            </label>
            <label>
              Временный пароль
              <input
                name="password"
                type="password"
                required
                minLength={10}
                autoComplete="new-password"
              />
            </label>
            <label>
              Права в приложении
              <select name="role" defaultValue="viewer">
                <option value="viewer">Участник</option>
                <option value="admin">Управление пользователями</option>
              </select>
            </label>
          </div>
          <p className="muted">
            Передайте данные для входа лично. Письмо с приглашением не
            отправляется.
          </p>
          <button className="primary" disabled={busy}>
            Создать учётную запись
          </button>
        </form>
      </details>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

export function ProjectAccess({
  project,
  onRefresh,
  section,
}: {
  section?: string;
  project: Project;
  onRefresh: () => Promise<void>;
}) {
  const ask = useConfirm();
  const [localTab, setTab] = useState("card");
  const tab = section || localTab;
  const [info, setInfo] = useState<ProjectAccessInfo | null>(null);
  const [members, setMembers] = useState<User[]>([]);
  const [history, setHistory] = useState<AuditEvent[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const base = `projects/${project.id}`;
  async function load() {
    const [i, m, h] = await Promise.all([
      api<ProjectAccessInfo>(base + "/access"),
      api<User[]>(base + "/members"),
      api<AuditEvent[]>(base + "/access-history"),
    ]);
    setInfo(i);
    setMembers(m);
    setHistory(h);
  }
  useEffect(() => {
    load().catch((e) => setError(e.message));
  }, [project.id]);
  async function change(
    email: string,
    role: string | null,
    expected_role: string | null,
  ) {
    setBusy(true);
    setError("");
    try {
      await api(base + "/members", { email, role, expected_role }, "PUT");
      await onRefresh();
      await load();
    } catch (e) {
      setError((e as Error).message);
      await load().catch(() => undefined);
    } finally {
      setBusy(false);
    }
  }
  async function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError("");
    const data = Object.fromEntries(new FormData(e.currentTarget));
    try {
      await api(base + "/access", { ...data, version: info?.version }, "PUT");
      await load();
      await onRefresh();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="access-sections">
      <div className="tabbar access-subtabs" hidden={!!section}>
        {Object.entries({
          card: "Карточка проекта",
          members: "Участники",
          history: "История доступа",
        }).map(([key, label]) => (
          <button
            key={key}
            className={tab === key ? "active" : ""}
            onClick={() => setTab(key)}
          >
            {label}
          </button>
        ))}
      </div>
      <section className="panel access-panel" hidden={tab !== "card"}>
        <h2>Клиентский проект</h2>
        <p className="muted">
          Этап показывает, где находится команда. Он не означает, что результаты
          этапа согласованы.
        </p>
        {info && (
          <form key={info.version} onSubmit={save}>
            <div className="fields">
              <label>
                Название проекта
                <input
                  name="name"
                  required
                  maxLength={180}
                  defaultValue={info.name}
                />
              </label>
              <label>
                Этап работы
                <select name="stage" defaultValue={info.stage}>
                  {Object.entries(projectStages).map(([key, label]) => (
                    <option value={key} key={key}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <button className="primary" disabled={busy}>
              Сохранить проект
            </button>
          </form>
        )}
      </section>
      <section className="panel access-panel" hidden={tab !== "members"}>
        <h2>Участники проекта</h2>
        <p className="muted">
          Наблюдатель просматривает данные. Консультант редактирует модель.
          Эксперт также проверяет требования. Руководитель согласует изменения и
          назначает доступ.
        </p>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Участник</th>
                <th>Роль в проекте</th>
                <th>Доступ</th>
              </tr>
            </thead>
            <tbody>
              {members.map((m) => (
                <tr key={m.id}>
                  <td>
                    <strong>{m.name}</strong>
                    <br />
                    {m.email}
                  </td>
                  <td>
                    <select
                      aria-label={`Роль: ${m.name}`}
                      value={m.role}
                      disabled={busy}
                      onChange={(e) => change(m.email, e.target.value, m.role)}
                    >
                      {Object.entries(projectRoles).map(([r, label]) => (
                        <option key={r} value={r}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td>
                    <button
                      className="secondary small"
                      disabled={busy}
                      onClick={async () => {
                        if (
                          await ask(
                            `Закрыть доступ к этому проекту для ${m.name}?`,
                          )
                        )
                          void change(m.email, null, m.role);
                      }}
                    >
                      Отозвать
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const values = new FormData(e.currentTarget);
            void change(
              String(values.get("email")),
              String(values.get("role")),
              null,
            );
          }}
        >
          <div className="fields">
            <label>
              Электронная почта участника
              <input name="email" type="email" required />
            </label>
            <label>
              Роль в проекте
              <select name="role" defaultValue="analyst">
                {Object.entries(projectRoles).map(([r, label]) => (
                  <option key={r} value={r}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <button className="primary" disabled={busy}>
            Добавить участника
          </button>
        </form>
      </section>
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}
      <section className="panel access-panel" hidden={tab !== "history"}>
        <h2>История доступа</h2>
        <div className="table-scroll">
          <table>
            <thead>
              <tr>
                <th>Дата</th>
                <th>Автор</th>
                <th>Действие</th>
                <th>Участник</th>
                <th>Изменение</th>
              </tr>
            </thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.id}>
                  <td>{new Date(h.at).toLocaleString("ru-RU")}</td>
                  <td>{h.actor || h.actor_id}</td>
                  <td>
                    {(
                      {
                        migration_custodian: "Перенос проекта",
                        project_created: "Создание проекта",
                        membership_changed: "Доступ изменён",
                        project_updated: "Карточка проекта",
                      } as Record<string, string>
                    )[h.action] || h.action}
                  </td>
                  <td>{h.subject_name || "Карточка проекта"}</td>
                  <td>
                    {h.action === "membership_changed"
                      ? `${projectRoles[JSON.parse(h.before_value)] || "Нет доступа"} → ${projectRoles[JSON.parse(h.after_value)] || "Нет доступа"}`
                      : "Сохранено"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
