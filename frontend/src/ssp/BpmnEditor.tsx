import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import Modeler from "bpmn-js/lib/Modeler";
import Viewer from "bpmn-js/lib/NavigatedViewer";
import "bpmn-js/dist/assets/diagram-js.css";
import "bpmn-js/dist/assets/bpmn-js.css";
import "bpmn-js/dist/assets/bpmn-font/css/bpmn.css";

const TRANSLATIONS: Record<string, string> = {
  "Activate hand tool": "Перемещение схемы",
  "Activate lasso tool": "Выделение области",
  "Activate create/remove space tool": "Добавить или убрать пространство",
  "Activate global connect tool": "Соединить элементы",
  "Create start event": "Начальное событие",
  "Create intermediate/boundary event": "Промежуточное или граничное событие",
  "Create end event": "Конечное событие",
  "Create gateway": "Шлюз",
  "Create task": "Задача",
  "Create expanded sub-process": "Развёрнутый подпроцесс",
  "Create data object reference": "Объект данных",
  "Create data store reference": "Хранилище данных",
  "Create pool/participant": "Пул участника",
  "Create group": "Группа",
  Remove: "Удалить",
  "Change element": "Изменить тип элемента",
  "Append task": "Добавить задачу",
  "Append end event": "Добавить конечное событие",
  "Append gateway": "Добавить шлюз",
  "Connect to other element": "Соединить с элементом",
  Task: "Задача",
  "User Task": "Пользовательская задача",
  "Service Task": "Сервисная задача",
  "Manual Task": "Ручная задача",
  "Send Task": "Отправка сообщения",
  "Receive Task": "Получение сообщения",
  "Script Task": "Сценарий",
  "Business Rule Task": "Бизнес правило",
};
function translate(template: string, values: Record<string, string> = {}) {
  let result = TRANSLATIONS[template] || template;
  Object.entries(values).forEach(([key, value]) => {
    result = result.replaceAll(`{${key}}`, value);
  });
  return result;
}
type Element = {
  id: string;
  type: string;
  businessObject: {
    name?: string;
    documentation?: { text: string }[];
    conditionExpression?: { body: string };
    eventDefinitions?: {
      $type: string;
      timeDate?: { body: string };
      timeDuration?: { body: string };
      timeCycle?: { body: string };
    }[];
  };
};
type Canvas = { zoom: (value: string | number) => void };
type Modeling = {
  updateModdleProperties: (
    element: Element,
    target: unknown,
    values: Record<string, unknown>,
  ) => void;
  updateProperties: (
    element: Element,
    properties: Record<string, unknown>,
  ) => void;
};
type Factory = {
  create: (type: string, attrs: Record<string, unknown>) => unknown;
};
export type BpmnHandle = {
  xml: () => Promise<string>;
  svg: () => Promise<string>;
  load: (xml: string) => Promise<void>;
  fit: () => void;
  undo: () => void;
  redo: () => void;
};
export const BpmnEditor = forwardRef<
  BpmnHandle,
  {
    xml: string;
    readOnly: boolean;
    onDirty: () => void;
    onError: (message: string) => void;
  }
