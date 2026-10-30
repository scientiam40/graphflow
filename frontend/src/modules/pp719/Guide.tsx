import { useState } from "react";
import { Button, Modal } from "@gravity-ui/uikit";

const steps = [
  [
    "Постройте маршрут",
    "Создайте дело и процесс заявки. Настройте этапы и требования для вашей продукции или примените шаблон организации.",
  ],
  [
    "Назначьте работы и соберите доказательства",
    "Укажите исполнителей, сроки и предпосылки. Привяжите к требованиям конкретные версии документов и подтверждающие фрагменты.",
  ],
  [
    "Проверьте результат и зафиксируйте комплект",
    "Устраните блокировки, подтвердите результаты работ, подготовьте документы по шаблонам и сохраните точную версию комплекта. После подачи регистрируйте внешние события и замечания.",
  ],
];

export function QuickStart({ onHelp }: { onHelp: () => void }) {
  const [hidden, setHidden] = useState(() => {
    try {
      return localStorage.getItem("graphflow-guide-v2") === "hidden";
    } catch {
      return false;
    }
  });
  if (hidden) return null;
  return (
    <section className="quick-start" aria-labelledby="start-title">
      <div className="guide-heading">
        <div>
          <span className="eyebrow">С ЧЕГО НАЧАТЬ</span>
          <h2 id="start-title">Начните с трёх шагов</h2>
        </div>
        <Button
          view="flat"
          aria-label="Скрыть подсказку"
          onClick={() => {
            setHidden(true);
            try {
              localStorage.setItem("graphflow-guide-v2", "hidden");
            } catch {}
          }}
        >
          Скрыть
        </Button>
      </div>
      <ol>
        {steps.map(([title, description], i) => (
          <li key={title}>
            <span className="step-number">{i + 1}</span>
            <div>
              <h3>{title}</h3>
              <p>{description}</p>
            </div>
          </li>
        ))}
      </ol>
      <Button view="flat" onClick={onHelp}>
        Подробнее о работе в системе →
      </Button>
    </section>
  );
}

export function Guide({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  return (
    <Modal container={window.document.querySelector<HTMLElement>(".pp719-module") || undefined} open={open} onClose={onClose} aria-labelledby="guide-title">
      <section className="guide-modal">
        <span className="eyebrow">КОРОТКОЕ ЗНАКОМСТВО</span>
        <h2 id="guide-title">Как работать в Граффлоу</h2>
        <p className="guide-lead">
          Здесь вы управляете процессом заявки, видите зависимости и блокировки
          и сохраняете историю подготовки комплекта.
        </p>
        <ol>
          {steps.map(([title, description], i) => (
            <li key={title}>
              <span className="step-number">{i + 1}</span>
              <div>
                <h3>{title}</h3>
                <p>{description}</p>
              </div>
            </li>
          ))}
        </ol>
        <div className="guide-facts">
          <h3>Что важно знать</h3>
          <p>
            <strong>Доступ.</strong> Вы видите только назначенные вам дела.
            Наблюдатель может просматривать документы; исполнитель — добавлять
            их; координатор — создавать опись и обновлять схему.
          </p>
          <p>
            <strong>Связи.</strong> Изменения дела передаются в редактор
            автоматически. Сохранённые пометки, расположение узлов, группы и
            представления переносятся при обновлении схемы. Если граф изменился
            во время работы, откройте редактор заново.
          </p>
          <p>
            <strong>Версии.</strong> Загружайте исправления через «Загрузить
            новую версию». Старые файлы сохраняются; актуальной становится
            последняя версия, прошедшая проверку безопасности.
          </p>
          <p>
            <strong>Администрирование.</strong> Администратор организации
            приглашает коллег и выдаёт права на создание дел. Координатор
            назначает участников и их роли во вкладке «Участники». Во вкладке
            «Обработка» видны фоновые задания и ошибки.
          </p>
          <p>
            <strong>Опись.</strong> Это внутренний список файлов. Система пока
            не проверяет требования ПП №719, не определяет комплектность и не
            подаёт заявление в ГИСП.
          </p>
        </div>
        <Button view="action" size="l" onClick={onClose}>
          Понятно, начнём
        </Button>
      </section>
    </Modal>
  );
}
