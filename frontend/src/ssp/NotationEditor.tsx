import { useEffect, useRef, useState } from "react";
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  Handle,
  Position,
  MarkerType,
  type ReactFlowInstance,
  type NodeProps,
  type Node,
  type Connection,
} from "@xyflow/react";
import { id } from "./model";
import {
  SYMBOLS,
  graphIssues,
  arrangeGraph,
  type DiagramGraph,
  type DiagramNode,
} from "./diagramDraft";
function Shape({ data, isConnectable }: NodeProps) {
  return (
    <div className={`notation-shape shape-${data.kind}`}>
      <Handle
        id="left"
        type="target"
        position={Position.Left}
        isConnectable={isConnectable}
      />
      <Handle
        id="right"
        type="source"
        position={Position.Right}
        isConnectable={isConnectable}
      />
      <Handle
        id="top"
        type="target"
        position={Position.Top}
        isConnectable={isConnectable}
      />
      <Handle
        id="bottom"
        type="target"
        position={Position.Bottom}
        isConnectable={isConnectable}
      />
      <span>{String(data.label || "Без названия")}</span>
      {data.kind === "function" && <small>{String(data.code || "")}</small>}
    </div>
  );
}
function LaneNode({ data }: NodeProps) {
  return <strong>{String(data.label)}</strong>;
}
const nodeTypes = { studio: Shape, lane: LaneNode };
export function NotationEditor({
  notation,
  graph,
  onChange: commit,
  readOnly,
}: {
  notation: string;
  graph: DiagramGraph;
  onChange: (graph: DiagramGraph) => void;
  readOnly: boolean;
}) {
  const past = useRef<DiagramGraph[]>([]),
    future = useRef<DiagramGraph[]>([]);
  const last = useRef(0);
  const [, refresh] = useState(0);
  const canvas = useRef<Pick<ReactFlowInstance, "fitView"> | null>(null);
  function onChange(next: DiagramGraph) {
    if (JSON.stringify(next) === JSON.stringify(graph)) return;
    if (Date.now() - last.current > 400) {
      past.current.push(structuredClone(graph));
      if (past.current.length > 50) past.current.shift();
    }
    last.current = Date.now();
    future.current = [];
    commit(next);
    refresh((n) => n + 1);
  }
  function undo() {
    const previous = past.current.pop();
    if (previous) {
      future.current.push(structuredClone(graph));
      commit(previous);
      last.current = 0;
      refresh((n) => n + 1);
    }
  }
  function redo() {
    const next = future.current.pop();
    if (next) {
      past.current.push(structuredClone(graph));
      commit(next);
      last.current = 0;
      refresh((n) => n + 1);
    }
  }
  useEffect(() => {
    requestAnimationFrame(
      () => void canvas.current?.fitView({ padding: 0.15, duration: 200 }),
    );
  }, [graph.nodes.length]);
  const [laneName, setLaneName] = useState("");
  const [addingLane, setAddingLane] = useState(false);
  const [selected, setSelected] = useState("");
  const [edgeId, setEdgeId] = useState("");
  const node = graph.nodes.find((n) => n.id === selected);
  const edge = graph.edges.find((e) => e.id === edgeId);
  const [symbol, setSymbol] = useState(Object.keys(SYMBOLS[notation])[0]);
  function add() {
    const row: DiagramNode = {
      id: "node_" + id(),
      type: "studio",
      position: {
        x: 100 + (graph.nodes.length % 5) * 220,
        y: 80 + Math.floor(graph.nodes.length / 5) * 180,
      },
      data: {
        label: SYMBOLS[notation][symbol],
        kind: symbol,
        lane: graph.lanes?.[0],
      },
    };
    onChange({ ...graph, nodes: [...graph.nodes, row] });
    setSelected(row.id);
    setEdgeId("");
  }
  function update(data: Partial<DiagramNode["data"]>) {
    onChange({
      ...graph,
      nodes: graph.nodes.map((n) =>
        n.id === selected
          ? {
              ...n,
              data: { ...n.data, ...data },
              position: data.lane
                ? {
                    ...n.position,
                    y: (graph.lanes || []).indexOf(data.lane) * 200 + 70,
                  }
                : n.position,
            }
          : n,
      ),
    });
  }
  function connect(c: Connection) {
    if (!c.source || !c.target || c.source === c.target) return;
    const relation =
      c.targetHandle === "top"
        ? "control"
        : c.targetHandle === "bottom"
          ? "mechanism"
          : "input";
    onChange({
      ...graph,
      edges: [
        ...graph.edges,
        {
          id: "edge_" + id(),
          source: c.source,
          target: c.target,
          sourceHandle: c.sourceHandle || "right",
          targetHandle: c.targetHandle || "left",
          data: { relation },
        },
      ],
    });
  }
  const lanes =
    notation === "crossfunctional" ? graph.lanes || ["Участник"] : [];
  const width = Math.max(1200, ...graph.nodes.map((n) => n.position.x + 300));
  const backgrounds: Node[] = lanes.map((lane, i) => ({
    id: `lane-background-${i}`,
    type: "lane",
    position: { x: 0, y: i * 200 },
    data: { label: lane },
    style: {
      width,
      height: 195,
      background: "#fafafa",
      border: "1px solid #ddd",
      color: "#777",
      padding: 10,
    },
    draggable: false,
    selectable: false,
    zIndex: -1,
  }));
  return (
    <div>
      {addingLane && (
        <form
          className="studio-toolbar"
          onSubmit={(e) => {
            e.preventDefault();
            const value = laneName.trim();
            if (value && !lanes.includes(value)) {
              onChange({ ...graph, lanes: [...lanes, value] });
              setAddingLane(false);
              setLaneName("");
            }
          }}
        >
          <label>
            Название дорожки
            <input
              autoFocus
              value={laneName}
              onChange={(e) => setLaneName(e.target.value)}
              required
            />
          </label>
          <button className="primary small">Добавить</button>
          <button
            type="button"
            className="secondary small"
            onClick={() => setAddingLane(false)}
          >
            Отмена
          </button>
        </form>
      )}
      {!readOnly && (
        <div className="studio-toolbar">
          <button
            className="secondary small"
            disabled={!past.current.length}
            onClick={undo}
          >
            Отменить
          </button>
          <button
            className="secondary small"
            disabled={!future.current.length}
            onClick={redo}
          >
            Повторить
          </button>
          <button
            className="secondary small"
            disabled={!graph.nodes.length}
            onClick={() => {
              last.current = 0;
              onChange(arrangeGraph(graph));
              requestAnimationFrame(
                () =>
                  void canvas.current?.fitView({
                    padding: 0.15,
                    duration: 200,
                  }),
              );
            }}
          >
            Упорядочить
          </button>
          {node && (
            <button
              className="secondary small"
              onClick={() => {
                const copy = {
                  ...structuredClone(node),
                  id: "node_" + id(),
                  position: {
                    x: node.position.x + 30,
                    y: node.position.y + 30,
                  },
                };
                last.current = 0;
                onChange({ ...graph, nodes: [...graph.nodes, copy] });
                setSelected(copy.id);
              }}
            >
              Копировать фигуру
            </button>
          )}
          <select
            aria-label="Тип нового элемента"
            value={symbol}
            onChange={(e) => setSymbol(e.target.value)}
          >
            {Object.entries(SYMBOLS[notation]).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
          <button className="secondary small" onClick={add}>
            Добавить элемент
          </button>
          {notation === "crossfunctional" && (
            <button
              className="secondary small"
              onClick={() => setAddingLane(true)}
            >
              Добавить дорожку
            </button>
          )}
          <span className="muted">
            Соединяйте точки на фигурах. Выберите фигуру или стрелку для
            настройки.
          </span>
        </div>
      )}
      <div className="notation-workarea">
        <div className="notation-canvas">
          <ReactFlow
            onInit={(instance) => {
              canvas.current = instance;
            }}
            snapToGrid
            snapGrid={[20, 20]}
            nodes={[
              ...backgrounds,
              ...graph.nodes.map((n) => ({
                ...n,
                data: {
                  ...n.data,
                  code:
                    notation === "idef0"
                      ? `A${graph.nodes.indexOf(n) + 1}`
                      : "",
                },
              })),
            ]}
            edges={graph.edges.map((e) => ({
              ...e,
              type: "smoothstep",
              markerEnd: { type: MarkerType.ArrowClosed },
              label: e.label,
              style: { stroke: "#555" },
            }))}
            nodeTypes={nodeTypes}
            fitView
            nodesDraggable={!readOnly}
            nodesConnectable={!readOnly}
            deleteKeyCode={null}
            onNodesChange={(changes) => {
              const positions = changes.filter(
                (c) =>
                  c.type === "position" &&
                  graph.nodes.some((n) => n.id === c.id),
              );
              if (positions.length && !readOnly)
                onChange({
                  ...graph,
                  nodes: graph.nodes.map((n) => {
                    const change = positions.find(
                      (c) => c.type === "position" && c.id === n.id,
                    );
                    return change?.type === "position" && change.position
                      ? { ...n, position: change.position }
                      : n;
                  }),
                });
            }}
            onNodeClick={(_, n) => {
              if (n.id.startsWith("lane-background-")) return;
              setSelected(n.id);
              setEdgeId("");
            }}
            onEdgeClick={(_, e) => {
              setEdgeId(e.id);
              setSelected("");
            }}
            onPaneClick={() => {
              setSelected("");
              setEdgeId("");
            }}
            onConnect={readOnly ? undefined : connect}
          >
            <Background gap={22} color="#e8e8e8" />
            <MiniMap pannable zoomable />
            <Controls />
          </ReactFlow>
        </div>
        {(node || edge) && (
          <aside className="studio-properties">
            <div className="inline-heading">
              <h3>{node ? "Элемент" : "Связь"}</h3>
              <button
                className="icon-button"
                aria-label="Закрыть свойства"
                onClick={() => {
                  setSelected("");
                  setEdgeId("");
                }}
              >
                ×
              </button>
            </div>
            <fieldset disabled={readOnly}>
              {node && (
                <>
                  <label>
                    Название
                    <textarea
                      value={node.data.label}
                      onChange={(e) => update({ label: e.target.value })}
                      rows={3}
                    />
                  </label>
                  <label>
                    Тип
                    <select
                      value={node.data.kind}
                      onChange={(e) => update({ kind: e.target.value })}
                    >
                      {Object.entries(SYMBOLS[notation]).map(([key, label]) => (
                        <option key={key} value={key}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </label>
                  {notation === "crossfunctional" && (
                    <label>
                      Дорожка
                      <select
                        value={node.data.lane || lanes[0]}
                        onChange={(e) => update({ lane: e.target.value })}
                      >
                        {lanes.map((l) => (
                          <option key={l}>{l}</option>
                        ))}
                      </select>
                    </label>
                  )}
                  <label>
                    Описание
                    <textarea
                      value={node.data.description || ""}
                      onChange={(e) => update({ description: e.target.value })}
                    />
                  </label>
                </>
              )}
              {edge && (
                <>
                  <label>
                    Подпись
                    <input
                      value={edge.label || ""}
                      onChange={(e) =>
                        onChange({
                          ...graph,
                          edges: graph.edges.map((x) =>
                            x.id === edge.id
                              ? { ...x, label: e.target.value }
                              : x,
                          ),
                        })
                      }
                    />
                  </label>
                  {notation === "idef0" && (
                    <label>
                      Тип потока
                      <select
                        value={edge.data?.relation || "input"}
                        onChange={(e) => {
                          const relation = e.target.value;
                          onChange({
                            ...graph,
                            edges: graph.edges.map((x) =>
                              x.id === edge.id
                                ? {
                                    ...x,
                                    data: { relation },
                                    sourceHandle: "right",
                                    targetHandle:
                                      relation === "control"
                                        ? "top"
                                        : relation === "mechanism"
                                          ? "bottom"
                                          : "left",
                                  }
                                : x,
                            ),
                          });
                        }}
                      >
                        {Object.entries({
                          input: "Вход",
                          output: "Выход",
                          control: "Управление",
                          mechanism: "Механизм",
                        }).map(([key, label]) => (
                          <option key={key} value={key}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                </>
              )}
              <button
                className="secondary danger"
                onClick={() => {
                  onChange({
                    ...graph,
                    nodes: graph.nodes.filter((n) => n.id !== selected),
                    edges: graph.edges.filter(
                      (e) =>
                        e.id !== edgeId &&
                        e.source !== selected &&
                        e.target !== selected,
                    ),
                  });
                  setSelected("");
                  setEdgeId("");
                }}
              >
                Удалить {node ? "элемент" : "связь"}
              </button>
            </fieldset>
          </aside>
        )}
      </div>
      {graphIssues(graph, notation).map((issue) => (
        <p className="studio-warning" key={issue}>
          {issue}
        </p>
      ))}
      {notation === "idef0" && (
        <p className="muted studio-footnote">
          IDEF0: вход слева, выход справа, управление сверху, механизм снизу.
          Функции обозначаются A1, A2 и далее.
        </p>
      )}
    </div>
  );
}
