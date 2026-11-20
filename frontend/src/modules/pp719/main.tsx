import {Table} from "../../ui";
import {useProductTheme} from "../../ui/ProductTheme";
import { Administration, InvitationAccept } from "./Administration";
import { SystemStatus } from "./SystemStatus";
import {caseHash, readCaseRoute} from "./routes";
import { Participants, Processing } from "./CaseAdministration";
import { Versions } from "./Versions";
import { Guide } from "./Guide";
import { Workflow } from "./Workflow";
import { Products } from "./Products";
import { CaseReadiness, ProcessForms } from "./ProcessForms";
import { CaseGraph } from "./CaseGraph";
import { GuidedRoute, ProductStart } from "./GuidedRoute";
import { CompanyWorkspace } from "./CompanyWorkspace";
import { DocumentApprovals } from "./DocumentApprovals";
import React, { useEffect, useRef, useState } from "react";
import {
  Button,
  Icon,
  Label,
  Modal,
  Select,
  Text,
  TextInput,
  ThemeProvider,
  configure,
} from "@gravity-ui/uikit";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpFromLine,
  FileText,
  FolderOpen,
  Magnifier,
  Plus,
} from "@gravity-ui/icons";
import "@fontsource-variable/inter";
import "@gravity-ui/uikit/styles/styles.css";
import "./styles.css";
import {
  ApiError,
  downloadInventory,
  request,
  type Audit,
  type Case,
  type DocumentFile,
  type Page,
  type Session,
} from "./api";
configure({ lang: "ru" });
const date = (s: string) =>
  new Date(s).toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
const actions: Record<string, string> = {
  "case.created": "Дело создано",
  "case.updated": "Карточка обновлена",
  "graph.enqueued": "Запрошено обновление схемы",
  "graph.edited": "Изменена схема связей",
  "document.uploaded": "Документ загружен",
  "document.downloaded": "Документ скачан",
  "inventory.generated": "Сформирована черновая опись",
  "participant.updated": "Изменён доступ к делу",
  "processing.retried": "Обработка запущена повторно",
  "process.initialize": "Создан процесс заявки",
  "process.transition": "Изменено состояние работы",
  "process.node.create": "Добавлен узел процесса",
  "process.evidence.add": "Привязано доказательство",
  "process.evidence.accept": "Проверено доказательство",
  "process.plan.confirm": "Согласован состав маршрута",
  "process.node.update": "Изменены параметры работы",
  "process.dependencies.set": "Изменены предпосылки работы",
  "process.plan.update": "Изменено основание маршрута",
  "process.template.save": "Сохранён шаблон процесса",
  "process.form_template_created": "Добавлен шаблон документа",
  "process.form_generated": "Сформирован черновик документа",
  "process.form_saved": "Проект документа сохранён в деле",
  "process.form_edited": "Сохранена редакция полей документа",
  "process.form_template_replaced": "Добавлена новая версия шаблона",
  "demo.prepared": "Подготовлено учебное дело",
  "demo.finalized": "Подготовлен учебный сценарий демонстрации",
  "demo.scan_reconciled": "Проверены исходные файлы учебного сценария",
  "process.package_downloaded": "Скачан зафиксированный комплект",
  "process.package.create": "Зафиксирован комплект",
  "process.external.record": "Зарегистрировано внешнее событие",
};

