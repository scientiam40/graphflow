import { useEffect, useState } from "react";
import { Button } from "@gravity-ui/uikit";
import { request, type Case, type Organization } from "./api";

export function Registration({
  onDone,
  onBack,
}: {
  onDone: () => Promise<void>;
  onBack: () => void;
}) {
  const [company, setCompany] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="guided-form"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError("");
        try {
          await request("/719/api/register", {
            method: "POST",
            body: JSON.stringify({ company, username, password }),
          });
          await onDone();
        } catch (e) {
          setError(
            e instanceof Error ? e.message : "Не удалось зарегистрироваться.",
          );
        } finally {
          setBusy(false);
        }
      }}
    >
      <h2>Зарегистрировать компанию</h2>
      <p>
        Создайте рабочее пространство компании. Затем добавьте продукцию и
        получите предложение маршрута по ПП №719.
      </p>
      <label>
        Название компании
        <input
          required
          maxLength={240}
          value={company}
          onChange={(e) => setCompany(e.target.value)}
        />
      </label>
      <label>
        Ваш логин
        <input
          required
          maxLength={150}
          autoComplete="username"
          value={username}
          onChange={(e) => setUsername(e.target.value)}
        />
      </label>
      <label>
        Пароль
        <input
          required
          minLength={12}
          type="password"
          autoComplete="new-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
      </label>
      <small>
        Не менее 12 символов. Регистрация создаёт новое пространство; доступ к
        существующей компании предоставляется по приглашению.
      </small>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <Button view="action" size="l" type="submit" loading={busy}>
        Создать компанию
      </Button>
      <Button view="flat" onClick={onBack} disabled={busy}>
        Уже есть учётная запись
      </Button>
    </form>
  );
}

