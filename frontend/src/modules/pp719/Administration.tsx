import {Table} from "../../ui";
import { useEffect, useState } from "react";
import { Button, Select, Text, TextInput } from "@gravity-ui/uikit";
import { request, type Organization, type Page, type Audit } from "./api";

type Member = {
  id: number;
  user_id: number;
  username: string;
  can_create: boolean;
  can_manage: boolean;
};
type Invitation = { id: string; expires_at: string };
const orgActions: Record<string, string> = {
  "member.updated": "Права участника изменены",
  "member.removed": "Участник удалён из организации",
  "invitation.created": "Приглашение создано",
  "invitation.revoked": "Приглашение отозвано",
  "invitation.accepted": "Приглашение принято",
  "admin.assigned": "Администратор назначен",
};

export function Administration({
  organizations,
  onSessionChange,
}: {
  organizations: Organization[];
  onSessionChange: () => Promise<void>;
}) {
  const [org, setOrg] = useState(organizations[0]?.id || "");
  const [members, setMembers] = useState<Member[]>([]),
    [invitations, setInvitations] = useState<Invitation[]>([]),
    [events, setEvents] = useState<Audit[]>([]);
  const [page, setPage] = useState(1),
    [count, setCount] = useState(0),
    [historyPage, setHistoryPage] = useState(1),
    [historyCount, setHistoryCount] = useState(0);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [link, setLink] = useState("");
  const base = "/719/api/organizations/" + org;
  const load = async () => {
    const [m, i, h] = await Promise.all([
      request<Page<Member>>(base + "/members?page=" + page),
      request<{ items: Invitation[] }>(base + "/invitations"),
      request<Page<Audit>>(base + "/history?page=" + historyPage),
    ]);
    setMembers(m.items);
    setCount(m.count);
    setInvitations(i.items);
    setEvents(h.items);
    setHistoryCount(h.count);
  };
  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    setError("");
    try {
      await fn();
      await load();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Не удалось выполнить действие.",
      );
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    if (org) void act(async () => {});
  }, [org, page, historyPage]);
  const update = (m: Member, values: Partial<Member>) =>
    act(async () => {
      await request(base + "/members", {
        method: "POST",
        body: JSON.stringify({
          membership_id: m.id,
          can_create: m.can_create,
          can_manage: m.can_manage,
          ...values,
        }),
      });
      await onSessionChange();
    });
  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">УПРАВЛЕНИЕ ОРГАНИЗАЦИЕЙ</div>
          <Text variant="header-2" as="h1">
            Администрирование
          </Text>
          <p className="muted">
            Приглашайте коллег и назначайте права. Участников каждого дела
            добавляет его координатор.
          </p>
        </div>
      </div>
      <label className="admin-org">
        Организация
        <Select
          width="max"
          value={[org]}
          options={organizations.map((o) => ({ value: o.id, content: o.name }))}
          onUpdate={(v) => {
            setOrg(v[0]);
            setPage(1);
            setHistoryPage(1);
            setLink("");
          }}
        />
      </label>
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      <section className="card">
        <div className="card-toolbar">
          <Text variant="subheader-3">Участники · {count}</Text>
          <Button
            view="action"
            loading={busy}
            onClick={() =>
              void act(async () => {
                const r = await request<{ link: string }>(
                  base + "/invitations",
                  { method: "POST", body: "{}" },
                );
                setLink(new URL(r.link, window.location.origin).href);
              })
            }
          >
            Пригласить коллегу
          </Button>
        </div>
        <p className="admin-note">
          Администратор управляет участниками организации. Право создавать дела
          выдаётся отдельно. Эти права не дают доступ к содержимому чужих дел.
        </p>
        {link && (
          <div className="invite-result">
            <strong>Ссылка действует 72 часа и только один раз</strong>
            <TextInput
              value={link}
              readOnly
              controlProps={{ "aria-label": "Ссылка приглашения" }}
            />
            <p>
              Передайте её коллеге лично. Приглашённый получит доступ к
              организации; дела ему назначает координатор. Письмо автоматически
              не отправляется.
            </p>
            <Button
              onClick={() =>
                void navigator.clipboard
                  .writeText(link)
                  .catch(() => setError("Скопируйте ссылку из поля вручную."))
              }
            >
              Скопировать ссылку
            </Button>
          </div>
        )}
        <div className="table-scroll">
          <Table>
            <thead>
              <tr>
                <th>Логин</th>
                <th>Создание дел</th>
                <th>Администратор</th>
                <th>Действия</th>
              </tr>
            </thead>
            <tbody>
              {members.map((m) => (
                <tr key={m.id}>
                  <td>{m.username}</td>
                  <td>
                    <label>
                      <input
                        type="checkbox"
                        checked={m.can_create}
                        disabled={busy}
                        aria-label={"Создаёт дела: " + m.username}
                        onChange={(e) =>
                          void update(m, { can_create: e.target.checked })
                        }
                      />{" "}
                      Разрешено
                    </label>
                  </td>
                  <td>
                    <label>
                      <input
                        type="checkbox"
                        checked={m.can_manage}
                        disabled={busy}
                        aria-label={"Администратор: " + m.username}
                        onChange={(e) =>
                          void update(m, { can_manage: e.target.checked })
                        }
                      />{" "}
                      Назначен
                    </label>
                  </td>
                  <td>
                    <Button
                      view="flat-danger"
                      disabled={busy}
                      onClick={() => {
                        if (
                          window.confirm(
                            "Убрать " +
                              m.username +
                              " из организации и закрыть доступ к её делам?",
                          )
                        )
                          void act(async () => {
                            await request(base + "/members", {
                              method: "POST",
                              body: JSON.stringify({
                                membership_id: m.id,
                                remove: true,
                              }),
                            });
                            await onSessionChange();
                          });
                      }}
                    >
                      Убрать
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </div>
        <div className="admin-pagination">
          <Button
            disabled={page === 1 || busy}
            onClick={() => setPage(page - 1)}
          >
            Назад
          </Button>
          <span>Страница {page}</span>
          <Button
            disabled={page * 50 >= count || busy}
            onClick={() => setPage(page + 1)}
          >
            Далее
          </Button>
        </div>
      </section>
      <section className="card admin-section">
        <div className="card-toolbar">
          <Text variant="subheader-3">Активные приглашения</Text>
        </div>
        {!invitations.length ? (
          <p className="admin-note">Нет активных приглашений.</p>
        ) : (
          invitations.map((i) => (
            <div className="admin-row" key={i.id}>
              <span>
                Действует до {new Date(i.expires_at).toLocaleString("ru-RU")}
              </span>
              <Button
                disabled={busy}
                onClick={() =>
                  void act(() =>
                    request(base + "/invitations", {
                      method: "POST",
                      body: JSON.stringify({ revoke: i.id }),
                    }),
                  )
                }
              >
                Отозвать
              </Button>
            </div>
          ))
        )}
      </section>
      <section className="card admin-section">
        <div className="card-toolbar">
          <Text variant="subheader-3">История администрирования</Text>
        </div>
        {events.length ? (
          events.map((e) => (
            <div className="admin-row" key={e.id}>
              <div>
                <strong>
                  {orgActions[e.action] || "Действие администратора"}
                </strong>
                <p className="muted">
                  {e.actor} · {new Date(e.created_at).toLocaleString("ru-RU")}
                  {typeof e.details.username === "string"
                    ? " · " + e.details.username
                    : ""}
                </p>
              </div>
            </div>
          ))
        ) : (
          <p className="admin-note">Событий пока нет.</p>
        )}
        <div className="admin-pagination">
          <Button
            disabled={historyPage === 1 || busy}
            onClick={() => setHistoryPage(historyPage - 1)}
          >
            Назад
          </Button>
          <span>Страница {historyPage}</span>
          <Button
            disabled={historyPage * 50 >= historyCount || busy}
            onClick={() => setHistoryPage(historyPage + 1)}
          >
            Далее
          </Button>
        </div>
      </section>
    </>
  );
}

export function InvitationAccept({
  token,
  authenticated,
  username,
  onDone,
}: {
  token: string;
  authenticated: boolean;
  username?: string;
  onDone: () => Promise<void>;
}) {
  const [name, setName] = useState(""),
    [password, setPassword] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  return (
    <main className="invitation-page">
      <form
        className="case-form card"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          try {
            await request("/719/api/invitations/accept", {
              method: "POST",
              body: JSON.stringify({ token, username: name, password }),
            });
            window.history.replaceState(null, "", "/");
            await onDone();
          } catch (e) {
            setError(
              e instanceof Error
                ? e.message
                : "Не удалось принять приглашение.",
            );
          } finally {
            setBusy(false);
          }
        }}
      >
        <Text variant="header-2" as="h1">
          Приглашение в Граффлоу 719
        </Text>
        <p className="muted">
          Присоединитесь к организации. Доступ к делам координатор предоставит
          отдельно.
        </p>
        {authenticated ? (
          <p>
            Приглашение будет принято для учётной записи{" "}
            <strong>{username}</strong>.
          </p>
        ) : (
          <>
            <label>
              Новый логин
              <TextInput
                value={name}
                onUpdate={setName}
                autoComplete="username"
                controlProps={{ required: true, maxLength: 150 }}
              />
            </label>
            <label>
              Пароль от 12 символов
              <TextInput
                type="password"
                value={password}
                onUpdate={setPassword}
                autoComplete="new-password"
                controlProps={{
                  required: true,
                  minLength: 12,
                  maxLength: 1000,
                }}
              />
            </label>
            <p className="muted">
              Если у вас уже есть учётная запись, сначала{" "}
              <a href="/" target="_blank" rel="noreferrer">
                войдите в систему
              </a>{" "}
              в другой вкладке, затем обновите эту страницу.
            </p>
          </>
        )}
        {error && (
          <div className="error" role="alert">
            {error}
          </div>
        )}
        <Button view="action" type="submit" loading={busy}>
          Принять приглашение
        </Button>
      </form>
    </main>
  );
}
