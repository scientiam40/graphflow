export type Item = {
  id: string;
  [key: string]: string | number | boolean | string[] | null | undefined;
};
export type Collection =
  | "units"
  | "people"
  | "processes"
  | "products"
  | "perspectives"
  | "goals"
  | "metrics"
  | "actions"
  | "requirements"
  | "documents"
  | "facts"
  | "observations"
  | "positions"
  | "appointments"
  | "functions"
  | "authorities"
  | "responsibilities"
  | "goal_links"
  | "metric_links"
  | "metric_plans"
  | "process_steps"
  | "process_flows"
  | "process_scenarios"
  | "process_diagrams"
  | "analysis_factors"
  | "ksu_processes";
export type Data = Record<Collection, Item[]> & {
  company: {
    name: string;
    industry: string;
    description: string;
    approved_at: string;
    approval_revision: number | null;
  };
  diagnostics: Item[];
  metric_results: Record<
    string,
    {
      actual: number | null;
      progress: number | null;
      period: string | null;
      target?: number;
    }
  >;
  object_meta: Record<
    string,
    {
      version: number;
      decision: string;
      actor: string;
      at: string;
      comment: string;
    }
  >;
  goal_results: Record<
    string,
    { progress: number | null; measured: number; total: number }
  >;
};
export type Project = {
  id: string;
  revision: number;
  state: Data;
  access?: import("./ProjectAccess").ProjectAccessInfo;
};
export type User = { id: string; name: string; email: string; role: string };
export type ProjectSummary = {
  id: string;
  name: string;
  revision: number;
  engagement_name?: string;
  stage?: string;
  role?: string;
};
export const str = (item: Item, key: string) => String(item[key] ?? "");
export const num = (item: Item, key: string) => Number(item[key] ?? 0);
export const id = () => crypto.randomUUID().replaceAll("-", "");
export const money = (n: number) =>
  new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 }).format(n);
export const date = (s: string) =>
  s ? new Date(s).toLocaleDateString("ru-RU") : "Не указан";
