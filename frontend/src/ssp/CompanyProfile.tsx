import { type Data } from "./model";
import "./consulting.css";

export function CompanyProfile({data, onOpen}: {data: Data; onOpen: (page: string) => void}) {
  const blocks = [
    {title: "Бизнес", text: `Продукты: ${data.products.length}`, missing: !data.products.length, page: "company", action: "Добавьте продукты в реестре ниже"},
    {title: "Организация", text: `Подразделения: ${data.units.length} · Должности: ${data.positions.length} · Сотрудники: ${data.people.length}`, missing: !data.units.length || !data.positions.length || !data.people.length, page: "company", action: "Заполните структуру и назначения в реестрах ниже"},
    {title: "Деятельность", text: `Процессы: ${data.processes.length} · Без владельца: ${data.processes.filter(p => !p.owner_id).length}`, missing: !data.processes.length || data.processes.some(p => !p.owner_id), page: "processes", action: "Открыть процессы"},
    {title: "Стратегия", text: `Цели: ${data.goals.length} · Показатели: ${data.metrics.length}`, missing: !data.goals.length || !data.metrics.length, page: "strategy", action: "Открыть цели и показатели"},
  ];
  return <section className="panel access-panel">
    <h2>Цифровой профиль организации</h2>
    <p className="muted">Общая картина по данным текущего проекта. Наличие записей показывает заполненность модели; достоверность и актуальность сведений проверяются отдельно.</p>
    <div className="company-profile-grid">{blocks.map(block => <article key={block.title}>
      <h3>{block.title}</h3><p>{block.text}</p>
      <span>{block.missing ? "Требует дополнения" : "Сведения внесены"}</span>
      {block.page === "company" ? <p className="muted">{block.action}</p>
        : <button className="secondary small" onClick={() => onOpen(block.page)}>{block.action}</button>}
    </article>)}</div>
    <p className="muted">Подтверждённых фактов: {data.facts.filter(f => f.confirmed).length}. Сводка относится к выбранному проекту компании.</p>
    <button className="secondary" onClick={() => onOpen("consulting")}>Перейти к задаче консалтингового проекта</button>
    <button className="secondary" onClick={() => onOpen("organization")}>Открыть общий профиль организации</button>
  </section>;
}
