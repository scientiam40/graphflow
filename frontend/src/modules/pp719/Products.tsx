import { useEffect, useState } from "react";
import { Button, Label, Select, TextInput } from "@gravity-ui/uikit";
import { request } from "./api";

type Item = {
  id: string;
  name: string;
  designation: string;
  purpose: string;
  code: string;
  classification_basis: string;
  classification_confirmed: boolean;
  catalog_reference: string;
  site_ids: string[];
};
type Passport = {
  revision: number;
  items: Item[];
  sites: { id: string; name: string; address: string }[];
};
const empty = (): Item => ({
  id: "",
  name: "",
  designation: "",
  purpose: "",
  code: "",
  classification_basis: "",
  classification_confirmed: false,
  catalog_reference: "",
  site_ids: [],
});

export function Products({ caseId, role }: { caseId: string; role: string }) {
  const [data, setData] = useState<Passport | null>(null);
  const [form, setForm] = useState<Item>(empty);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [notice, setNotice] = useState("");
  const [siteName, setSiteName] = useState("");
  const [address, setAddress] = useState("");
  const canEdit = role === "coordinator";
  useEffect(() => {
    if (!dirty) return;
    const unload = (event: BeforeUnloadEvent) => event.preventDefault();
    const leave = (event: Event) => {
      if (!window.confirm("Есть несохранённые изменения паспорта продукции. Перейти без сохранения?")) event.preventDefault();
    };
    window.addEventListener("beforeunload", unload);
    window.addEventListener("preparation-leave", leave);
    return () => {window.removeEventListener("beforeunload", unload); window.removeEventListener("preparation-leave", leave);};
  }, [dirty]);
  const selectItem = (item: Item) => {
    if (dirty && !window.confirm("Перейти к другой позиции без сохранения изменений?")) return;
    setForm(item); setDirty(false); setNotice("");
  };
  const url = "/719/api/cases/" + caseId + "/products";
  useEffect(() => {
    let active = true;
    request<Passport>(url)
      .then((r) => {
        if (active) setData(r);
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, [url]);
  const act = async (action: string, values: Record<string, unknown>) => {
    if (!data) return;
    setBusy(true);
    setError("");
    try {
      const updated = await request<Passport>(url, {
        method: "POST",
        body: JSON.stringify({ action, revision: data.revision, ...values }),
      });
      setData(updated);
      window.dispatchEvent(new Event("preparation-updated"));
      if (action === "site.create" && dirty) {
        setNotice("Площадка сохранена. Изменения позиции ещё не сохранены.");
        setSiteName(""); setAddress(""); return;
      }
      setDirty(false);
      setNotice("Изменения сохранены.");
      if (form.id)
        setForm(updated.items.find((i) => i.id === form.id) || empty());
      else setForm(empty());
      setSiteName("");
      setAddress("");
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Не удалось сохранить паспорт.",
      );
      // Keep unsaved input; refresh only the expected revision after a conflict.
      const current = await request<Passport>(url).catch(() => null);
      if (current) setData(current);
    } finally {
      setBusy(false);
    }
  };
  const field = (key: keyof Item, value: string | string[]) => {
    setDirty(true); setNotice(""); setForm((f) => ({ ...f, [key]: value }));
  };
  return (
    <>
      <section className="card">
        <h2>Продукция и производственные площадки</h2>
        <p>
          Каждая позиция имеет свои модель, код и площадки. Привяжите требования
          к позициям в карточке узла процесса. Подтверждение кода — внутреннее
          решение координатора.
        </p>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {!data && !error && <p>Загружаем паспорт…</p>}
        {notice && <p role="status">{notice}</p>}
        {dirty && <p role="status">Есть несохранённые изменения. Сохраните позицию перед подтверждением классификации.</p>}
        <div className="product-items">
          {data?.items.map((item) => (
            <button
              type="button"
              key={item.id}
              className={
                "workflow-node " + (form.id === item.id ? "is-selected" : "")
              }
              onClick={() => selectItem(item)}
            >
              <span>
                <strong>
                  {item.name}
                  {item.designation ? " / " + item.designation : ""}
                </strong>
                <small>
                  {item.code || "Код не указан"} · {item.site_ids.length}{" "}
                  площадок
                </small>
              </span>
              <Label
                theme={item.classification_confirmed ? "success" : "warning"}
              >
                {item.classification_confirmed
                  ? "Классификация проверена"
                  : "Требует классификации"}
              </Label>
            </button>
          ))}
        </div>
        {canEdit && (
          <Button onClick={() => selectItem(empty())}>Новая позиция</Button>
        )}
      </section>
      {data && (
        <section className="card">
          <h2>{form.id ? "Паспорт позиции" : "Добавить позицию"}</h2>
          <fieldset disabled={!canEdit || busy} className="product-form">
            <label>
              Наименование изделия
              <TextInput value={form.name} onUpdate={(v) => field("name", v)} />
            </label>
            <label>
              Модель / модификация
              <TextInput
                value={form.designation}
                onUpdate={(v) => field("designation", v)}
              />
            </label>
            <label>
              Назначение
              <textarea
                value={form.purpose}
                onChange={(e) => field("purpose", e.target.value)}
              />
            </label>
            <label>
              Код ОКПД2
              <TextInput value={form.code} onUpdate={(v) => field("code", v)} />
            </label>
            <label>
              Основание классификации
              <textarea
                value={form.classification_basis}
                onChange={(e) => field("classification_basis", e.target.value)}
              />
            </label>
            <label>
              Идентификатор / ссылка карточки ГИСП
              <TextInput
                value={form.catalog_reference}
                onUpdate={(v) => field("catalog_reference", v)}
              />
            </label>
            <label>
              Площадки
              <Select
                multiple
                width="max"
                value={form.site_ids}
                options={data.sites.map((s) => ({
                  value: s.id,
                  content: s.name + " — " + s.address,
                }))}
                onUpdate={(v) => field("site_ids", v)}
              />
            </label>
            {canEdit && (
              <div className="workflow-toolbar">
                <Button
                  view="action"
                  loading={busy}
                  disabled={!form.name.trim()}
                  onClick={() =>
                    void act(form.id ? "item.update" : "item.create", {
                      ...form,
                      item_id: form.id,
                    })
                  }
                >
                  Сохранить позицию
                </Button>
                {form.id && (
                  <Button
                    disabled={busy || dirty || !form.code || !form.classification_basis}
                    onClick={() =>
                      void act("classification.confirm", { item_id: form.id })
                    }
                  >
                    Подтвердить сохранённую классификацию
                  </Button>
                )}
              </div>
            )}
          </fieldset>
          {form.id && (
            <>
              <h3>Добавить площадку для этой позиции</h3>
              <fieldset disabled={!canEdit || busy} className="product-form">
                <label>
                  Название площадки
                  <TextInput value={siteName} onUpdate={setSiteName} />
                </label>
                <label>
                  Адрес
                  <textarea
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                  />
                </label>
                {canEdit && (
                  <Button
                    disabled={!siteName.trim() || !address.trim()}
                    onClick={() =>
                      void act("site.create", {
                        item_id: form.id,
                        name: siteName,
                        address,
                      })
                    }
                  >
                    Добавить площадку
                  </Button>
                )}
              </fieldset>
            </>
          )}
        </section>
      )}
    </>
  );
}