export const statusNames: Record<string, string> = {
  unknown: "Недостаточно данных",
  passed: "Выполнено",
  failed: "Не выполнено",
  na: "Не применимо",
  expert: "Проверка эксперта",
  todo: "Запланировано",
  doing: "В работе",
  done: "Завершено",
};
export const collectionNames: Record<Collection, string> = {
  units: "Подразделения",
  people: "Сотрудники",
  processes: "Процессы",
  products: "Продукты",
  perspectives: "Перспективы ССП",
  goals: "Цели",
  metrics: "Показатели",
  actions: "Задачи",
  requirements: "Требования",
  documents: "Документы",
  facts: "Факты",
  observations: "Измерения",
  positions: "Должности",
  appointments: "Назначения",
  functions: "Функции",
  authorities: "Полномочия",
  responsibilities: "Ответственность",
  goal_links: "Влияние целей",
  metric_links: "Связи показателей",
  metric_plans: "Планы по периодам",
  process_steps: "Шаги процессов",
  process_flows: "Переходы процессов",
  process_scenarios: "Целевые процессы",
  process_diagrams: "Схемы процессов",
  analysis_factors: "Факторы анализа",
  ksu_processes: "Процессы 1С-КСУ",
};
export class RequestError extends Error {
  constructor(message: string, public status: number) {super(message);}
}
export async function api<T>(path: string, body?: unknown, method = "POST"): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 30000);
  try {
    const response = await fetch("/api/ssp/" + path, {credentials:"same-origin",signal:controller.signal,
      ...(body === undefined ? {} : {method,headers:{"Content-Type":"application/json"},body:JSON.stringify(body)})});
    const result = await response.json().catch(() => ({}));
    if (!response.ok) throw new RequestError(result.error || (response.status === 403 ? "Недостаточно прав для этого действия." : response.status === 404 ? "Объект не найден или доступ закрыт." : "Сервис временно недоступен. Повторите действие."),response.status);
    return result as T;
  } catch(e) {
    if(e instanceof RequestError) throw e;
    throw new RequestError(controller.signal.aborted ? "Сервис не ответил вовремя. Введённые данные сохранены на экране." : "Не удалось связаться с сервисом. Проверьте соединение; введённые данные остаются на экране.",0);
  } finally {clearTimeout(timeout);}
}
export type Field = {
  key: string;
  label: string;
  type?:
    | "text"
    | "textarea"
    | "number"
    | "date"
    | "month"
    | "select"
    | "checkbox"
    | "multi";
  required?: boolean;
  options?: { value: string; label: string }[];
  help?: string;
};
const text = (key: string, label: string, required = false): Field => ({
  key,
  label,
  required,
});
export function fields(kind: Collection, data: Data): Field[] {
  const relation = (
    key: string,
    label: string,
    collection: Collection,
    required = false,
  ): Field => ({
    key,
    label,
    type: "select",
    required,
    options: data[collection].map((r) => ({
      value: r.id,
      label: str(r, "name"),
    })),
  });
  const choice = (
    key: string,
    label: string,
    options: Record<string, string>,
  ): Field => ({
    key,
    label,
    type: "select",
    required: true,
    options: Object.entries(options).map(([value, label]) => ({
      value,
      label,
    })),
  });
  const description: Field = {
    key: "description",
    label: "Описание",
    type: "textarea",
  };
  const owner = relation("owner_id", "Ответственный сотрудник", "people");
  const position = relation(
    "owner_position_id",
    "Ответственная должность",
    "positions",
  );
  const goal = relation("goal_id", "Связанная цель", "goals");
  const due: Field = { key: "due", label: "Срок", type: "date" };
  const name = text("name", "Название", true);
  switch (kind) {
    case "analysis_factors":
      return [
        name,
        description,
        choice("analysis", "Метод анализа", { swot: "SWOT", pest: "PEST" }),
        choice("category", "Категория", {
          strengths: "Сильные стороны",
          weaknesses: "Слабые стороны",
          opportunities: "Возможности",
          threats: "Угрозы",
          political: "Политические факторы",
          economic: "Экономические факторы",
          social: "Социальные факторы",
          technological: "Технологические факторы",
        }),
        {
          key: "impact",
          label: "Влияние от 1 до 5",
          type: "number",
          required: true,
        },
        {
          key: "likelihood",
          label: "Вероятность от 1 до 5",
          type: "number",
          required: true,
        },
        text("source", "Источник или основание оценки"),
        {
          key: "response",
          label: "Вывод и возможные действия",
          type: "textarea",
        },
        relation("goal_id", "Связанная цель", "goals"),
      ];
    case "units":
      return [
        name,
        relation("parent_unit_id", "Вышестоящее подразделение", "units"),
        description,
      ];
    case "people":
      return [text("name", "ФИО", true), description];
    case "processes":
      return [
        name,
        position,
        owner,
        relation("unit_id", "Подразделение", "units"),
        description,
      ];
    case "products":
      return [name, text("code", "Код продукции"), description];
    case "perspectives":
      return [name, text("color", "Цвет (например, #277e62)")];
    case "goals":
      return [
        name,
        relation("perspective_id", "Перспектива ССП", "perspectives", true),
        position,
        owner,
        relation("process_id", "Связанный процесс", "processes"),
        relation("parent_id", "Какую цель поддерживает", "goals"),
        relation("hierarchy_parent_id", "Вышестоящая цель", "goals"),
        due,
        description,
      ];
    case "metrics":
      return [
        name,
        {
          ...goal,
          label: "Основная цель",
          help: "Дополнительные цели укажите в разделе «Связи показателей».",
        },
        position,
        owner,
        text("unit", "Единица измерения", true),
        {
          key: "baseline",
          label: "Исходное значение",
          type: "number",
          required: true,
        },
        {
          key: "target",
          label: "Целевое значение",
          type: "number",
          required: true,
        },
        choice("direction", "Направление улучшения", {
          up: "Рост",
          down: "Снижение",
        }),
        text("frequency", "Периодичность"),
        text("formula", "Правило расчёта"),
        text("source", "Источник данных"),
        due,
      ];
    case "observations":
      return [
        relation("metric_id", "Показатель", "metrics", true),
        {
          key: "period",
          label: "Период",
          type: "month",
          required: true,
          help: "Повторный ввод за тот же период обновит существующее значение с сохранением истории изменений.",
        },
        {
          key: "value",
          label: "Фактическое значение",
          type: "number",
          required: true,
        },
      ];
    case "actions":
      return [
        name,
        { key: "description", label: "Описание задачи", type: "textarea" },
        goal,
        relation("requirement_id", "Связанное требование", "requirements"),
        relation("process_id", "Процесс", "processes"),
        position,
        owner,
        due,
        choice("status", "Статус", {
          todo: "Запланировано",
          doing: "В работе",
          done: "Завершено",
        }),
        { key: "cost", label: "Плановые затраты, ₽", type: "number" },
        { key: "result", label: "Ожидаемый результат", type: "textarea" },
        {
          key: "completion_evidence",
          label: "Подтверждение завершения",
          type: "textarea",
          help: "Для завершения задачи укажите результат, реквизиты документа или ссылку.",
        },
      ];
    case "requirements":
      return [
        name,
        relation("product_id", "Продукт", "products"),
        goal,
        text("source", "Ссылка на нормативный источник"),
        text("clause", "Пункт / раздел"),
        text("edition", "Редакция и дата действия"),
        {
          key: "applicability",
          label: "Применимость к продукту",
          type: "textarea",
          required: true,
        },
        {
          key: "verified",
          label: "Нормативный профиль проверен экспертом",
          type: "checkbox",
          help: "Подтверждайте только после проверки источника, редакции, пункта и применимости.",
        },
        choice("status", "Результат проверки", {
          unknown: statusNames.unknown,
          expert: statusNames.expert,
          passed: statusNames.passed,
          failed: statusNames.failed,
          na: statusNames.na,
        }),
        {
          key: "evidence_ids",
          label: "Подтверждающие документы",
          type: "multi",
          options: data.documents.map((d) => ({
            value: d.id,
            label: `${str(d, "name")} · v${str(d, "version")}`,
          })),
        },
        { key: "rationale", label: "Обоснование решения", type: "textarea" },
      ];
    case "facts":
      return [
        name,
        choice("kind", "Тип объекта", {
          units: "Подразделение",
          people: "Сотрудник",
          processes: "Процесс",
          products: "Продукт",
        }),
        relation(
          "document_id",
          "Документ с исходными сведениями",
          "documents",
          true,
        ),
        {
          key: "quote",
          label: "Цитата из документа",
          type: "textarea",
          required: true,
        },
      ];
    case "positions":
      return [
        name,
        relation("unit_id", "Подразделение", "units", true),
        description,
      ];
    case "appointments":
      return [
        relation("person_id", "Сотрудник", "people", true),
        relation("position_id", "Должность", "positions", true),
        { key: "valid_from", label: "Назначен с", type: "date" },
        { key: "valid_to", label: "Назначен по (включительно)", type: "date" },
      ];
    case "functions":
      return [
        name,
        relation("process_id", "Процесс", "processes"),
        relation("document_id", "Документ с основанием", "documents"),
        { key: "quote", label: "Фрагмент документа", type: "textarea" },
        description,
      ];
    case "authorities":
      return [
        name,
        relation(
          "document_id",
          "Документ, закрепляющий полномочие",
          "documents",
        ),
        { key: "quote", label: "Фрагмент документа", type: "textarea" },
        description,
      ];
    case "responsibilities":
      return [
        relation("position_id", "Должность", "positions", true),
        relation("function_id", "Функция", "functions", true),
        relation("process_id", "Процесс", "processes"),
        relation("authority_id", "Полномочие", "authorities"),
        choice("role", "Роль в выполнении", {
          owner: "Владелец",
          executor: "Исполнитель",
          reviewer: "Согласующий",
          controller: "Контролирующий",
        }),
        description,
      ];
    case "goal_links":
      return [
        relation("source_id", "Влияющая цель", "goals", true),
        relation("target_id", "Цель, на которую влияет", "goals", true),
        choice("relation", "Характер влияния", {
          supports: "Поддерживает",
          conflicts: "Противоречит",
        }),
        description,
      ];
    case "metric_links":
      return [
        relation("metric_id", "Показатель", "metrics", true),
        { ...goal, required: true },
        {
          key: "weight",
          label: "Вес при оценке цели",
          type: "number",
          required: true,
        },
      ];
    case "metric_plans":
      return [
        relation("metric_id", "Показатель", "metrics", true),
        { key: "period", label: "Период плана", type: "month", required: true },
        {
          key: "value",
          label: "Плановое значение",
          type: "number",
          required: true,
        },
      ];
    default:
      return [name, description];
  }
}
export function newItem(kind: Collection, extra: Partial<Item> = {}): Item {
  const defaults: Partial<Record<Collection, Partial<Item>>> = {
    analysis_factors: {
      analysis: "swot",
      category: "strengths",
      impact: 3,
      likelihood: 3,
    },
    metrics: {
      baseline: 0,
      target: 100,
      direction: "up",
      frequency: "Ежемесячно",
    },
    requirements: { status: "unknown", verified: false, evidence_ids: [] },
    actions: { status: "todo", cost: 0, evidence_ids: [] },
    facts: { kind: "units", confirmed: false },
    perspectives: { color: "#277e62" },
    observations: { period: new Date().toISOString().slice(0, 7), value: 0 },
    metric_plans: { period: new Date().toISOString().slice(0, 7), value: 0 },
    responsibilities: { role: "executor" },
    goal_links: { relation: "supports" },
    metric_links: { weight: 1 },
  };
  return { id: id(), name: "", ...defaults[kind], ...extra };
}

export function metricsForGoal(data: Data, goalId: string): Item[] {
  return data.metrics.filter((m) =>
    data.metric_links.some(
      (link) => link.metric_id === m.id && link.goal_id === goalId,
    ),
  );
}
export function entityLabel(kind: Collection, row: Item, data: Data): string {
  if (row.name) return str(row, "name");
  const lookup = (k: Collection, ref: unknown) =>
    data[k].find((r) => r.id === ref)?.name?.toString() || "Не выбрано";
  if (kind === "appointments")
    return `${lookup("people", row.person_id)} → ${lookup("positions", row.position_id)}`;
  if (kind === "responsibilities")
    return `${lookup("positions", row.position_id)} → ${lookup("functions", row.function_id)}`;
  if (kind === "goal_links")
    return `${lookup("goals", row.source_id)} → ${lookup("goals", row.target_id)}`;
  if (kind === "metric_links")
    return `${lookup("metrics", row.metric_id)} → ${lookup("goals", row.goal_id)}`;
  if (kind === "metric_plans" || kind === "observations")
    return `${lookup("metrics", row.metric_id)} · ${str(row, "period")}`;
  return "Новая запись";
}
