import {useEffect, useState} from "react";

type Status = {mode: string; module719: boolean; graph: boolean};

export function SystemStatus({compact = false}: {compact?: boolean}) {
  const [status, setStatus] = useState<Status | null>(null);
  const [failed, setFailed] = useState(false);
  const [revision, refresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const check = async () => {
      try {
        const response = await fetch("/api/ssp/system-status", {signal: controller.signal});
        if (!response.ok) throw new Error();
        const value: Status = await response.json();
        if (!controller.signal.aborted) {setStatus(value); setFailed(false);}
      } catch {
        if (!controller.signal.aborted) setFailed(true);
      }
    };
    void check();
    const timer = window.setInterval(() => void check(), 60000);
    return () => {controller.abort(); window.clearInterval(timer);};
  }, [revision]);
  if (!status && !failed) return null;
  if (!failed && status?.module719 && status.graph && status.mode !== "demo") return null;
  return <aside className="system-status" aria-label="Состояние системы">
    <details open={compact ? undefined : true}><summary>Состояние системы{status?.mode === "demo" ? " · демо" : ""}</summary><div role="status">
      <strong>{failed ? "Не удалось проверить состояние системы" : status?.mode === "demo" ? "Демонстрационный режим" : "Состояние модулей"}</strong>
      <p>{failed ? "Повторите проверку соединения." : !status?.module719
        ? "Модуль 719 недоступен. Работа в ССП сохраняется; повторите проверку после запуска модуля."
        : !status.graph ? "Карточки продукции и формы документов доступны. Публикация графовых схем временно недоступна."
        : "Вы работаете с отдельной локальной базой. Изменения сохраняются между запусками."}</p>
      {!failed && status?.mode === "demo" && <p>Изменения сохраняются локально. Проверка загруженных файлов требует полного стенда; до проверки файлы остаются в карантине.</p>}
    </div>
    <button type="button" onClick={() => refresh(v => v + 1)}>Проверить снова</button>
    </details>
  </aside>;
}
