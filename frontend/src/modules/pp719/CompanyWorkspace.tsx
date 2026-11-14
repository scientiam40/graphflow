import { useEffect, useRef, useState } from "react";
import { Button } from "@gravity-ui/uikit";
import { request, type Organization } from "./api";

type Profile = {
  id: string;
  name: string;
  revision: number;
  can_manage: boolean;
  inn: string;
  ogrn: string;
  address: string;
  contact: string;
};
type Fact = {
  id: string;
  key: string;
  label: string;
  value: string;
  locator: string;
  state: string;
};
type Source = {
  id: string;
  name: string;
  state: string;
  product_id: string | null;
  product: string;
  extraction_state: string;
  note: string;
  text: string;
  facts: Fact[];
};
type Vault = {
  items: Source[];
  count: number;
  total_count: number;
  confirmed_count: number;
  page: number;
  labels: Record<string, string>;
  products: { id: string; name: string }[];
};
const labels: Record<string, string> = {
  proposed: "Ожидает проверки",
  confirmed: "Подтверждено",
  rejected: "Отклонено",
  superseded: "Заменено",
  clean: "Файл проверен",
  quarantine: "Проверка файла",
  infected: "Файл заблокирован",
  pending: "Извлечение",
  done: "Текст извлечён",
  manual: "Нужна ручная проверка",
};

