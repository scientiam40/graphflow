const id = () => crypto.randomUUID().replaceAll("-", "");
export const NOTATIONS: Record<string, string> = {
  bpmn: "BPMN 2.0",
  idef0: "IDEF0",
  flowchart: "Блок схема",
  crossfunctional: "Межфункциональная схема",
  epc: "EPC",
};
export type DiagramNode = {
  id: string;
  type: string;
  position: { x: number; y: number };
  data: { label: string; kind: string; lane?: string; description?: string };
};
export type DiagramEdge = {
  id: string;
  source: string;
  target: string;
  label?: string;
  sourceHandle?: string;
  targetHandle?: string;
  data?: { relation: string };
};
export type DiagramGraph = {
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  lanes?: string[];
};
export const SYMBOLS: Record<string, Record<string, string>> = {
  flowchart: {
    start: "Начало",
    activity: "Действие",
    decision: "Условие",
    document: "Документ",
    end: "Конец",
  },
  crossfunctional: {
    start: "Начало",
    activity: "Действие",
    decision: "Условие",
    document: "Документ",
    end: "Конец",
  },
  idef0: { function: "Функция", interface: "Внешний поток" },
  epc: {
    event: "Событие",
    function: "Функция",
    and: "И",
    or: "ИЛИ",
    xor: "Исключающее ИЛИ",
  },
};
const escape = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
export function draftGraph(text: string, notation: string): DiagramGraph {
  const lines = text
    .split(/\n+|\s*→\s*|;\s*|\.\s+(?=[А-ЯA-Z])/)
    .map((x) => x.trim().replace(/^\d+[.)]\s*/, ""))
    .filter(Boolean);
  if (!lines.length)
    throw new Error("Опишите действия процесса, каждое с новой строки.");
  if (lines.length > 60)
    throw new Error(
      "Для одного черновика укажите не более 60 шагов. Остальное можно добавить в редакторе.",
    );
  const nodes: DiagramNode[] = [];
  const edges: DiagramEdge[] = [];
  const lanes: string[] = [];
  let last = "";
  function add(label: string, kind: string, lane = "", y = 160) {
    const node: DiagramNode = {
      id: "node_" + id(),
      type: "studio",
      position: { x: nodes.length * 220 + 80, y },
      data: { label, kind, lane },
    };
    if (lane && !lanes.includes(lane)) lanes.push(lane);
    if (last)
      edges.push({
        id: "edge_" + id(),
        source: last,
        target: node.id,
        data: { relation: "input" },
      });
    nodes.push(node);
    last = node.id;
    return node;
  }
  if (notation !== "idef0")
    add("Начало", notation === "epc" ? "event" : "start");
  for (const line of lines) {
    const role = line.match(/^\[([^\]]+)\]\s*(.+)$/);
    const label = role ? role[2] : line;
    const lane = role?.[1] || "Участник";
    const branches = label.match(
      /^если\s+(.+?)\s*\|\s*да:\s*(.+?)\s*\|\s*нет:\s*(.+)$/i,
    );
    if (branches && notation !== "idef0" && notation !== "epc") {
      const decision = add(branches[1], "decision", lane);
      const x = decision.position.x + 220;
      const yes = add(branches[2], "activity", lane, 60);
      yes.position.x = x;
      edges[edges.length - 1].label = "Да";
      last = decision.id;
      const no = add(branches[3], "activity", lane, 280);
      no.position.x = x;
      edges[edges.length - 1].label = "Нет";
      const join = add("Объединить ветви", "decision", lane, 160);
      join.position.x = x + 220;
      edges.push({ id: "edge_" + id(), source: yes.id, target: join.id });
    } else {
      add(
        label,
        notation === "idef0" || notation === "epc" ? "function" : "activity",
        lane,
      );
      if (notation === "epc") add(`Выполнено: ${label}`, "event", lane);
    }
  }
  if (notation !== "idef0" && notation !== "epc")
    add("Конец", "end", nodes[nodes.length - 1]?.data.lane || "");
  if (notation === "crossfunctional") {
    nodes.forEach((n) => {
      n.data.lane ||= lanes[0] || "Участник";
      n.position.y = Math.max(0, lanes.indexOf(n.data.lane)) * 200 + 70;
    });
  }
  return { nodes, edges, lanes };
}
export function bpmnFromGraph(graph: DiagramGraph, title: string): string {
  const laneNames = graph.lanes && graph.lanes.length > 1 ? graph.lanes : [];
  const laneIds = laneNames.map(() => "Lane_" + id());
  if (laneNames.length)
    graph = {
      ...graph,
      nodes: graph.nodes.map((n) => ({
        ...n,
        position: {
          ...n.position,
          y:
            40 +
            Math.max(0, laneNames.indexOf(n.data.lane || laneNames[0])) * 260 +
            n.position.y * 0.45,
        },
      })),
    };
  const laneXml = laneNames.length
    ? `<bpmn:laneSet id="LaneSet_${id()}">${laneNames
        .map(
          (name, i) =>
            `<bpmn:lane id="${laneIds[i]}" name="${escape(name)}">${graph.nodes
              .filter((n) => (n.data.lane || laneNames[0]) === name)
              .map((n) => `<bpmn:flowNodeRef>${n.id}</bpmn:flowNodeRef>`)
              .join("")}</bpmn:lane>`,
        )
        .join("")}</bpmn:laneSet>`
    : "";
  const laneWidth = Math.max(
    800,
    ...graph.nodes.map((n) => n.position.x + 250),
  );
  const laneShapes = laneNames
    .map(
      (_, i) =>
        `<bpmndi:BPMNShape id="DI_${laneIds[i]}" bpmnElement="${laneIds[i]}" isHorizontal="true"><dc:Bounds x="0" y="${40 + i * 260}" width="${laneWidth}" height="260"/></bpmndi:BPMNShape>`,
    )
    .join("");
  const processId = "Process_" + id();
  const tags: Record<string, string> = {
    start: "startEvent",
    end: "endEvent",
    decision: "exclusiveGateway",
    activity: "task",
  };
  const sizes = (n: DiagramNode) =>
    n.data.kind === "start" || n.data.kind === "end"
      ? [36, 36]
      : n.data.kind === "decision"
        ? [50, 50]
        : [150, 80];
  const shapeById = new Map(graph.nodes.map((n) => [n.id, n]));
  const elements = graph.nodes
    .map(
      (n) =>
        `<bpmn:${tags[n.data.kind] || "task"} id="${n.id}" name="${escape(n.data.label)}"/>`,
    )
    .join("");
  const flows = graph.edges
    .map(
      (e) =>
        `<bpmn:sequenceFlow id="${e.id}" sourceRef="${e.source}" targetRef="${e.target}"${e.label ? ` name="${escape(e.label)}"` : ""}/>`,
    )
    .join("");
  const shapes = graph.nodes
    .map((n) => {
      const [w, h] = sizes(n);
      return `<bpmndi:BPMNShape id="DI_${n.id}" bpmnElement="${n.id}"><dc:Bounds x="${n.position.x}" y="${n.position.y}" width="${w}" height="${h}"/></bpmndi:BPMNShape>`;
    })
    .join("");
  const paths = graph.edges
    .map((e) => {
      const a = shapeById.get(e.source)!;
      const b = shapeById.get(e.target)!;
      const [w, h] = sizes(a);
      const [, bh] = sizes(b);
      const sx = a.position.x + w,
        sy = a.position.y + h / 2,
        tx = b.position.x,
        ty = b.position.y + bh / 2,
        mx = (sx + tx) / 2;
      const points =
        sy === ty
          ? [
              [sx, sy],
              [tx, ty],
            ]
          : [
              [sx, sy],
              [mx, sy],
              [mx, ty],
              [tx, ty],
            ];
      return `<bpmndi:BPMNEdge id="DI_${e.id}" bpmnElement="${e.id}">${points.map(([x, y]) => `<di:waypoint x="${x}" y="${y}"/>`).join("")}</bpmndi:BPMNEdge>`;
    })
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?><bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:bpmndi="http://www.omg.org/spec/BPMN/20100524/DI" xmlns:dc="http://www.omg.org/spec/DD/20100524/DC" xmlns:di="http://www.omg.org/spec/DD/20100524/DI" id="Definitions_${id()}" targetNamespace="https://graphflow.local/bpmn"><bpmn:process id="${processId}" name="${escape(title)}" isExecutable="false">${laneXml}${elements}${flows}</bpmn:process><bpmndi:BPMNDiagram id="Diagram_${id()}"><bpmndi:BPMNPlane id="Plane_${id()}" bpmnElement="${processId}">${laneShapes}${shapes}${paths}</bpmndi:BPMNPlane></bpmndi:BPMNDiagram></bpmn:definitions>`;
}
export function emptyBpmn(title: string) {
  return bpmnFromGraph(
    {
      nodes: [
        {
          id: "Start_" + id(),
          type: "studio",
          position: { x: 200, y: 180 },
          data: { label: "Начало", kind: "start" },
        },
      ],
      edges: [],
    },
    title,
  );
}
export function graphIssues(graph: DiagramGraph, notation: string): string[] {
  const issues: string[] = [];
  const connected = new Set(graph.edges.flatMap((e) => [e.source, e.target]));
  if (graph.nodes.length > 1 && graph.nodes.some((n) => !connected.has(n.id)))
    issues.push("В схеме есть элементы без связей.");
  if (notation === "epc") {
    const byId = new Map(graph.nodes.map((n) => [n.id, n]));
    if (
      graph.edges.some((e) => {
        const a = byId.get(e.source)?.data.kind,
          b = byId.get(e.target)?.data.kind;
        return a === b && (a === "event" || a === "function");
      })
    )
      issues.push(
        "В EPC события и функции должны чередоваться. Между ветвями используйте логические соединители.",
      );
  }
  if (notation === "idef0" && graph.edges.some((e) => !e.label))
    issues.push("Подпишите потоки IDEF0: что передаётся между функциями.");
  return issues;
}
export function parseGraph(text: string, notation: string): DiagramGraph {
  const raw: unknown = JSON.parse(text);
  if (!raw || typeof raw !== "object")
    throw new Error("Файл не содержит схему");
  const value = raw as { nodes?: unknown; edges?: unknown; lanes?: unknown };
  if (
    !Array.isArray(value.nodes) ||
    !Array.isArray(value.edges) ||
    value.nodes.length > 300 ||
    value.edges.length > 800
  )
    throw new Error("Допустимо до 300 элементов и 800 связей");
  const ids = new Set<string>();
  const nodes: DiagramNode[] = value.nodes.map((entry: unknown) => {
    if (!entry || typeof entry !== "object")
      throw new Error("Некорректный элемент");
    const n = entry as {
      id?: unknown;
      position?: { x?: unknown; y?: unknown };
      data?: {
        kind?: unknown;
        label?: unknown;
        lane?: unknown;
        description?: unknown;
      };
    };
    if (
      typeof n.id !== "string" ||
      !n.id ||
      ids.has(n.id) ||
      typeof n.data?.kind !== "string" ||
      !SYMBOLS[notation]?.[n.data.kind]
    )
      throw new Error("Проверьте типы и идентификаторы элементов");
    if (
      typeof n.position?.x !== "number" ||
      typeof n.position.y !== "number" ||
      !Number.isFinite(n.position.x) ||
      !Number.isFinite(n.position.y)
    )
      throw new Error("Некорректные координаты элемента");
    ids.add(n.id);
    return {
      id: n.id,
      type: "studio",
      position: { x: n.position.x, y: n.position.y },
      data: {
        kind: n.data.kind,
        label: String(n.data.label || ""),
        lane: String(n.data.lane || ""),
        description: String(n.data.description || ""),
      },
    };
  });
  const edgeIds = new Set<string>();
  const edges: DiagramEdge[] = value.edges.map((entry: unknown) => {
    if (!entry || typeof entry !== "object")
      throw new Error("Некорректная связь");
    const e = entry as {
      id?: unknown;
      source?: unknown;
      target?: unknown;
      label?: unknown;
      sourceHandle?: unknown;
      targetHandle?: unknown;
      data?: { relation?: unknown };
    };
    if (
      typeof e.id !== "string" ||
      !e.id ||
      edgeIds.has(e.id) ||
      typeof e.source !== "string" ||
      typeof e.target !== "string" ||
      !ids.has(e.source) ||
      !ids.has(e.target)
    )
      throw new Error(
        "Связь ссылается на отсутствующий элемент или повторяется",
      );
    edgeIds.add(e.id);
    const relation = String(e.data?.relation || "input");
    if (
      notation === "idef0" &&
      !["input", "output", "control", "mechanism"].includes(relation)
    )
      throw new Error("Неизвестный тип потока IDEF0");
    return {
      id: e.id,
      source: e.source,
      target: e.target,
      label: String(e.label || ""),
      sourceHandle: "right",
      targetHandle: ["top", "bottom", "left"].includes(String(e.targetHandle))
        ? String(e.targetHandle)
        : "left",
      data: { relation },
    };
  });
  const lanes = Array.isArray(value.lanes)
    ? [
        ...new Set(
          value.lanes
            .filter((v): v is string => typeof v === "string" && !!v.trim())
            .map((v) => v.trim()),
        ),
      ]
    : [];
  if (lanes.length > 30)
    throw new Error("Для одной схемы доступно до 30 дорожек");
  return {
    nodes,
    edges,
    lanes:
      notation === "crossfunctional" && !lanes.length ? ["Участник"] : lanes,
  };
}
export function arrangeGraph(graph: DiagramGraph): DiagramGraph {
  const levels = new Map(graph.nodes.map((n) => [n.id, 0]));
  const incoming = new Map(graph.nodes.map((n) => [n.id, 0]));
  graph.edges.forEach((e) =>
    incoming.set(e.target, (incoming.get(e.target) || 0) + 1),
  );
  const queue = graph.nodes.filter((n) => !incoming.get(n.id)).map((n) => n.id);
  const visited = new Set<string>();
  while (queue.length) {
    const current = queue.shift()!;
    if (visited.has(current)) continue;
    visited.add(current);
    graph.edges
      .filter((e) => e.source === current)
      .forEach((e) => {
        levels.set(
          e.target,
          Math.max(levels.get(e.target) || 0, (levels.get(current) || 0) + 1),
        );
        incoming.set(e.target, (incoming.get(e.target) || 0) - 1);
        if (!incoming.get(e.target)) queue.push(e.target);
      });
  }
  const slots = new Map<string, number>();
  let cyclic = 0;
  return {
    ...graph,
    nodes: graph.nodes.map((n) => {
      const lane = graph.lanes?.indexOf(n.data.lane || graph.lanes[0]) ?? -1;
      const level = visited.has(n.id) ? levels.get(n.id)! : cyclic++;
      const key = `${lane}:${level}`,
        slot = slots.get(key) || 0;
      slots.set(key, slot + 1);
      return {
        ...n,
        position: {
          x: 80 + level * 240,
          y: 70 + Math.max(0, lane) * 200 + slot * 120,
        },
      };
    }),
  };
}
export function bpmnIssues(xml: string): string[] {
  // This checks authored structure, not executable semantics or the full standard.
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.querySelector("parsererror"))
    return ["Не удалось прочитать BPMN XML."];
  const ns = "http://www.omg.org/spec/BPMN/20100524/MODEL";
  const all = Array.from(doc.getElementsByTagNameNS(ns, "*"));
  const flows = all.filter((e) => e.localName === "sequenceFlow");
  const issues: string[] = [];
  for (const process of all.filter((e) => e.localName === "process")) {
    const children = Array.from(process.children);
    if (!children.some((e) => e.localName === "startEvent"))
      issues.push(
        `Процесс «${process.getAttribute("name") || process.id}»: не указано начальное событие.`,
      );
    if (!children.some((e) => e.localName === "endEvent"))
      issues.push(
        `Процесс «${process.getAttribute("name") || process.id}»: не указано конечное событие.`,
      );
  }
  all
    .filter((e) =>
      /Task$|^task$|Gateway$|Event$|^subProcess$/.test(e.localName),
    )
    .forEach((e) => {
      const outgoing = flows.filter(
          (f) => f.getAttribute("sourceRef") === e.id,
        ),
        incoming = flows.filter((f) => f.getAttribute("targetRef") === e.id);
      const name = e.getAttribute("name") || e.id;
      if (
        e.localName !== "startEvent" &&
        e.localName !== "boundaryEvent" &&
        !incoming.length
      )
        issues.push(`«${name}»: нет входящего перехода.`);
      if (e.localName !== "endEvent" && !outgoing.length)
        issues.push(`«${name}»: нет исходящего перехода.`);
      if (
        e.localName === "exclusiveGateway" &&
        outgoing.length > 1 &&
        outgoing.some(
          (f) =>
            !f.getAttribute("name") &&
            !f.getElementsByTagNameNS(ns, "conditionExpression").length &&
            e.getAttribute("default") !== f.id,
        )
      )
        issues.push(
          `«${name}»: подпишите условия ветвей или укажите переход по умолчанию.`,
        );
    });
  return issues;
}
