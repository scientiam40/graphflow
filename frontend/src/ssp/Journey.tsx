import { type Data } from "./model";
import "./journey.css";

export function Journey({
  data,
  onOpen,
  onCreate,
}: {
  data: Data;
  onOpen: (page: string) => void;
  onCreate?: () => void;
}) {
  const steps = [
    {
      page: "company",
      action: "Открыть компанию",
      title: "Добавьте сведения о компании",
      text: "Укажите продукты, подразделения, должности и сотрудников.",
      done: data.units.length > 0 && data.products.length > 0,
      detail: `Подразделения: ${data.units.length} · Продукты: ${data.products.length}`,
    },
    {
      page: "processes",
      action: "Открыть процессы",
      title: "Опишите процессы",
      text: "Добавьте шаги процесса, ответственных и условия переходов.",
      done: data.process_steps.some((s) => !s.scenario_id),
      detail: `Процессы: ${data.processes.length} · Шаги: ${data.process_steps.filter((s) => !s.scenario_id).length}`,
    },
    {
      page: "strategy",
      action: "Открыть цели и показатели",
      title: "Настройте цели и показатели",
      text: "Укажите плановые значения и добавьте фактические данные по периодам.",
      done: data.goals.length > 0 && data.observations.length > 0,
      detail: `Цели: ${data.goals.length} · Показатели: ${data.metrics.length}`,
    },
    {
      page: data.actions.some((a) => a.scenario_id) ? "actions" : "processes",
      action: data.actions.some((a) => a.scenario_id)
        ? "Открыть план действий"
        : "Открыть процессы",
      title: data.actions.some((a) => a.scenario_id)
        ? "Проверьте план действий"
        : "Составьте план действий",
      text: data.actions.some((a) => a.scenario_id)
        ? "Назначьте ответственных и сроки. Обновляйте статус задач по мере выполнения."
        : "Сравните текущую и целевую схемы процесса. Добавьте изменения в план действий.",
      done: data.actions.some((a) => a.scenario_id),
      detail: `Действий в плане: ${data.actions.filter((a) => a.status !== "done").length}`,
    },
  ];
  const next = steps.find((s) => !s.done) || steps[3];
  const example = data.company.description.includes("Демонстрационный кейс");
  return (
    <div className="journey">
      {example && (
        <div className="journey-sample">
          <span>Демонстрационные данные</span>
          <p>
            Этот пример содержит учебные данные. Создайте компанию, чтобы
            добавить свои сведения.
          </p>
          {onCreate && (
            <button className="secondary small" onClick={onCreate}>
              Создать проект
            </button>
          )}
        </div>
      )}
      <section className="journey-hero">
        <div>
          <span className="eyebrow">СЛЕДУЮЩИЙ ШАГ</span>
          <h2>{next.title}</h2>
          <p>{next.text}</p>
          <button className="primary" onClick={() => onOpen(next.page)}>
            {next.action}
          </button>
        </div>
        <div className="journey-path" aria-hidden="true">
          <span>Компания</span>
          <i>→</i>
          <span>Процессы</span>
          <i>→</i>
          <span>Цели и показатели</span>
          <i>→</i>
          <strong>План действий</strong>
        </div>
      </section>
      <div className="journey-caption">
        <h2>Порядок работы</h2>
        <p>
          Заполните сведения о компании, опишите процессы и настройте цели.
          Затем составьте план действий.
        </p>
      </div>
      <div className="journey-steps">
        {steps.map((step, index) => (
          <button
            key={index}
            className={"journey-step " + (step === next ? "next" : "")}
            onClick={() => onOpen(step.page)}
          >
            <span className="journey-number">
              {String(index + 1).padStart(2, "0")}
            </span>
            <h3>{step.title}</h3>
            <p>{step.text}</p>
            <small>{step.detail}</small>
            <span className="journey-step-action">{step.action}</span>
          </button>
        ))}
      </div>
      <section className="journey-help">
        <div>
          <h3>Документы компании</h3>
          <p>
            Загрузите положения о подразделениях, инструкции и описание
            продукции. Добавьте подтверждённые сведения из документов.
          </p>
        </div>
        <button className="secondary" onClick={() => onOpen("documents")}>
          Открыть документы
        </button>
      </section>
      <div className="journey-shortcuts">
        <button onClick={() => onOpen("dashboard")}>Сводка показателей</button>
        <button onClick={() => onOpen("reports")}>Открыть отчёты</button>
        <button onClick={() => onOpen("diagnostics")}>Проверить данные</button>
      </div>
    </div>
  );
}