export function CompanyWorkspace({
  organizations,
  caseId,
  organizationId,
}: {
  organizations: Organization[];
  caseId?: string;
  organizationId?: string;
}) {
  const [org, setOrg] = useState(organizationId || organizations[0]?.id || "");
  const [profile, setProfile] = useState<Profile | null>(null);
  const baseline = useRef("");
  const dirty = !!profile && baseline.current !== JSON.stringify(profile);
  useEffect(() => {
    if (!dirty) return;
    const unload = (event: BeforeUnloadEvent) => event.preventDefault();
    const leave = (event: Event) => {
      if (!window.confirm("В реквизитах компании есть несохранённые изменения. Перейти без сохранения?")) event.preventDefault();
    };
    window.addEventListener("beforeunload", unload);
    window.addEventListener("preparation-leave", leave);
    return () => {window.removeEventListener("beforeunload", unload); window.removeEventListener("preparation-leave", leave);};
  }, [dirty]);
  const [vault, setVault] = useState<Vault | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [product, setProduct] = useState("");
  const [page, setPage] = useState(1);
  const [query, setQuery] = useState("");
  const [field, setField] = useState("organization.inn");
  const [value, setValue] = useState("");
  const [locator, setLocator] = useState("");
  const base = `/719/api/organizations/${org}`;
  const canUpload =
    organizations.find((o) => o.id === org)?.can_create ||
    organizations.find((o) => o.id === org)?.can_manage;
  const load = async () => {
    const [p, v] = await Promise.all([
      request<Profile>(base + "/profile"),
      request<Vault>(
        base + "/documents?page=" + page + "&q=" + encodeURIComponent(query),
      ),
    ]);
    setProfile((current) => {
      if (current?.id === p.id) return current;
      baseline.current = JSON.stringify(p); return p;
    });
    setVault(v);
  };
  useEffect(() => {
    setVault(null);
    setError("");
    if (org) void load().catch((e) => setError(e.message));
  }, [org, page, query]);
  const pending = vault?.items.some(
    (s) =>
      s.state === "quarantine" ||
      (s.state === "clean" && s.extraction_state === "pending"),
  );
  useEffect(() => {
    if (!pending) return;
    const t = setInterval(
      () => void load().catch((e) => setError(e.message)),
      4000,
    );
    return () => clearInterval(t);
  }, [org, pending, page, query]);
  const act = async (fn: () => Promise<unknown>, message: string) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await fn();
      await load();
      setNotice(message);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Не удалось выполнить действие.",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="company-workspace">
      <h2>
        {caseId ? "Источники для этого дела" : "Компания и общие сведения"}
      </h2>
      <p>
        Храните исходные материалы один раз. Подтверждённые сведения
        используются при подготовке документов по продукции.
      </p>
      {!caseId && organizations.length > 1 && (
        <label className="guided-form">
          Компания
          <select
            value={org}
            onChange={(e) => {
              if (!window.dispatchEvent(new Event("preparation-leave", {cancelable:true}))) return;
              setOrg(e.target.value);
              setProduct("");
            }}
          >
            {organizations.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </select>
        </label>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {notice && (
        <p className="notice" role="status">
          {notice}
        </p>
      )}
      {profile && !caseId && (
        <details open>
          <summary>Профиль компании</summary>
          <form
            className="guided-form company-profile"
            onSubmit={(e) => {
              e.preventDefault();
              void act(async () => {
                const saved = await request<Profile>(base + "/profile", {
                    method: "POST",
                    body: JSON.stringify(profile),
                  });
                baseline.current = JSON.stringify(saved); setProfile(saved);
              }, "Профиль сохранён.");
            }}
          >
            <label>
              ИНН
              <input
                maxLength={12}
                disabled={!profile.can_manage || busy}
                value={profile.inn}
                onChange={(e) =>
                  setProfile({ ...profile, inn: e.target.value })
                }
              />
            </label>
            <label>
              ОГРН / ОГРНИП
              <input
                maxLength={15}
                disabled={!profile.can_manage || busy}
                value={profile.ogrn}
                onChange={(e) =>
                  setProfile({ ...profile, ogrn: e.target.value })
                }
              />
            </label>
            <label>
              Адрес компании
              <textarea
                maxLength={3000}
                disabled={!profile.can_manage || busy}
                value={profile.address}
                onChange={(e) =>
                  setProfile({ ...profile, address: e.target.value })
                }
              />
            </label>
            <label>
              Контакт для подготовки заявки
              <input
                maxLength={240}
                disabled={!profile.can_manage || busy}
                value={profile.contact}
                onChange={(e) =>
                  setProfile({ ...profile, contact: e.target.value })
                }
              />
            </label>
            {profile.can_manage ? (
              <Button view="action" type="submit" loading={busy} disabled={!dirty}>
                Сохранить профиль
              </Button>
            ) : (
              <p>
                Реквизиты изменяет администратор компании. Вы можете работать с
                доступными вам делами.
              </p>
            )}
          </form>
          {dirty && <p role="status">Реквизиты изменены. Сохраните профиль, чтобы новые сведения использовались в документах.</p>}
          <Button disabled={busy} onClick={() => {
            if (dirty && !window.confirm("Отменить несохранённые изменения и загрузить сохранённый профиль?")) return;
            void act(async () => {
              const saved = await request<Profile>(base + "/profile");
              baseline.current = JSON.stringify(saved); setProfile(saved);
            }, "Профиль обновлён по сохранённым данным.");
          }}>Загрузить сохранённый профиль</Button>
        </details>
      )}
      {vault && !caseId && (
        <section className="company-map" aria-label="Карта сведений компании">
          <h2>Как связаны сведения</h2>
          <div className="company-map-row">
            <strong>{profile?.name}</strong>
            <span aria-hidden>→</span>
            <div>
              <strong>
                {vault.products.length} позиций продукции в доступных делах
              </strong>
              <p>
                {vault.products.map((p) => p.name).join("; ") ||
                  "Добавьте первую продукцию"}
              </p>
            </div>
          </div>
          <div className="company-map-row">
            <strong>{vault.total_count} общих источников</strong>
            <span aria-hidden>→</span>
            <div>
              <strong>{vault.confirmed_count} подтверждённых значений</strong>
              <p>
                Источник → извлечённое значение → проверка → автозаполнение
                проекта
              </p>
            </div>
          </div>
        </section>
      )}
      <h2>Общие документы компании</h2>
      <p>
        Эти файлы и подтверждённые значения доступны сотрудникам вашей компании.
        Закрытые материалы отдельных дел сюда автоматически не переносятся.
      </p>
      {canUpload && (
        <div className="guided-form">
          <label>
            К чему относятся загружаемые файлы?
            <select
              value={product}
              onChange={(e) => setProduct(e.target.value)}
            >
              <option value="">Общие реквизиты компании</option>
              {vault?.products.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Загрузить источники (PDF, DOCX, XLSX; до 10 МБ каждый)
            <input
              aria-label="Документы компании"
              type="file"
              multiple
              accept=".pdf,.docx,.xlsx"
              disabled={busy}
              onChange={(e) => {
                const files = Array.from(e.target.files || []);
                e.target.value = "";
                if (files.length > 20) {
                  setError("Загружайте не более 20 файлов за один раз.");
                  return;
                }
                void act(async () => {
                  for (const file of files) {
                    const form = new FormData();
                    form.append("file", file);
                    if (product) form.append("product_id", product);
                    await request(base + "/documents", {
                      method: "POST",
                      body: form,
                    });
                  }
                }, "Файлы загружены. После проверки система извлечёт текст и предложит значения.");
              }}
            />
          </label>
          <small>
            DOCX и текстовые PDF обрабатываются автоматически. Сканы требуют
            OCR, XLSX — ручного ввода проверяемых значений. Данные не
            отправляются внешним моделям.
          </small>
        </div>
      )}
      <label className="guided-form">
        Найти источник по названию
        <input
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setPage(1);
          }}
        />
      </label>
      {vault?.items.map((source) => (
        <article className="source-document" key={source.id}>
          <h3>{source.name}</h3>
          <p>
            {source.product} · {labels[source.state] || source.state} ·{" "}
            {labels[source.extraction_state] || source.extraction_state}
          </p>
          <p>{source.note}</p>
          <div className="guided-actions">
            {source.state === "clean" && (
              <a href={`${base}/documents/${source.id}/download`}>
                Скачать источник
              </a>
            )}
            {caseId && source.state === "clean" && (
              <Button
                disabled={busy}
                onClick={() =>
                  void act(
                    () =>
                      request(
                        `/719/api/cases/${caseId}/company-documents/${source.id}/reuse`,
                        { method: "POST" },
                      ),
                    "Копия источника добавлена в дело и направлена на проверку файла.",
                  )
                }
              >
                Добавить документ в это дело
              </Button>
            )}
          </div>
          {source.text && (
            <details>
              <summary>Извлечённый текст — сверить с оригиналом</summary>
              <pre className="extracted-text">{source.text}</pre>
            </details>
          )}
          {source.facts.map((f) => (
            <div className="fact-row" key={f.id}>
              <div>
                <strong>
                  {f.label}: {f.value}
                </strong>
                <small>
                  {f.locator} · {labels[f.state] || f.state}
                </small>
              </div>
              {f.state === "proposed" && canUpload && (
                <div className="guided-actions">
                  <Button
                    disabled={busy}
                    onClick={() =>
                      void act(
                        () =>
                          request(`${base}/documents/${source.id}/facts`, {
                            method: "POST",
                            body: JSON.stringify({
                              action: "confirm",
                              fact_id: f.id,
                            }),
                          }),
                        "Значение подтверждено. Предыдущее подтверждение этого поля заменено; зависимые материалы требуют повторной проверки.",
                      )
                    }
                  >
                    Подтвердить и использовать
                  </Button>
                  <Button
                    disabled={busy}
                    onClick={() =>
                      void act(
                        () =>
                          request(`${base}/documents/${source.id}/facts`, {
                            method: "POST",
                            body: JSON.stringify({
                              action: "reject",
                              fact_id: f.id,
                            }),
                          }),
                        "Значение отклонено.",
                      )
                    }
                  >
                    Отклонить
                  </Button>
                </div>
              )}
            </div>
          ))}
          {source.state === "clean" && canUpload && (
            <details>
              <summary>Добавить значение из источника вручную</summary>
              <form
                className="guided-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  void act(async () => {
                    await request(`${base}/documents/${source.id}/facts`, {
                      method: "POST",
                      body: JSON.stringify({
                        action: "add",
                        key: field,
                        value,
                        locator,
                      }),
                    });
                    setValue("");
                    setLocator("");
                  }, "Значение добавлено на проверку.");
                }}
              >
                <label>
                  Поле
                  <select
                    value={field}
                    onChange={(e) => setField(e.target.value)}
                  >
                    {Object.entries(vault.labels)
                      .filter(
                        ([key]) =>
                          !key.startsWith("product.") || source.product_id,
                      )
                      .map(([key, title]) => (
                        <option value={key} key={key}>
                          {title}
                        </option>
                      ))}
                  </select>
                </label>
                <label>
                  Значение
                  <textarea
                    required
                    maxLength={6000}
                    value={value}
                    onChange={(e) => setValue(e.target.value)}
                  />
                </label>
                <label>
                  Где находится в источнике
                  <input
                    required
                    maxLength={240}
                    value={locator}
                    onChange={(e) => setLocator(e.target.value)}
                    placeholder="Страница, пункт или строка"
                  />
                </label>
                <Button type="submit" disabled={busy}>
                  Добавить на проверку
                </Button>
              </form>
            </details>
          )}
        </article>
      ))}
      {vault?.count === 0 && (
        <p className="empty">
          Загрузите первый документ. Система покажет источник, извлечённый текст
          и значения для проверки.
        </p>
      )}
      {vault && (
        <div className="guided-actions">
          <Button
            disabled={page === 1 || busy}
            onClick={() => setPage(page - 1)}
          >
            Предыдущие источники
          </Button>
          <span>
            Страница {page} · найдено {vault.count}
          </span>
          <Button
            disabled={page * 25 >= vault.count || busy}
            onClick={() => setPage(page + 1)}
          >
            Следующие источники
          </Button>
        </div>
      )}
    </section>
  );
}