export function ProductStart({organizations,onCreated,onCancel}:{organizations:Organization[];onCreated:(c:Case)=>Promise<void>;onCancel:()=>void}) {
 const [product,setProduct]=useState('');const [productType,setProductType]=useState('');const [busy,setBusy]=useState(false);const [error,setError]=useState('');
 const allowed=organizations.filter(o=>o.can_create);const [org,setOrg]=useState(allowed[0]?.id||'');
 return <section className="guided-intro"><h1>Какая продукция?</h1><form className="guided-form" onSubmit={async e=>{e.preventDefault();setBusy(true);setError('');try{const c=await request<Case>('/719/api/start',{method:'POST',body:JSON.stringify({organization_id:org,product,product_type:productType,simple:true})});await onCreated(c);}catch(e){setError(e instanceof Error?e.message:'Не удалось создать процесс.');}finally{setBusy(false);}}}>
 {allowed.length>1&&<label>Компания<select value={org} onChange={e=>setOrg(e.target.value)}>{allowed.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select></label>}
 <label>Наименование продукции<input required maxLength={240} value={product} onChange={e=>setProduct(e.target.value)} placeholder="Укажите наименование изделия"/></label>
 <label>Тип продукции<select required value={productType} onChange={e=>setProductType(e.target.value)}><option value="">Выберите тип</option><option value="equipment">Оборудование и готовые изделия</option><option value="component">Компоненты и комплектующие</option><option value="material">Материалы и полуфабрикаты</option><option value="other">Другая продукция</option></select></label>
 <p>Появятся граф процесса и список работ. Тип продукции помогает организовать подготовку; конкретные требования уточняются по характеристикам и классификации.</p>
 {error&&<p className="error" role="alert">{error}</p>}<div className="guided-actions"><Button view="action" type="submit" loading={busy} disabled={!org}>Показать процесс</Button><Button view="flat" onClick={onCancel}>Назад</Button></div></form></section>;
}

export type RouteStage = {
  key: string;
  title: string;
  description: string;
  inputs: string[];
  forms: string[];
  fields: string[];
  depends_on: string[];
  phase: string;
  days: number;
};
type Proposal = {
  id: string;
  state: string;
  revision: number;
  review_note: string;
  catalog_version: string;
  answers: Record<string, string>;
  definition: {
    stages: RouteStage[];
    warnings: string[];
    sources: { title: string; url: string }[];
    requirement_pack?: {title:string;version:string;source_url:string;source_revision:string;requirements:{id:string;title:string;basis:string;documents:string[]}[]}|null;
  };
};

export function GuidedRoute({
  caseId,
  role,
  onActivated,
}: {
  caseId: string;
  role: string;
  onActivated: () => void;
}) {
  const [proposal, setProposal] = useState<Proposal | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [answers, setAnswers] = useState<Record<string, string>>({
    purpose: "",
    code: "",
    models: "",
    production: "unknown",
    confirmation: "unknown",
    catalog: "unknown",
  });
  const [note, setNote] = useState("");
  const [date, setDate] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [edited, setEdited] = useState(false);
  const base = `/719/api/cases/${caseId}/route`;
  const receive = (p: Proposal | null) => {
    setProposal(p);
    setNote(p?.review_note || "");
    if (p) {
      setAnswers(p.answers);
      setTitles(
        Object.fromEntries(p.definition.stages.map((s) => [s.key, s.title])),
      );
    }
    setEdited(false);
    setAgreed(false);
  };
  useEffect(() => {
    void request<{ proposal: Proposal | null }>(base)
      .then((r) => receive(r.proposal))
      .catch((e) => setError(e.message))
      .finally(() => setLoaded(true));
  }, [caseId]);
  async function command(payload: Record<string, unknown>) {
    setBusy(true);
    setError("");
    try {
      const r = await request<{ proposal: Proposal | null }>(base, {
        method: "POST",
        body: JSON.stringify(payload),
      });
      receive(r.proposal);
      if (payload.action === "confirm") onActivated();
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "Не удалось выполнить действие.",
      );
    } finally {
      setBusy(false);
    }
  }
  if (!loaded) return <p>Загружаем маршрут…</p>;
  return (
    <section className="guided-route">
      <h2>
        {proposal?.state === "activated"
          ? "Маршрут принят специалистом"
          : "Подберём план подготовки"}
      </h2>
      <p>
        Сначала уточните исходные сведения. Предложение можно проверить и
        скорректировать до создания графа.
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {!proposal || proposal.state === "superseded" ? (
        <form
          className="guided-form"
          onSubmit={(e) => {
            e.preventDefault();
            void command({ action: "propose", ...answers });
          }}
        >
          <label>
            1. Для чего предназначена продукция?
            <textarea
              required
              maxLength={3000}
              value={answers.purpose}
              onChange={(e) =>
                setAnswers({ ...answers, purpose: e.target.value })
              }
            />
          </label>
          <label>
            2. Какие модели или исполнения готовим?
            <input
              maxLength={240}
              value={answers.models}
              onChange={(e) =>
                setAnswers({ ...answers, models: e.target.value })
              }
              placeholder="Можно уточнить позже"
            />
          </label>
          <label>
            3. Известен код ОКПД2?
            <input
              maxLength={40}
              value={answers.code}
              onChange={(e) => setAnswers({ ...answers, code: e.target.value })}
              placeholder="Если неизвестен, оставьте пустым"
            />
          </label>
          <label>
            4. Как организовано производство?
            <select
              value={answers.production}
              onChange={(e) =>
                setAnswers({ ...answers, production: e.target.value })
              }
            >
              <option value="unknown">Нужно уточнить</option>
              <option value="own">Собственные производственные операции</option>
              <option value="contract">
                Участие подрядчиков или контрактное производство
              </option>
            </select>
          </label>
          <label>
            5. Есть подтверждающий документ или основание?
            <select
              value={answers.confirmation}
              onChange={(e) =>
                setAnswers({ ...answers, confirmation: e.target.value })
              }
            >
              <option value="unknown">Не знаю, нужна проверка</option>
              <option value="needed">Нужно подготовить</option>
              <option value="available">
                Есть, проверим применимость и срок
              </option>
            </select>
          </label>
          <label>
            6. Есть опубликованная карточка продукции в ГИСП?
            <select
              value={answers.catalog}
              onChange={(e) =>
                setAnswers({ ...answers, catalog: e.target.value })
              }
            >
              <option value="unknown">Не проверяли</option>
              <option value="no">Нет</option>
              <option value="yes">Да</option>
            </select>
          </label>
          <Button
            view="action"
            type="submit"
            loading={busy}
            disabled={role !== "coordinator"}
          >
            Предложить маршрут
          </Button>
        </form>
      ) : (
        <>
          <div className="notice">
            {proposal.definition.warnings.map((w) => (
              <p key={w}>{w}</p>
            ))}
          </div>
          <ol className="route-roadmap">
            {proposal.definition.stages.map((s, i) => (
              <li key={s.key}>
                <span className="step-number">{i + 1}</span>
                <div>
                  {proposal.state === "draft" && role === "coordinator" ? (
                    <input
                      aria-label={`Название этапа ${i + 1}`}
                      value={titles[s.key] || ""}
                      maxLength={240}
                      onChange={(e) => {
                        setTitles({ ...titles, [s.key]: e.target.value });
                        setEdited(true);
                        setAgreed(false);
                      }}
                    />
                  ) : (
                    <h3>{s.title}</h3>
                  )}
                  <p>{s.description}</p>
                  <p>
                    <strong>Что потребуется:</strong> {s.inputs.join("; ")}.
                  </p>
                  <small>
                    {s.depends_on.length
                      ? "Предпосылки: " +
                        s.depends_on.map((k) => titles[k]).join("; ")
                      : "Можно готовить параллельно"}
                  </small>
                </div>
              </li>
            ))}
          </ol>
          {proposal.definition.requirement_pack && <section className="source-document"><h3>Требования по найденному отраслевому пакету</h3><p>{proposal.definition.requirement_pack.title} · редакция {proposal.definition.requirement_pack.version}</p><p>{proposal.definition.requirement_pack.source_revision}</p><a href={proposal.definition.requirement_pack.source_url} target="_blank" rel="noreferrer">Нормативный источник</a>{proposal.definition.requirement_pack.requirements.map(r=><div className="fact-row" key={r.id}><div><strong>{r.title}</strong><p>{r.basis}</p><p>Подтверждения: {r.documents.join("; ")}</p></div></div>)}</section>}
          <details>
            <summary>Источники и версия предложения</summary>
            <p>{proposal.catalog_version}</p>
            {proposal.definition.sources.map((s) => (
              <p key={s.url}>
                <a href={s.url} target="_blank" rel="noreferrer">
                  {s.title}
                </a>
              </p>
            ))}
          </details>
          {proposal.state === "draft" && role === "coordinator" ? (
            <div className="guided-form">
              <label>
                Результат проверки специалистом и необходимые уточнения
                <textarea
                  required
                  maxLength={6000}
                  value={note}
                  onChange={(e) => {
                    setNote(e.target.value);
                    setAgreed(false);
                  }}
                  placeholder="Укажите область проверки, применимые основания и открытые вопросы"
                />
              </label>
              {edited && (
                <Button
                  loading={busy}
                  onClick={() =>
                    void command({
                      action: "revise",
                      proposal_id: proposal.id,
                      revision: proposal.revision,
                      titles,
                      review_note: note,
                    })
                  }
                >
                  Сохранить корректировки этапов
                </Button>
              )}
              <label>
                Планируемая дата подачи
                <input
                  type="date"
                  required
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </label>
              <label className="check-line">
                <input
                  type="checkbox"
                  checked={agreed}
                  onChange={(e) => setAgreed(e.target.checked)}
                />
                Я проверил предложение и принимаю его как план подготовки.
                Применимость отраслевых требований будет подтверждена отдельно.
              </label>
              <div className="guided-actions">
                <Button
                  view="action"
                  loading={busy}
                  disabled={!agreed || !note.trim() || !date || edited}
                  onClick={() =>
                    void command({
                      action: "confirm",
                      proposal_id: proposal.id,
                      revision: proposal.revision,
                      review_note: note,
                      target_date: date,
                    })
                  }
                >
                  Принять маршрут и создать граф
                </Button>
                <Button
                  disabled={busy}
                  onClick={() => {
                    setProposal(null);
                    setError("");
                  }}
                >
                  Изменить ответы
                </Button>
              </div>
            </div>
          ) : (
            <Button view="action" onClick={onActivated}>
              Открыть этапы и работы
            </Button>
          )}
        </>
      )}
    </section>
  );
}