>(function BpmnEditor(props, ref) {
  const host = useRef<HTMLDivElement>(null);
  const engine = useRef<Modeler | Viewer | null>(null);
  const callbacks = useRef(props);
  callbacks.current = props;
  const importing = useRef(true);
  const [selected, setSelected] = useState<Element | null>(null);
  const [label, setLabel] = useState("");
  const [description, setDescription] = useState("");
  const [condition, setCondition] = useState("");
  const [timerType, setTimerType] = useState("timeDuration");
  const [timerValue, setTimerValue] = useState("");
  const [warning, setWarning] = useState("");
  async function load(xml: string) {
    if (!engine.current) throw new Error("Редактор ещё загружается");
    const active = engine.current;
    const previous = (
      await active.saveXML({ format: true }).catch(() => ({ xml: "" }))
    ).xml;
    importing.current = true;
    try {
      const result = await engine.current.importXML(xml);
      engine.current.get<Canvas>("canvas").zoom("fit-viewport");
      setSelected(null);
      setWarning(
        result.warnings?.length
          ? `Предупреждения импорта: ${result.warnings.map((w) => String(w)).join("; ")}`
          : "",
      );
    } catch (error) {
      if (previous) await active.importXML(previous).catch(() => undefined);
      throw error;
    } finally {
      importing.current = false;
    }
  }
  useEffect(() => {
    if (!host.current) return;
    const modeler = props.readOnly
      ? new Viewer({ container: host.current })
      : new Modeler({
          container: host.current,
          additionalModules: [{ translate: ["value", translate] }],
        });
    engine.current = modeler;
    modeler.on("commandStack.changed", () => {
      if (!importing.current) callbacks.current.onDirty();
    });
    modeler.on("selection.changed", (event: { newSelection: Element[] }) => {
      const el = event.newSelection[0] || null;
      setSelected(el);
      setLabel(el?.businessObject.name || "");
      setDescription(
        el?.businessObject.documentation?.map((x) => x.text).join("\n") || "",
      );
      setCondition(el?.businessObject.conditionExpression?.body || "");
      const timer = el?.businessObject.eventDefinitions?.find(
        (d) => d.$type === "bpmn:TimerEventDefinition",
      );
      setTimerType(
        timer?.timeDate
          ? "timeDate"
          : timer?.timeCycle
            ? "timeCycle"
            : "timeDuration",
      );
      setTimerValue(
        timer?.timeDate?.body ||
          timer?.timeCycle?.body ||
          timer?.timeDuration?.body ||
          "",
      );
    });
    void load(props.xml).catch((e) => callbacks.current.onError(e.message));
    return () => {
      modeler.destroy();
      engine.current = null;
    };
  }, [props.readOnly]);
  useImperativeHandle(ref, () => ({
    xml: async () => {
      if (!engine.current) throw new Error("Редактор ещё загружается");
      return (await engine.current.saveXML({ format: true })).xml || "";
    },
    svg: async () => {
      if (!engine.current) throw new Error("Редактор ещё загружается");
      return (await engine.current.saveSVG()).svg;
    },
    load,
    fit: () => engine.current?.get<Canvas>("canvas").zoom("fit-viewport"),
    undo: () =>
      engine.current?.get<{ undo: () => void }>("commandStack").undo(),
    redo: () =>
      engine.current?.get<{ redo: () => void }>("commandStack").redo(),
  }));
  function apply() {
    if (!selected || props.readOnly || !engine.current) return;
    const factory = engine.current.get<Factory>("bpmnFactory");
    const values: Record<string, unknown> = {
      name: label,
      documentation: description
        ? [factory.create("bpmn:Documentation", { text: description })]
        : [],
    };
    if (selected.type === "bpmn:SequenceFlow")
      values.conditionExpression = condition
        ? factory.create("bpmn:FormalExpression", { body: condition })
        : undefined;
    engine.current.get<Modeling>("modeling").updateProperties(selected, values);
    const timer = selected.businessObject.eventDefinitions?.find(
      (d) => d.$type === "bpmn:TimerEventDefinition",
    );
    if (timer)
      engine.current
        .get<Modeling>("modeling")
        .updateModdleProperties(selected, timer, {
          timeDate: undefined,
          timeDuration: undefined,
          timeCycle: undefined,
          [timerType]: timerValue
            ? factory.create("bpmn:FormalExpression", { body: timerValue })
            : undefined,
        });
  }
  return (
    <div className="bpmn-workarea">
      <div
        ref={host}
        className="bpmn-canvas"
        aria-label="Редактор схемы BPMN"
      />
      {warning && (
        <p className="studio-warning" role="alert">
          {warning}
        </p>
      )}
      {selected && !props.readOnly && (
        <aside className="studio-properties">
          <div className="inline-heading">
            <h3>Свойства элемента</h3>
            <button
              className="icon-button"
              aria-label="Закрыть свойства"
              onClick={() => setSelected(null)}
            >
              ×
            </button>
          </div>
          <small>{selected.type.replace("bpmn:", "")}</small>
          <label>
            Название
            <input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              onBlur={apply}
            />
          </label>
          <label>
            Описание
            <textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              onBlur={apply}
              rows={4}
            />
          </label>
          {selected.type === "bpmn:SequenceFlow" && (
            <label>
              Условие перехода
              <textarea
                value={condition}
                onChange={(e) => setCondition(e.target.value)}
                onBlur={apply}
              />
            </label>
          )}
          {selected.businessObject.eventDefinitions?.some(
            (d) => d.$type === "bpmn:TimerEventDefinition",
          ) && (
            <>
              <label>
                Тип таймера
                <select
                  value={timerType}
                  onChange={(e) => setTimerType(e.target.value)}
                  onBlur={apply}
                >
                  <option value="timeDuration">Длительность ISO 8601</option>
                  <option value="timeDate">Дата и время</option>
                  <option value="timeCycle">Цикл ISO 8601</option>
                </select>
              </label>
              <label>
                Значение таймера
                <input
                  value={timerValue}
                  onChange={(e) => setTimerValue(e.target.value)}
                  onBlur={apply}
                  placeholder={
                    timerType === "timeDuration"
                      ? "PT24H"
                      : timerType === "timeCycle"
                        ? "R3/PT24H"
                        : "2026-11-01T09:00:00+03:00"
                  }
                />
              </label>
            </>
          )}
          <p className="muted">
            Тип элемента и события меняются через меню рядом с фигурой. Двойной
            щелчок меняет подпись.
          </p>
        </aside>
      )}
    </div>
  );
});