function App({onOpenAccess, onOpenCompany, onOpenRelations, projectId}: {onOpenAccess: () => void; onOpenCompany: () => void; onOpenRelations: (caseId?:string) => void; projectId: string}) {
  const initialRoute = useRef(readCaseRoute(window.location.hash));
  const currentHash = useRef(window.location.hash);
  const [routeLoaded, setRouteLoaded] = useState(false);
  const [session, setSession] = useState<Session | null>(null),
    [items, setItems] = useState<Case[]>([]),
    [count, setCount] = useState(0),
    [page, setPage] = useState(1);
  const [selected, setSelected] = useState<Case | null>(null),
    [docs, setDocs] = useState<DocumentFile[]>([]),
    [events, setEvents] = useState<Audit[]>([]);
  const [tab, setTab] = useState<
      | "products"
      | "overview"
      | "route"
      | "roadmap"
      | "sources"
      | "approvals"
      | "workflow"
      | "documents"
      | "forms"
      | "history"
      | "graph"
      | "participants"
      | "processing"
    >("overview"),
    [query, setQuery] = useState(""),
    [modal, setModal] = useState(false);
  const [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [loading, setLoading] = useState(true);
  const [title, setTitle] = useState(""),
    [product, setProduct] = useState(""),
    [code, setCode] = useState("");
  const [organizationId, setOrganizationId] = useState("");
  const [docPage, setDocPage] = useState(1),
    [docCount, setDocCount] = useState(0),
    [historyPage, setHistoryPage] = useState(1),
    [historyCount, setHistoryCount] = useState(0);
  const [guideOpen, setGuideOpen] = useState(false);
  const [adminOpen] = useState(false);
  const [startOpen, setStartOpen] = useState(false);
  const [focusDocument, setFocusDocument] = useState<string | null>(null);
  const [focusNode, setFocusNode] = useState<string | null>(null);
  const [inviteToken, setInviteToken] = useState(
    new URLSearchParams(window.location.search).get("invite") || "",
  );
  const [versionTarget, setVersionTarget] = useState<DocumentFile | null>(null);
  const [versionHistory, setVersionHistory] = useState<DocumentFile | null>(
    null,
  );
  const input = useRef<HTMLInputElement>(null);
  const fail = (e: unknown) => {
    setError(e instanceof Error ? e.message : "Не удалось выполнить действие.");
    if (e instanceof ApiError && e.status === 401) {
      setSession({ authenticated: false });
      window.dispatchEvent(new Event("graphflow-session-expired"));
    }
  };
  const loadSession = async () => {
    setError("");
    try {
      setSession(await request<Session>("/719/api/session"));
    } catch (e) {
      fail(e);
    } finally {
      setLoading(false);
    }
  };
  const caseRequest = useRef(0);
  const loadCases = async (signal?: AbortSignal) => {
    const sequence = ++caseRequest.current;
    setLoading(true);
    try {
      const data = await request<Page<Case>>(
        "/719/api/cases?q=" + encodeURIComponent(query) + "&page=" + page,
        {signal},
      );
      if (signal?.aborted || sequence !== caseRequest.current) return;
      setItems(data.items);
      setCount(data.count);
    } catch (e) {
      if (!signal?.aborted && sequence === caseRequest.current) fail(e);
    } finally {
      if (!signal?.aborted && sequence === caseRequest.current) setLoading(false);
    }
  };
  const loadDetails = async (
    c: Case,
    documentPage = docPage,
    eventPage = historyPage,
  ) => {
    try {
      const [fresh, files, history] = await Promise.all([
        request<Case>("/719/api/cases/" + c.id),
        request<Page<DocumentFile>>(
          "/719/api/cases/" + c.id + "/documents?page=" + documentPage,
        ),
        request<Page<Audit>>(
          "/719/api/cases/" + c.id + "/history?page=" + eventPage,
        ),
      ]);
      setSelected(fresh);
      setDocs(files.items);
      setDocCount(files.count);
      setEvents(history.items);
      setHistoryCount(history.count);
    } catch (e) {
      fail(e);
    }
  };
  useEffect(() => {
    void loadSession();
  }, []);
  useEffect(() => {
    if (!session?.authenticated) return;
    let active = true;
    const route = initialRoute.current;
    if (!route) {setRouteLoaded(true); return;}
    if (route.project && route.project !== projectId) {
      setError("Заявка относится к другому проекту. Выберите проект по ссылке заново.");
      setRouteLoaded(true);
      return;
    }
    void request<Case>("/719/api/cases/" + route.caseId).then(async item => {
      if (!active) return;
      setSelected(item); setTab(route.tab); setFocusDocument(route.document || null);
      await loadDetails(item, 1, 1);
    }).catch(e => {if(active) fail(e);}).finally(() => {if(active) setRouteLoaded(true);});
    return () => {active = false;};
  }, [session?.authenticated, projectId]);
  useEffect(() => {
    if (!routeLoaded) return;
    const hash = selected ? caseHash({caseId:selected.id, tab, project:projectId,
      document: tab === "forms" ? focusDocument || undefined : undefined}) : "#pp719";
    if (window.location.hash.startsWith("#pp719") && window.location.hash !== hash)
      window.history.replaceState(null, "", hash);
    currentHash.current = window.location.hash;
  }, [routeLoaded, selected?.id, tab, projectId, focusDocument]);
  useEffect(() => {
    if (!session?.authenticated) return;
    let active = true;
    const followLink = async () => {
      if (!window.location.hash.startsWith("#pp719")) return;
      if (!window.dispatchEvent(new Event("preparation-leave", {cancelable:true}))) {
        window.history.replaceState(null, "", currentHash.current); return;
      }
      const route = readCaseRoute(window.location.hash);
      if (!route) {setSelected(null); setFocusDocument(null); return;}
      if (route.project && route.project !== projectId) {window.location.reload(); return;}
      try {
        const item = await request<Case>("/719/api/cases/" + route.caseId);
        if (!active) return;
        setTab(route.tab); setFocusDocument(route.document || null);
        await loadDetails(item, 1, 1);
      } catch(e) {if(active) fail(e);}
    };
    window.addEventListener("hashchange", followLink);
    return () => {active = false; window.removeEventListener("hashchange", followLink);};
  }, [session?.authenticated, projectId]);
  useEffect(() => {
    if (!session?.authenticated) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => void loadCases(controller.signal), query ? 250 : 0);
    return () => {controller.abort(); window.clearTimeout(timer);};
  }, [session?.authenticated, query, page]);
  useEffect(() => {
    if (selected) void loadDetails(selected);
  }, [docPage, historyPage]);
  useEffect(() => {
    if (!selected || !docs.some((d) => d.state === "quarantine")) return;
    const timer = setInterval(() => void loadDetails(selected), 5000);
    return () => clearInterval(timer);
  }, [selected?.id, docs, docPage, historyPage]);
  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const org = session?.organizations?.find(
        (o) => o.can_create && (!organizationId || o.id === organizationId),
      );
      if (!org) throw new Error("Нет доступной организации для создания дела.");
      const c = await request<Case>("/719/api/cases", {
        method: "POST",
        body: JSON.stringify({ organization_id: org.id, title, product, code }),
      });
      setModal(false);
      setTitle("");
      setProduct("");
      setCode("");
      setDocPage(1);
      setHistoryPage(1);
      setTab("overview");
      await loadDetails(c, 1, 1);
      await loadCases();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const upload = async (file?: File) => {
    if (!file || !selected) return;
    setBusy(true);
    setError("");
    try {
      const form = new FormData();
      form.append("file", file);
      if (versionTarget) {
        form.append("document_id", versionTarget.document_id);
        form.append("expected_version", String(versionTarget.number));
      }
      await request("/719/api/cases/" + selected.id + "/documents", {
        method: "POST",
        body: form,
      });
      setDocPage(1);
      setHistoryPage(1);
      await loadDetails(selected, 1, 1);
      await loadCases();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
      if (input.current) input.current.value = "";
      setVersionTarget(null);
    }
  };
  const inventory = async () => {
    if (!selected) return;
    setBusy(true);
    setError("");
    try {
      await downloadInventory(selected.id);
      await loadDetails(selected);
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };
  const open = async (c: Case) => {
    setError("");
    setDocPage(1);
    setHistoryPage(1);
    setTab("overview");
    setFocusNode(null);
    await loadDetails(c, 1, 1);
  };
  if (!session)
    return (
      <div className="initial">
        <img src="/brand/mark.svg" width="38" height="38" alt="" />
        <Text variant="body-2">{error || "Загружаем рабочий кабинет…"}</Text>
        {error && <Button onClick={() => void loadSession()}>Повторить</Button>}
      </div>
    );
  if (session.authenticated && !routeLoaded && initialRoute.current)
    return <p role="status" className="initial">Открываем заявку по ссылке…</p>;
  if (inviteToken)
    return (
      <InvitationAccept
        token={inviteToken}
        authenticated={session.authenticated}
        username={session.username}
        onDone={async () => {
          setInviteToken("");
          await loadSession();
        }}
      />
    );
  if (!session.authenticated) return <div className="initial" role="alert">Сессия завершена. Войдите в Граффлоу.</div>;
  return (
    <div className={"shell simple-shell" + (selected ? " is-case" : "")}>

      <div className="main">
        <nav className="module-tabs" aria-label="Работа с 719">
          <button className="active" onClick={() => {if(window.dispatchEvent(new Event("preparation-leave", {cancelable:true}))) {setSelected(null);setStartOpen(false);setFocusDocument(null);}}}>Продукция и заявки</button>
          <button onClick={onOpenCompany}>Реквизиты и документы</button>
          <button onClick={()=>onOpenRelations(selected?.id)}>Связанные процессы и инициативы</button>
          <button onClick={onOpenAccess}>Доступ к проекту</button>
        </nav>
        <header className="topbar">
          <span>
            Рабочее пространство <span className="slash">/</span>{" "}
            {adminOpen ? "Администрирование" : "Дела"}{" "}
            {selected && (
              <>
                <span className="slash">/</span>
                <strong>{selected.title}</strong>
              </>
            )}
          </span>
          <Label theme="normal">ПП РФ №719</Label>
        </header>
        <main className="content">
          <SystemStatus compact={!!selected} />
          {error && (
            <div className="error" role="alert">
              {error}
              <button
                aria-label="Закрыть сообщение"
                onClick={() => setError("")}
              >
                ×
              </button>
            </div>
          )}
          {startOpen ? (
            <ProductStart
              organizations={session.organizations || []}
              onCancel={() => setStartOpen(false)}
              onCreated={async (c) => {
                setStartOpen(false);
                setTab("overview");
                await loadDetails(c, 1, 1);
                await loadCases();
              }}
            />
          ) : adminOpen && session.organizations?.some((o) => o.can_manage) ? (
            <Administration
              organizations={session.organizations.filter((o) => o.can_manage)}
              onSessionChange={loadSession}
            />
          ) : !selected ? (
            <>
              <div className="page-heading">
                <div>
                  <div className="eyebrow">ПОДГОТОВКА ЗАЯВКИ ПО ПП №719</div>
                  <Text variant="display-1" as="h1">
                    Подтверждение производства
                  </Text>
                  <p className="muted">
                    Процессы подготовки и сопровождения заявок по вашей
                    продукции.
                  </p>
                </div>
                <Button
                  view="action"
                  size="l"
                  disabled={!session.organizations?.some((o) => o.can_create)}
                  onClick={() => setStartOpen(true)}
                >
                  <Icon data={Plus} size={16} />
                  Добавить продукцию
                </Button>
              </div>
              <section className="existing-products">
              <section className="card">
                <div className="card-toolbar">
                  <Text variant="subheader-3">
                    Мои дела <span className="count-pill">{count}</span>
                  </Text>
                  <div className="search">
                    <TextInput
                      placeholder="Найти дело по названию"
                      value={query}
                      onUpdate={(v) => {
                        setQuery(v);
                        setPage(1);
                      }}
                      startContent={<Icon data={Magnifier} size={16} />}
                      controlProps={{ "aria-label": "Найти дело" }}
                    />
                  </div>
                </div>
                <div className="table-scroll">
                  <Table>
                    <thead>
                      <tr>
                        <th>Дело и продукция</th>
                        <th>Этап</th>
                        <th>Документы</th>
                        <th>Обновлено</th>
                        <th>
                          <span className="sr-only">Действия</span>
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {items.map((c) => (
                        <tr key={c.id}>
                          <td>
                            <button
                              className="case-link"
                              onClick={() => void open(c)}
                            >
                              {c.title}
                            </button>
                            <span className="cell-sub">{c.product}</span>
                          </td>
                          <td>
                            <Label theme="info">
                              {c.status === "process"
                                ? "Подготовка заявки"
                                : "Новое дело"}
                            </Label>
                          </td>
                          <td>
                            <span className="doc-count">
                              <Icon data={FileText} size={15} />
                              {c.documents_count}
                            </span>
                          </td>
                          <td className="muted">{date(c.updated_at)}</td>
                          <td>
                            <Button
                              view="flat"
                              aria-label={"Открыть " + c.title}
                              onClick={() => void open(c)}
                            >
                              <Icon data={ArrowRight} />
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                </div>
                {!items.length && (
                  <div className="empty">
                    <Icon data={FolderOpen} size={36} />
                    <Text variant="subheader-3">
                      {loading
                        ? "Загрузка дел…"
                        : query
                          ? "Ничего не найдено"
                          : "Начните с первого дела"}
                    </Text>
                    <p>
                      {query
                        ? "Попробуйте другое название."
                        : "Создайте дело и добавьте исходные документы по продукции."}
                    </p>
                  </div>
                )}
                <Pagination
                  page={page}
                  count={count}
                  size={25}
                  onChange={setPage}
                />
              </section>
              </section>
            </>
          ) : (
            <>
              <Button view="flat" onClick={() => { if(window.dispatchEvent(new Event("preparation-leave", {cancelable:true}))) setSelected(null); }}>
                <Icon data={ArrowLeft} />
                Моя продукция
              </Button>
              <div className="page-heading detail-heading">
                <div>
                  <div className="eyebrow">ДЕЛО ПО ПРОДУКЦИИ</div>
                  <Text variant="header-2" as="h1">
                    {selected.title}
                  </Text>
                  <p className="muted">
                    {selected.product}
                    {selected.code &&
                      " · ОКПД2 " + selected.code + " (указан вручную)"}
                  </p>
                </div>
                <Label theme="info" size="m">
                  {selected.status === "process"
                    ? "Подготовка заявки"
                    : "Новое дело"}
                </Label>
              </div>
              <CaseReadiness key={selected.id} caseId={selected.id} refreshKey={tab} compact={tab !== "overview"} role={selected.role} onNavigate={(target, document) => {
                if (!window.dispatchEvent(new Event("preparation-leave", {cancelable:true}))) return;
                setFocusDocument(document || null); setTab(target);
              }} />
              <div className="tabs" role="tablist" aria-label="Разделы дела">{([['overview','Обзор'],['products','Продукция'],['workflow','Требования и работы'],['forms','Подготовка документов'],['documents','Файлы дела'],['sources','Сведения из источников'],['approvals','Согласование'],['history','История действий']] as const).map(([key,label])=><button key={key} role="tab" aria-selected={tab===key} className={tab===key?'active':''} onClick={()=>{if(key!==tab && !window.dispatchEvent(new Event("preparation-leave", {cancelable:true}))) return;setFocusDocument(null);setTab(key);void loadDetails(selected);}}>{label}</button>)}</div>
              <div className="case-tools" aria-label="Управление делом">{([['participants','Участники'],['processing','Обработка файлов'],['graph','Графовые связи']] as const).map(([key,label]) => <Button key={key} view={tab===key ? "outlined" : "flat"} onClick={() => {
                if (!window.dispatchEvent(new Event("preparation-leave", {cancelable:true}))) return;
                setTab(key);
              }}>{label}</Button>)}</div>
              {tab === "overview" ? <section className="card case-overview-note"><h2>Как подготовить заявку</h2><p>Уточните продукцию → проверьте применимые требования → подготовьте документы → согласуйте содержание и зафиксируйте комплект.</p><p className="muted">Реквизиты и общие документы хранятся в разделе «Компания → Реквизиты и документы». Здесь готовятся сведения и документы конкретной заявки.</p></section> : tab === "route" ? (
                <GuidedRoute
                  key={selected.id}
                  caseId={selected.id}
                  role={selected.role}
                  onActivated={() => {
                    setTab("workflow");
                    void loadDetails(selected);
                  }}
                />
              ) : tab === "sources" ? (
                <CompanyWorkspace
                  key={selected.id}
                  organizations={session.organizations || []}
                  caseId={selected.id}
                  organizationId={selected.organization_id}
                />
              ) : tab === "approvals" ? (
                <DocumentApprovals
                  key={selected.id}
                  caseId={selected.id}
                  role={selected.role}
                />
              ) : tab === "products" ? (
                <Products
                  key={selected.id}
                  caseId={selected.id}
                  role={selected.role}
                />
              ) : tab === "workflow" ? (
                <Workflow
                  key={selected.id}
                  caseId={selected.id}
                  role={selected.role}
                  username={session.username || ""}
                  userId={session.user_id}
                  initialNodeId={focusNode}
                  onOpenFile={(id)=>{void request<Page<DocumentFile>>("/719/api/documents/"+id+"/versions").then(result=>{if(result.items[0])setVersionHistory(result.items[0]);}).catch(fail);}}
                  onOpenDocument={(key)=>{setFocusDocument(key);setTab("forms");}}
                />
              ) : tab === "forms" ? (
                <ProcessForms
                  key={selected.id}
                  caseId={selected.id}
                  role={selected.role}
                  documents={docs}
                  initialDocument={focusDocument}
                  onDocumentChange={setFocusDocument}
                  onOpenNode={(id) => {setFocusNode(id);setTab("workflow");}}
                />
              ) : tab === "participants" ? (
                <Participants
                  key={selected.id}
                  caseId={selected.id}
                  canManage={selected.role === "coordinator"}
                />
              ) : tab === "processing" ? (
                <Processing
                  key={selected.id}
                  caseId={selected.id}
                  canRetry={selected.role === "coordinator"}
                />
              ) : tab === "graph" ? (
                <CaseGraph
                  key={selected.id}
                  caseId={selected.id}
                  canSync={selected.role === "coordinator"}
                />
              ) : tab === "documents" ? (
                <section className="card">
                  <div className="card-toolbar">
                    <Text variant="subheader-3">Документы дела</Text>
                    <div className="toolbar-actions">
                      {selected.role === "coordinator" && (
                        <Button
                          size="m"
                          onClick={() => void inventory()}
                          disabled={busy}
                        >
                          Скачать опись
                        </Button>
                      )}
                      {selected.role !== "viewer" && (
                        <Button
                          view="action"
                          size="m"
                          onClick={() => input.current?.click()}
                          loading={busy}
                        >
                          <Icon data={Plus} />
                          Добавить документ
                        </Button>
                      )}
                    </div>
                    <input
                      ref={input}
                      type="file"
                      accept=".pdf,.docx,.xlsx"
                      hidden
                      onChange={(e) => void upload(e.target.files?.[0])}
                    />
                  </div>
                  {!docs.length ? (
                    <div className="upload-zone">
                      <span className="upload-icon">
                        <Icon data={ArrowUpFromLine} size={26} />
                      </span>
                      <Text variant="subheader-3">
                        Добавьте документы по продукции
                      </Text>
                      <p>PDF, DOCX или XLSX · до 10 МБ на файл</p>
                      <Button
                        onClick={() => input.current?.click()}
                        disabled={busy || selected.role === "viewer"}
                      >
                        Выбрать файл
                      </Button>
                      <small>
                        Скачивание станет доступно после проверки на вирусы.
                      </small>
                    </div>
                  ) : (
                    <>
                      <div className="table-scroll">
                        <Table>
                          <thead>
                            <tr>
                              <th>Документ</th>
                              <th>Размер</th>
                              <th>Состояние</th>
                              <th>Загружен</th>
                            </tr>
                          </thead>
                          <tbody>
                            {docs.map((d) => (
                              <tr key={d.id}>
                                <td>
                                  {d.state === "clean" ? (
                                    <a
                                      className="file-link"
                                      href={
                                        "/719/api/documents/" + d.id + "/download"
                                      }
                                      title="Скачать документ"
                                    >
                                      <Icon data={FileText} size={18} />
                                      {d.name}
                                    </a>
                                  ) : (
                                    <span className="file-link blocked-file">
                                      <Icon data={FileText} size={18} />
                                      {d.name}
                                    </span>
                                  )}
                                  <div className="version-actions">
                                    <span>
                                      Версия {d.number}
                                      {d.current
                                        ? " · актуальная"
                                        : d.current_version_id
                                          ? " · есть предыдущая проверенная версия"
                                          : " · актуальная появится после проверки"}
                                    </span>
                                    <Button
                                      view="flat"
                                      onClick={() => setVersionHistory(d)}
                                    >
                                      Все версии ({d.versions_count})
                                    </Button>
                                    {selected.role !== "viewer" && (
                                      <Button
                                        view="flat"
                                        disabled={busy}
                                        onClick={() => {
                                          setVersionTarget(d);
                                          input.current?.click();
                                        }}
                                      >
                                        Загрузить новую версию
                                      </Button>
                                    )}
                                  </div>
                                  <details className="file-details">
                                    <summary>Сведения о файле</summary>
                                    <span>Контрольная сумма SHA256</span>
                                    <code>{d.sha256}</code>
                                  </details>
                                </td>
                                <td>
                                  {Math.max(1, Math.round(d.size / 1024))} КБ
                                </td>
                                <td>
                                  <Label
                                    theme={
                                      d.state === "clean"
                                        ? "success"
                                        : d.state === "infected"
                                          ? "danger"
                                          : "warning"
                                    }
                                  >
                                    {d.state === "clean"
                                      ? "Вирусов не найдено"
                                      : d.state === "infected"
                                        ? "Угроза обнаружена"
                                        : "Ожидает проверки"}
                                  </Label>
                                </td>
                                <td className="muted">{date(d.created_at)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </Table>
                      </div>
                      <Pagination
                        page={docPage}
                        count={docCount}
                        size={25}
                        onChange={setDocPage}
                      />
                    </>
                  )}
                </section>
              ) : (
                <section className="card history-card">
                  {events.length ? (
                    events.map((e) => (
                      <div className="event" key={e.id}>
                        <span className="event-dot" />
                        <div>
                          <strong>
                            {actions[e.action] || "Действие в деле"}
                          </strong>
                          <p>
                            {e.actor} ·{" "}
                            {new Date(e.created_at).toLocaleString("ru-RU")}
                          </p>
                          {typeof e.details.name === "string" && (
                            <small>{e.details.name}</small>
                          )}
                        </div>
                      </div>
                    ))
                  ) : (
                    <p className="muted">Пока нет событий.</p>
                  )}
                  <Pagination
                    page={historyPage}
                    count={historyCount}
                    size={50}
                    onChange={setHistoryPage}
                  />
                </section>
              )}
              {tab === "documents" && (
                <p className="bottom-note">
                  Опись — внутренний список файлов. Требования, доказательства и
                  готовность доступны во вкладке «Процесс заявки».
                </p>
              )}
            </>
          )}
        </main>
        <footer>
          Граффлоу 719 <span>Подготовка комплекта по продукции</span>
        </footer>
      </div>
      {versionHistory && (
        <Versions
          document={versionHistory}
          onClose={() => setVersionHistory(null)}
        />
      )}
      <Guide open={guideOpen} onClose={() => setGuideOpen(false)} />
      <Modal
        container={window.document.querySelector<HTMLElement>(".pp719-module") || undefined}
        open={modal}
        onClose={() => !busy && setModal(false)}
        aria-labelledby="new-case-title"
      >
        <form className="case-form" onSubmit={create}>
          <Text id="new-case-title" variant="header-2" as="h2">
            Новое дело
          </Text>
          <p className="muted">
            Начните с продукции. Документы можно добавить следующим шагом.
          </p>
          <label>
            Организация
            <Select
              width="max"
              options={
                session.organizations
                  ?.filter((o) => o.can_create)
                  .map((o) => ({ value: o.id, content: o.name })) || []
              }
              value={[
                organizationId ||
                  session.organizations?.find((o) => o.can_create)?.id ||
                  "",
              ]}
              onUpdate={(values) => setOrganizationId(values[0] || "")}
            />
          </label>
          <label>
            Название дела
            <TextInput
              size="l"
              placeholder="Например, аккумуляторные модули — серия А"
              value={title}
              onUpdate={setTitle}
              controlProps={{
                required: true,
                maxLength: 240,
                "aria-label": "Название дела",
              }}
            />
          </label>
          <label>
            Продукция
            <TextInput
              size="l"
              placeholder="Название изделия или семейства продукции"
              value={product}
              onUpdate={setProduct}
              controlProps={{
                required: true,
                maxLength: 240,
                "aria-label": "Продукция",
              }}
            />
          </label>
          <label>
            Код ОКПД2 <span className="muted">необязательно</span>
            <TextInput
              size="l"
              value={code}
              onUpdate={setCode}
              controlProps={{ maxLength: 40, "aria-label": "Код ОКПД2" }}
            />
          </label>
          <small className="muted">
            Укажите известный код. Его применимость нужно проверить отдельно.
          </small>
          {error && (
            <div className="error" role="alert">
              {error}
            </div>
          )}
          <div className="modal-actions">
            <Button onClick={() => setModal(false)} disabled={busy}>
              Отмена
            </Button>
            <Button view="action" type="submit" loading={busy}>
              Создать дело
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
function Pagination({
  page,
  count,
  size,
  onChange,
}: {
  page: number;
  count: number;
  size: number;
  onChange: (p: number) => void;
}) {
  if (count <= size) return null;
  return (
    <div className="pagination">
      <span>
        {(page - 1) * size + 1}–{Math.min(page * size, count)} из {count}
      </span>
      <Button
        disabled={page === 1}
        onClick={() => onChange(page - 1)}
        aria-label="Предыдущая страница"
      >
        <Icon data={ArrowLeft} />
      </Button>
      <Button
        disabled={page * size >= count}
        onClick={() => onChange(page + 1)}
        aria-label="Следующая страница"
      >
        <Icon data={ArrowRight} />
      </Button>
    </div>
  );
}
export function PP719Workspace({onOpenAccess, onOpenCompany, onOpenRelations, projectId}: {onOpenAccess: () => void; onOpenCompany: () => void; onOpenRelations: (caseId?:string) => void; projectId: string}) {
  const {theme} = useProductTheme();
  return <section className="pp719-module" aria-label="Подготовка продукции по ПП №719">
    <ThemeProvider theme={theme}><App projectId={projectId} onOpenRelations={onOpenRelations} onOpenCompany={onOpenCompany} onOpenAccess={onOpenAccess} /></ThemeProvider>
  </section>;
}
