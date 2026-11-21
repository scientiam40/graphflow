import {Field as UIField} from "../ui";
import {Table} from "../ui";
import {PageHeader} from "../ui";
import {ProductThemeProvider, useProductTheme} from "../ui/ProductTheme";
import {ProductIcon} from "../ui/ProductIcon";
import { KsuModeler } from "./KsuModeler";
import { readCaseRoute } from "../modules/pp719/routes";
import {WorkspaceNavigation} from "./WorkspaceNavigation";
import {DecisionCenter} from "./DecisionCenter";
import { ConfirmProvider, useConfirm } from "./Confirm";
import {
  lazy,
  Suspense,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import "@xyflow/react/dist/style.css";
import {
  api,
  fields,
  metricsForGoal,
  newItem,
  str,
  type Collection,
  type Data,
  type Item,
  type Project,
  type ProjectSummary,
  type User,
} from "./model";
import { SimpleFields } from "./PropertyFields";
const ProcessStudio = lazy(() =>
  import("./ProcessStudio").then((m) => ({ default: m.ProcessStudio })),
);
import { ScorecardMap, PERSPECTIVES, perspectiveKey } from "./ScorecardMap";
import { AnalysisBoard, ANALYSIS_CATEGORIES } from "./AnalysisBoard";
import { RelationsGraph } from "./RelationsGraph";
import { EnterpriseModel } from "./EnterpriseModel";
import { CompanyProfile } from "./CompanyProfile";
import {setProjectContext} from "../modules/pp719/api";
const AcceptanceWorkspace = lazy(() => import("./LifecycleWorkspace").then(m => ({default:m.AcceptanceWorkspace})));
const ImplementationWorkspace = lazy(() => import("./LifecycleWorkspace").then(m => ({default:m.ImplementationWorkspace})));
const Shared719Workspace = lazy(() => import("./LifecycleWorkspace").then(m => ({default:m.Shared719Workspace})));
const OrganizationWorkspace = lazy(() => import("./OrganizationWorkspace").then(m => ({default:m.OrganizationWorkspace})));
const GovernanceWorkspace = lazy(() => import("./GovernanceWorkspace").then(m => ({default:m.GovernanceWorkspace})));
import { ConsultingWorkspace } from "./ConsultingWorkspace";
import { DiagnosisWorkspace } from "./DiagnosisWorkspace";
const StrategicChoice = lazy(() => import("./StrategicChoice").then(m => ({default: m.StrategicChoice})));
const StrategyDelivery = lazy(() => import("./StrategyDelivery").then(m => ({default: m.StrategyDelivery})));
import {
  Accounts,
  NewProjectForm,
  ProjectAccess,
  projectRoles,
} from "./ProjectAccess";
import "./studio.css";

const CompanyHub = lazy(() => import("../modules/pp719/CompanyHub").then(m => ({default:m.CompanyHub})));
const PP719Workspace = lazy(() => import("../modules/pp719/main").then(m => ({default: m.PP719Workspace})));

const NAV = [
  ["overview", "Управленческий центр", "M3 3h18v18H3zM7 14v3M12 9v8M17 6v11"],
  ["acceptance", "Приёмка результатов", "M4 4h16v16H4zM7 12l3 3 7-7"],
  ["organization", "Профиль организации", "M4 21V5h10v16M14 10h6v11M7 8h4"],
  ["implementation", "Внедрение процессов", "M4 4h6v6H4zM14 14h6v6h-6zM10 7h7v7"],
  ["governance", "Контроль исполнения", "M4 4h16v16H4zM8 16V9M12 16V6M16 16v-4"],
  ["shared719", "Связи с 719", "M8 12h8M4 8h5v8H4zM15 8h5v8h-5z"],
  ["consulting", "Консалтинговый проект", "M5 3h14v18H5zM8 8h8M8 12h8M8 16h5"],
  ["diagnosis", "Диагностика организации", "M10 3a7 7 0 1 0 0 14a7 7 0 1 0 0-14M15 15l6 6"],
  ["choice", "Стратегический выбор", "M4 4h6v6H4zM14 4h6v6h-6zM9 20h6v-6H9zM7 10v3h5M17 10v3h-5v1"],
  [
    "ksu",
    "Моделирование 1С-КСУ",
    "M4 4h6v6H4zM14 14h6v6h-6zM10 7h7v7M7 10v7h7",
  ],
  ["processes", "Процессы", "M4 4h6v6H4zM14 14h6v6h-6zM10 7h7v7M7 10v7h7"],
  [
    "strategy",
    "Цели и показатели",
    "M20 12a8 8 0 1 1-8-8M16 12a4 4 0 1 1-4-4M12 12l9-9",
  ],
  ["swot", "SWOT анализ", "M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z"],
  ["pest", "PEST анализ", "M4 20V8M10 20V3M16 20v-9M22 20H2"],
  ["dashboard", "Сводка показателей", "M4 3v18h17M8 16v-5M13 16V7M18 16V4"],
  ["execution", "Исполнение стратегии", "M4 4h16v16H4zM7 9l2 2 4-4M7 16h10"],
  ["pp719", "719", "M6 3h9l4 4v14H6zM14 3v5h5M9 12h7M9 16h5"],
  ["model", "Справочники и связи", "M4 4h16v16H4zM4 10h16M10 4v16"],
  [
    "graph",
    "Общая карта связей",
    "M5 5h4v4H5zM15 15h4v4h-4zM3 17h4v4H3zM17 3h4v4h-4zM9 7h8M7 9v8M9 9l6 6",
  ],
  [
    "company",
    "Компания",
    "M4 21V5h10v16M14 10h6v11M2 21h20M7 8h4M7 12h4M7 16h4",
  ],
  [
    "settings",
    "Проект и доступ",
    "M15 8a3 3 0 1 1-6 0 3 3 0 0 1 6 0M5 21v-3a7 7 0 0 1 14 0v3",
  ],
];
const DESCRIPTIONS: Record<string, string> = {
  overview: "Решения, отклонения и следующие действия по проекту.",
  acceptance: "Передача результатов заказчику, замечания, доработка и принятие версий.",
  organization: "Общие сведения организации и ссылки на них из проектов.",
  implementation: "Приёмка изменений и публикация целевой модели процесса.",
  governance: "Ресурсы, согласование портфеля, просроченные решения и корректировки протоколов.",
  shared719: "Связи существующих дел 719 с процессами и инициативами стратегии.",
  execution: "Инициативы, задачи, отклонения и управленческие обзоры.",
  choice: "Альтернативы, критерии сравнения и обоснование стратегического решения.",
  consulting: "Задача клиента, ожидаемый результат и согласование границ проекта.",
  diagnosis: "Проблемы, выводы и источники для разработки стратегии.",
  pp719: "Продукция, документы и процесс подготовки заявки по ПП №719 в текущем проекте.",
  ksu: "Отдельный модуль моделирования бизнес-процессов из приложения 1С-КСУ.",
  processes: "Все процессы компании и их схемы.",
  strategy: "Стратегическая карта по четырём перспективам ССП.",
  swot: "Сильные и слабые стороны, возможности и угрозы.",
  pest: "Факторы внешней среды и их влияние на компанию.",
  dashboard: "План и факт за выбранный период.",
  model: "Объекты компании, их свойства и связи.",
  graph: "Связи между стратегией, процессами и структурой компании.",
  company: "Продукты, подразделения и сотрудники.",
  settings: "Карточка проекта, участники и права доступа.",
};
const TITLES: Partial<Record<Collection, string>> = {
  processes: "Процесс",
  goals: "Стратегическая цель",
  metrics: "Показатель",
  observations: "Фактическое значение",
  goal_links: "Причинная связь",
  metric_links: "Связь показателя с целью",
  analysis_factors: "Фактор анализа",
  metric_plans: "Плановое значение",
  units: "Подразделение",
  people: "Сотрудник",
  products: "Продукт",
  positions: "Должность",
  perspectives: "Перспектива ССП",
};
function Icon({ path }: { path: string }) {
  return (
    <svg
      width="19"
      height="19"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={path} />
    </svg>
  );
}
function Brand() {
  return (
    <div className="brand">
      <span className="brand-symbol">
        <svg viewBox="0 0 40 40" fill="none">
          <path
            d="M11 28V12h17M11 20h12v8"
            stroke="currentColor"
            strokeWidth="3"
          />
          <circle cx="11" cy="12" r="4" fill="currentColor" />
          <circle cx="28" cy="12" r="4" fill="currentColor" />
          <circle cx="11" cy="28" r="4" fill="currentColor" />
          <circle cx="23" cy="28" r="4" fill="currentColor" />
        </svg>
      </span>
      <div>
        граффлоу<span>ЕДИНАЯ ЦИФРОВАЯ СИСТЕМА</span>
      </div>
    </div>
  );
}
function Modal({
  title,
  children,
  onClose,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      className="modal"
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
    >
      <header>
        <h2>{title}</h2>
        <button className="icon-button" onClick={onClose} aria-label="Закрыть">
          ×
        </button>
      </header>
      {children}
    </dialog>
  );
}
export function Workspace() {
  return (
    <ProductThemeProvider><ConfirmProvider>
      <WorkspaceContent />
    </ConfirmProvider></ProductThemeProvider>
  );
}
function WorkspaceContent() {
  const ask = useConfirm();
  const {theme, toggle: toggleTheme} = useProductTheme();
  const [navCollapsed, setNavCollapsed] = useState(false);
  const [account, setAccount] = useState<User | null>(null);
  const [ready, setReady] = useState(false);
  const [localAdmin, setLocalAdmin] = useState(false);
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [project, setProject] = useState<Project | null>(null);
  const start = location.hash.slice(1).split("/")[0];
  const [page, setPage] = useState(
    location.pathname.startsWith("/719") ? "pp719" : NAV.some((n) => n[0] === start) ? start : "overview",
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [menu, setMenu] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [processNavigation, setProcessNavigation] = useState(0);
  const [editing, setEditing] = useState<{
    kind: Collection;
    value: Item;
    original: Item | null;
    baseline: Item;
    version: number;
  } | null>(null);
  const [companyRequisites, setCompanyRequisites] = useState(location.hash.startsWith("#company/requisites"));
  const [companyTab, setCompanyTab] = useState<Collection>("units");
  const [settingsTab, setSettingsTab] = useState("project");
  const data = project?.state;
  // Window-local context is captured in every 719 request, independent of other tabs' cookies.
  setProjectContext(project?.id || "");
  const user = account
    ? { ...account, role: project?.access?.role || "viewer" }
    : null;
  const canEdit = !!user && user.role !== "viewer";
  const canAccounts = account?.role === "admin";
  const formDirty =
    !!editing &&
    JSON.stringify(editing.value) !== JSON.stringify(editing.baseline);
  async function initialize(preferred?: string) {
    const me = await api<User>("me");
    setAccount(me);
    const list = await api<ProjectSummary[]>("projects");
    setProjects(list);
    const selected =
      list.find(
        (p) => p.id === (preferred || readCaseRoute(location.hash)?.project || sessionStorage.getItem("ssp-project") || localStorage.getItem("ssp-project")),
      ) || list[0];
    setProject(selected ? await api<Project>(`projects/${selected.id}`) : null);
  }
  useEffect(() => {
    void api<{local_admin: boolean}>("auth-config").then(c => setLocalAdmin(c.local_admin));
    initialize()
      .catch(() => {
        setAccount(null);
        setProject(null);
      })
      .finally(() => setReady(true));
  }, []);
  useEffect(() => {
    const expired = () => { setAccount(null); setProject(null); };
    window.addEventListener("graphflow-session-expired", expired);
    return () => window.removeEventListener("graphflow-session-expired", expired);
  }, []);
  useEffect(() => {
    if (project) {sessionStorage.setItem("ssp-project", project.id);localStorage.setItem("ssp-project", project.id);}
    setEditing(null);
    setDirty(false);
    setError("");
    setMessage("");
  }, [project?.id]);
  useEffect(() => {
    const unload = (e: BeforeUnloadEvent) => {
      if (dirty || formDirty) {
        e.preventDefault();
        e.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", unload);
    return () => window.removeEventListener("beforeunload", unload);
  }, [dirty, formDirty]);
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(""), 4500);
    return () => clearTimeout(timer);
  }, [message]);
  const committedRoute=useRef(location.hash.slice(1));
  async function navigate(next: string) {
    const key = next.split("/")[0];
    if (!NAV.some((n) => n[0] === key)) return;
    if (next !== committedRoute.current && !window.dispatchEvent(new Event("preparation-leave", {cancelable: true}))) {window.history.replaceState(null,"","/#"+committedRoute.current);return;}
    if (
      dirty &&
      !(await ask(
        "В схеме есть несохранённые изменения. Перейти без сохранения?",
      ))
    )
      return;
    setDirty(false);
    if (key === "processes" && page === "processes")
      setProcessNavigation((n) => n + 1);
    setPage(key);
    if (key === "company") setCompanyRequisites(next.split("/")[1] === "requisites");
    setMenu(false);
    setError("");
    setMessage("");
    committedRoute.current=next;
    window.history.replaceState(null, "", "/#" + next);
  }
  function update(next: Project) {
    setProject((current) => (current?.id === next.id ? next : current));
  }
  useEffect(() => {
    const followHash = () => {
      const next = window.location.hash.slice(1);
      if (next.split("/")[0] !== page || next.startsWith("company/")) void navigate(next);
    };
    window.addEventListener("hashchange", followHash);
    return () => window.removeEventListener("hashchange", followHash);
  }, [page, dirty, formDirty]);
  function edit(kind: Collection, row?: Item, initial: Partial<Item> = {}) {
    setError("");
    const value = row ? structuredClone(row) : newItem(kind, initial);
    setEditing({
      kind,
      value,
      baseline: structuredClone(value),
      original: row ? structuredClone(row) : null,
      version: row ? data?.object_meta[row.id]?.version || 0 : 0,
    });
  }
  async function closeEdit() {
    if (
      formDirty &&
      canEdit &&
      !(await ask("Закрыть карточку без сохранения изменений?"))
    )
      return;
    setEditing(null);
    setError("");
  }
  async function submitEdit(e: FormEvent) {
    e.preventDefault();
    if (!editing || !project) return;
    setBusy(true);
    setError("");
    try {
      const item = { ...editing.value };
      if (editing.kind === "analysis_factors") {
        item.impact = Number(item.impact);
        item.likelihood = Number(item.likelihood);
      }
      const next = await api<Project>(
        `projects/${project.id}/objects/${editing.kind}/${item.id}`,
        { version: editing.version, item },
        "PUT",
      );
      update(next);
      setEditing(null);
      setMessage("Изменения сохранены");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function remove() {
    if (
      !editing ||
      !project ||
      !(await ask(
        "Удалить запись? Если она используется в других объектах, сначала нужно изменить связи.",
      ))
    )
      return;
    setBusy(true);
    setError("");
    try {
      update(
        await api<Project>(
          `projects/${project.id}/objects/${editing.kind}/${editing.value.id}`,
          { version: editing.version, item: null },
          "PUT",
        ),
      );
      setEditing(null);
      setMessage("Запись удалена");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function logout() {
    if (!window.dispatchEvent(new Event("preparation-leave", {cancelable: true}))) return;
    await api("logout", {});
    setAccount(null);
    setProject(null);
    setProjects([]);
    setEditing(null);
    setError("");
    setMessage("");
  }
  async function createCompanyPerspective(key: string) {
    if (!project || !data) return;
    setBusy(true);
    try {
      const p = PERSPECTIVES.find((p) => p.key === key)!;
      const row = { id: crypto.randomUUID(), name: p.name, bsc_key: p.key };
      const next = await api<Project>(
        `projects/${project.id}/objects/perspectives/${row.id}`,
        { version: 0, item: row },
        "PUT",
      );
      update(next);
      setMessage("Перспектива добавлена");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (!ready)
    return (
      <div className="boot">
        <Brand />
        <p>Загрузка</p>
      </div>
    );
  if (!account)
    return (
      <div className="login-layout">
        <section className="login-story">
          <Brand />
          <div>
            <span className="eyebrow">ГРАФФЛОУ</span>
            <h1>
              Стратегия
              <br />и процессы
              <br />
              компании
            </h1>
            <p>
              Моделирование процессов, стратегическая карта и анализ бизнеса.
            </p>
          </div>
          <small>Стратегия · Процессы · Продукция</small>
        </section>
        <section className="login-panel">
          <div>
            <h2>Вход в систему</h2>
            <p>{localAdmin ? "Для работы на этом стенде войдите как Админ. Пароль не нужен." : "Введите электронную почту и пароль."}</p>
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const values = Object.fromEntries(
                  new FormData(e.currentTarget),
                );
                setBusy(true);
                setError("");
                try {
                  await api("login", values);
                  await initialize();
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              <label>
                {localAdmin ? "Логин" : "Электронная почта"}
                <input
                  type={localAdmin ? "text" : "email"}
                  name={localAdmin ? "login" : "email"}
                  defaultValue={localAdmin ? "Админ" : ""}
                  key={String(localAdmin)}
                  required
                  autoComplete="username"
                />
              </label>
              {!localAdmin && <UIField label="Пароль" required><input
                  type="password"
                  name="password"
                  defaultValue=""
                  required
                  autoComplete="current-password"
                /></UIField>}
              {error && (
                <p className="form-error" role="alert">
                  {error}
                </p>
              )}
              <button className="primary" disabled={busy}>
                {busy ? "Вход" : "Войти"}
              </button>
            </form>
            <p className="login-note">
              {localAdmin ? "Локальный рабочий режим · доступ ко всем разделам" : "Доступ предоставляет администратор проекта."}
            </p>
          </div>
        </section>
      </div>
    );
  if (!project || !data || !user)
    return (
      <main className="project-lobby">
        <Brand />
        <h1>Клиентские проекты</h1>
        <p>
          Нет доступных проектов. Руководитель может добавить вас по адресу{" "}
          {account.email}.
        </p>
        {canAccounts && (
          <>
            <NewProjectForm
              onCreated={(p) => {
                setProject(p);
                void api<ProjectSummary[]>("projects").then(setProjects);
              }}
            />
            <Accounts />
          </>
        )}
        <button
          className="secondary"
          onClick={() => initialize().catch((e) => setError(e.message))}
        >
          Обновить список
        </button>
        <button
          className="secondary"
          onClick={() => logout().catch((e) => setError(e.message))}
        >
          Выйти
        </button>
        {error && (
          <p role="alert" className="form-error">
            {error}
          </p>
        )}
      </main>
    );
  const visibleNav = NAV.filter(
    (n) => n[0] !== "settings" || user.role === "admin" || canAccounts,
  );
  let schema = editing ? fields(editing.kind, data) : [];
  if (editing?.kind === "analysis_factors")
    schema = schema
      .filter(
        (f) =>
          f.key !== "analysis" &&
          !(editing.value.analysis === "swot" && f.key === "likelihood"),
      )
      .map((f) =>
        f.key === "category"
          ? {
              ...f,
              options: Object.entries(
                ANALYSIS_CATEGORIES[str(editing.value, "analysis")],
              ).map(([value, label]) => ({ value, label })),
            }
          : f,
      );
  if (editing?.kind === "goals")
    schema = schema.map((f) =>
      f.key === "perspective_id"
        ? {
            ...f,
            options: data.perspectives.map((p) => ({
              value: p.id,
              label:
                PERSPECTIVES.find((x) => x.key === perspectiveKey(p))?.name ||
                str(p, "name"),
            })),
          }
        : f,
    );
  const titles = TITLES;
  return (
    <div
      className={`workspace studio-shell ${menu ? "menu-open" : ""} ${navCollapsed ? "nav-collapsed" : ""} ${page === "processes" ? "process-page" : ""}`}
    >
      <nav className="gf-product-rail" aria-label="Рабочие области">
        {[["overview", "Главная"], ["organization", "Компания"], ["execution", "Стратегия"], ["processes", "Процессы"], ["pp719", "719"]].filter(([key]) => visibleNav.some(n => n[0] === key)).map(([key, label]) => <button key={key} aria-label={`Рабочая область: ${label}`} aria-pressed={page === key} onClick={() => {void navigate(key);}}><ProductIcon name={key}/><span>{label}</span></button>)}
      </nav>
      <aside className="sidebar">
        <button className="navigation-close" onClick={() => setMenu(false)}>Закрыть меню</button>
        <Brand />
        <div className="workspace-label">КЛИЕНТСКИЙ ПРОЕКТ</div>
        <div className="company-switch">
          <span className="company-avatar">
            {data.company.name.slice(0, 1)}
          </span>
          <select
            aria-label="Выбрать проект"
            title={projects.find(p => p.id === project.id)?.name + " · " + (projects.find(p => p.id === project.id)?.engagement_name || "Проект")}
            value={project.id}
            disabled={dirty}
            onChange={async (e) => {
              if (!window.dispatchEvent(new Event("preparation-leave", {cancelable: true}))) return;
              setError("");
              try {
                const nextProject = await api<Project>(`projects/${e.target.value}`);
                if (page === "pp719") window.history.replaceState(null, "", "/#pp719");
                setProject(nextProject);
              } catch (e) {
                setError((e as Error).message);
              }
            }}
          >
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name}
                {p.engagement_name ? ` · ${p.engagement_name}` : ""}
              </option>
            ))}
          </select>
        </div>
        <WorkspaceNavigation key={user.id} items={visibleNav} page={page} accountKey={user.id} onNavigate={next=>{void navigate(next);}}/>

        <div className="sidebar-bottom">
          <div className="local-status">
            <i />
            Graphflow
          </div>
          <button
            className="user-card"
            onClick={async () => {
              if (dirty && !(await ask("Выйти без сохранения схемы?"))) return;
              void logout().catch((e) => setError(e.message));
            }}
          >
            <span className="user-avatar">{user.name.slice(0, 1)}</span>
            <span>
              <strong>{user.name}</strong>
              <small>{projectRoles[user.role]}</small>
            </span>
            <Icon path="M9 4H4v16h5M10 12h11M17 8l4 4-4 4" />
          </button>
        </div>
      </aside>
      {menu && <button className="navigation-backdrop" aria-label="Закрыть меню разделов" onClick={() => setMenu(false)} />}
      <div className="main-shell">
        <header className="topbar">
          <button
            className="mobile-menu icon-button"
            aria-label="Меню"
            aria-expanded={window.matchMedia("(max-width: 960px)").matches ? menu : !navCollapsed}
            onClick={() => window.matchMedia("(max-width: 960px)").matches ? setMenu(!menu) : setNavCollapsed(!navCollapsed)}
          >
            <ProductIcon name="menu" />
          </button>
          <div className="breadcrumb">
            <span className="gf-wordmark">Graphflow</span><span>/</span>
            {data.company.name}
            <span>/</span>
            <strong>{NAV.find((n) => n[0] === page)?.[1]}</strong>
          </div>
          <div className="topbar-right">
            <button className="gf-theme-toggle" onClick={toggleTheme} aria-label={theme === "light" ? "Включить тёмную тему" : "Включить светлую тему"}>{theme === "light" ? "Тёмная тема" : "Светлая тема"}</button>
            {page !== "overview" && <span className="saved">
              <i />
              {page === "pp719" || page === "consulting" || page === "diagnosis" || page === "choice" || ["execution", "acceptance", "organization", "implementation", "governance", "shared719"].includes(page) || (page === "company" && companyRequisites) ? "Изменения сохраняются в карточках" : dirty ? "Есть изменения" : "Данные сохранены"}
            </span>}
          </div>
        </header>
        <main id="graphflow-content" tabIndex={-1}>
          <a className="gf-skip" href="#graphflow-content" onClick={e=>{e.preventDefault();document.getElementById("graphflow-content")?.focus();}}>Перейти к содержимому</a>
          {page !== "pp719" && <PageHeader title={NAV.find(n=>n[0]===page)?.[1]||"Graphflow"} description={DESCRIPTIONS[page]}/>}

          {error && !editing && (
            <div className="error-banner" role="alert">
              <p>{error}</p>
              <button onClick={() => setError("")}>Закрыть</button>
            </div>
          )}
            <Suspense fallback={<p role="status">Открываем раздел…</p>}>
              {page === "acceptance" && <AcceptanceWorkspace key={project.id} projectId={project.id}/>}
              {page === "organization" && <OrganizationWorkspace key={project.id} projectId={project.id} data={{units:data.units,people:data.people,processes:data.processes,metrics:data.metrics}} onOpen={next => {void navigate(next);}}/>}
              {page === "implementation" && <ImplementationWorkspace key={project.id} projectId={project.id} onProject={update} onOpen={next => {void navigate(next);}}/>}
              {page === "governance" && <GovernanceWorkspace key={project.id} projectId={project.id} onOpen={next => {void navigate(next);}}/>}
              {page === "shared719" && <Shared719Workspace key={project.id} projectId={project.id} onOpen={next => {void navigate(next);}}/>}
            </Suspense>
          {page === "pp719" && <Suspense fallback={<p className="studio-empty">Загрузка 719…</p>}><PP719Workspace key={project.id} projectId={project.id} onOpenRelations={caseId => {void navigate(caseId ? `shared719/${caseId}` : "shared719");}} onOpenCompany={() => {void navigate("company/requisites");}} onOpenAccess={() => {void navigate("settings");}} /></Suspense>}
          {page === "overview" && <DecisionCenter key={project.id} project={project} onObservation={canEdit?(metricId,period)=>edit("observations",data.observations.find(o=>o.metric_id===metricId&&o.period===period),{metric_id:metricId,period}):undefined} onMetric={metricId=>{const metric=data.metrics.find(m=>m.id===metricId);if(metric)edit("metrics",metric);}} onOpen={next=>{void navigate(next);}}/>}
          {page === "consulting" && <ConsultingWorkspace key={project.id} projectId={project.id} onOpen={next => {void navigate(next);}} />}
          {page === "diagnosis" && <DiagnosisWorkspace key={project.id} projectId={project.id} onOpen={next => {void navigate(next);}} />}
          {page === "choice" && <Suspense fallback={<p role="status">Загружаем стратегический выбор…</p>}><StrategicChoice key={project.id} projectId={project.id} onOpen={next => {void navigate(next);}} /></Suspense>}
          {page === "execution" && <Suspense fallback={<p role="status">Загружаем исполнение стратегии…</p>}><StrategyDelivery key={project.id} projectId={project.id} modelRevision={project.revision} onOpen={next => {void navigate(next);}} onTask={item => edit("actions", item)} onObservation={(metric, period) => edit("observations", data.observations.find(o => o.metric_id === metric && o.period === period), {metric_id: metric, period})} /></Suspense>}
          {page === "ksu" && (
            <KsuModeler
              key={project.id}
              project={project}
              user={user}
              onProject={update}
              onDirty={setDirty}
            />
          )}
          {page === "processes" && (
            <Suspense
              fallback={<p className="studio-empty">Загрузка процессов</p>}
            >
              <ProcessStudio
                key={`${project.id}-${processNavigation}`}
                project={project}
                user={user}
                onProject={update}
                onEdit={edit}
                onDirty={setDirty}
              />
            </Suspense>
          )}
          {page === "strategy" && (
            <>
            <button className="secondary" onClick={() => {void navigate("choice");}}>Основания стратегии и связанные цели</button>
              <ScorecardMap
                key={project.id}
                project={project}
                canEdit={canEdit}
                onEdit={edit}
              />
              {canEdit &&
                PERSPECTIVES.some(
                  (p) =>
                    !data.perspectives.some((x) => perspectiveKey(x) === p.key),
                ) && (
                  <div className="missing-perspectives">
                    {PERSPECTIVES.filter(
                      (p) =>
                        !data.perspectives.some(
                          (x) => perspectiveKey(x) === p.key,
                        ),
                    ).map((p) => (
                      <button
                        key={p.key}
                        disabled={busy}
                        className="secondary small"
                        onClick={() => createCompanyPerspective(p.key)}
                      >
                        Добавить перспективу: {p.name}
                      </button>
                    ))}
                  </div>
                )}
            </>
          )}
          {(page === "swot" || page === "pest") && (
            <AnalysisBoard
              key={`${project.id}-${page}`}
              project={project}
              kind={page}
              canEdit={canEdit}
              onEdit={edit}
            />
          )}
          {page === "graph" && (
            <RelationsGraph key={project.id} project={project} onEdit={edit} />
          )}
          {page === "model" && (
            <EnterpriseModel
              key={project.id}
              project={project}
              user={user}
              onProject={update}
              onOpenPage={navigate}
            />
          )}
          {page === "dashboard" && (
            <MetricSummary
              key={project.id}
              data={data}
              onEdit={edit}
              canEdit={canEdit}
            />
          )}
          {page === "company" && (
            <>
              {!companyRequisites && <div className="company-summary">
                <div>
                  <h2>{data.company.name}</h2>
                  <p>{data.company.industry}</p>
                  <p className="muted">{data.company.description}</p>
                </div>
              </div>}
              {!companyRequisites && <CompanyProfile data={data} onOpen={next => {void navigate(next);}} />}
              <div className="section-tools">
                <div className="tabbar">
                  <button className={companyRequisites ? "active" : ""} onClick={() => {
                    if (!window.dispatchEvent(new Event("preparation-leave", {cancelable:true}))) return;
                    setCompanyRequisites(true); window.history.replaceState(null,"","/#company/requisites");
                  }}>Реквизиты и документы</button>
                  {(
                    [
                      "units",
                      "positions",
                      "people",
                      "products",
                      "appointments",
                    ] as Collection[]
                  ).map((k) => (
                    <button
                      key={k}
                      className={!companyRequisites && companyTab === k ? "active" : ""}
                      onClick={() => {
                        if (!window.dispatchEvent(new Event("preparation-leave", {cancelable:true}))) return;
                        setCompanyRequisites(false); setCompanyTab(k);
                        window.history.replaceState(null,"","/#company");
                      }}
                    >
                      {
                        (
                          {
                            units: "Подразделения",
                            positions: "Должности",
                            people: "Сотрудники",
                            products: "Продукты",
                            appointments: "Назначения",
                          } as Record<string, string>
                        )[k]
                      }
                    </button>
                  ))}
                </div>
                {canEdit && !companyRequisites && (
                  <button
                    className="primary small"
                    onClick={() => edit(companyTab)}
                  >
                    Добавить
                  </button>
                )}
              </div>
              {companyRequisites ? <Suspense fallback={<p>Открываем сведения компании…</p>}><CompanyHub key={project.id} /></Suspense> : <section className="panel simple-register">
                {data[companyTab].map((row) => (
                  <button key={row.id} onClick={() => edit(companyTab, row)}>
                    <strong>
                      {str(row, "name") ||
                        `${str(data.people.find((x) => x.id === row.person_id) || row, "name")} · ${str(data.positions.find((x) => x.id === row.position_id) || row, "name")}`}
                    </strong>
                    <span>{str(row, "description")}</span>
                    <b>↗</b>
                  </button>
                ))}
                {!data[companyTab].length && (
                  <p className="studio-empty">Записей пока нет</p>
                )}
              </section>}
            </>
          )}
          {page === "settings" && (
            <>
              <div className="tabbar settings-tabs">
                {user.role === "admin" &&
                  Object.entries({
                    project: "Проект",
                    members: "Участники",
                    history: "История доступа",
                  }).map(([key, label]) => (
                    <button
                      key={key}
                      className={settingsTab === key ? "active" : ""}
                      onClick={() => setSettingsTab(key)}
                    >
                      {label}
                    </button>
                  ))}
                {canAccounts && (
                  <>
                    <button
                      className={settingsTab === "accounts" ? "active" : ""}
                      onClick={() => setSettingsTab("accounts")}
                    >
                      Учётные записи
                    </button>
                    <button
                      className={settingsTab === "new" ? "active" : ""}
                      onClick={() => setSettingsTab("new")}
                    >
                      Новый проект
                    </button>
                  </>
                )}
              </div>
              {["project", "members", "history"].includes(settingsTab) &&
                user.role === "admin" && (
                  <ProjectAccess
                    key={project.id}
                    section={settingsTab === "project" ? "card" : settingsTab}
                    project={project}
                    onRefresh={() => initialize(project.id)}
                  />
                )}
              {(settingsTab === "accounts" ||
                (settingsTab === "project" && user.role !== "admin")) &&
                canAccounts && <Accounts />}
              {settingsTab === "new" && canAccounts && (
                <NewProjectForm
                  onCreated={(p) => {
                    setProject(p);
                    void api<ProjectSummary[]>("projects").then(setProjects);
                    setSettingsTab("project");
                  }}
                />
              )}
            </>
          )}
        </main>
      </div>
      {editing && (
        <Modal
          title={titles[editing.kind] || "Карточка объекта"}
          onClose={closeEdit}
        >
          <form onSubmit={submitEdit}>
            <fieldset className="card-fields" disabled={!canEdit || busy}>
              <SimpleFields
                kind={editing.kind}
                schema={schema}
                value={editing.value}
                set={(value) => setEditing({ ...editing, value })}
              />
            </fieldset>
            <div className="modal-actions">
              {canEdit && editing.original && (
                <button
                  type="button"
                  className="text-button danger"
                  disabled={busy}
                  onClick={remove}
                >
                  Удалить
                </button>
              )}
              <button type="button" className="secondary" onClick={closeEdit}>
                Закрыть
              </button>
              {canEdit && (
                <button className="primary" disabled={busy}>
                  {busy ? "Сохранение" : "Сохранить"}
                </button>
              )}
            </div>
            {error && (
              <p className="form-error" role="alert">
                {error}
              </p>
            )}
          </form>
        </Modal>
      )}
      {message && (
        <div className="toast" role="status">
          {message}
        </div>
      )}
    </div>
  );
}
function MetricSummary({
  data,
  onEdit,
  canEdit,
}: {
  data: Data;
  onEdit: (kind: Collection, row?: Item, initial?: Partial<Item>) => void;
  canEdit: boolean;
}) {
  const periods = [
    ...new Set(
      [...data.observations, ...data.metric_plans].map((o) => str(o, "period")),
    ),
  ]
    .sort()
    .reverse();
  const [period, setPeriod] = useState(
    periods[0] || new Date().toISOString().slice(0, 7),
  );
  return (
    <>
      <div className="section-tools">
        <label className="period-control">
          Период
          <input
            type="month"
            value={period}
            onChange={(e) => setPeriod(e.target.value)}
          />
        </label>
        {canEdit && (
          <button className="primary small" onClick={() => onEdit("metrics")}>
            Добавить показатель
          </button>
        )}
      </div>
      <section className="panel">
        <div className="table-scroll">
          <Table>
            <thead>
              <tr>
                <th>Показатель</th>
                <th>Цель</th>
                <th>План</th>
                <th>Факт</th>
                <th>Разница с планом</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {data.metrics.map((m) => {
                const observation = data.observations.find(
                  (o) => o.metric_id === m.id && o.period === period,
                );
                const target = Number(
                  data.metric_plans.find(
                    (o) => o.metric_id === m.id && o.period === period,
                  )?.value ?? m.target,
                );
                const goals = data.goals.filter((g) =>
                  metricsForGoal(data, g.id).some((x) => x.id === m.id),
                );
                return (
                  <tr key={m.id}>
                    <td>
                      <button
                        className="text-button"
                        onClick={() => onEdit("metrics", m)}
                      >
                        {str(m, "name")}
                      </button>
                      <small>{str(m, "unit")}</small>
                    </td>
                    <td>
                      {goals.map((g) => str(g, "name")).join(", ") ||
                        "Не связана"}
                    </td>
                    <td>{target}</td>
                    <td>
                      {observation ? str(observation, "value") : "Нет данных"}
                    </td>
                    <td>
                      {observation
                        ? (Number(observation.value) - target).toLocaleString(
                            "ru-RU",
                          )
                        : "Нет данных"}
                    </td>
                    <td>
                      {canEdit && (
                        <button
                          className="secondary small"
                          onClick={() =>
                            onEdit("observations", observation, {
                              metric_id: m.id,
                              period,
                              value: 0,
                            })
                          }
                        >
                          {observation ? "Изменить факт" : "Ввести факт"}
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        </div>
        {!data.metrics.length && (
          <p className="studio-empty">
            Добавьте показатели и свяжите их с целями ССП.
          </p>
        )}
      </section>
    </>
  );
}
