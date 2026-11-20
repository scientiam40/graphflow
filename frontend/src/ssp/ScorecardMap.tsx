import {Field as UIField} from "../ui";
import { useMemo, useState } from "react";
import {
  ReactFlow,
  Background,
  Controls,
  Handle,
  Position,
  MarkerType,
  BaseEdge,
  type EdgeProps,
  type Node,
  type Edge,
  type NodeProps,
} from "@xyflow/react";
import {
  metricsForGoal,
  str,
  type Collection,
  type Item,
  type Project,
} from "./model";
export const PERSPECTIVES = [
  { key: "finance", name: "Финансы", aliases: ["fin", "finance", "финансы"] },
  {
    key: "customers",
    name: "Клиенты",
    aliases: ["market", "customers", "коммерция", "клиенты"],
  },
  {
    key: "internal",
    name: "Внутренние бизнес-процессы",
    aliases: [
      "ops",
      "internal",
      "производство",
      "внутренние бизнес процессы",
      "внутренние бизнес-процессы",
    ],
  },
  {
    key: "learning",
    name: "Обучение и развитие",
    aliases: ["dev", "learning", "развитие", "обучение и развитие"],
  },
];
export function perspectiveKey(row?: Item) {
  if (!row) return "";
  return (
    PERSPECTIVES.find(
      (p) =>
        p.key === row.bsc_key ||
        p.aliases.includes(row.id.toLowerCase()) ||
        p.aliases.includes(str(row, "name").toLowerCase()),
    )?.key || ""
  );
}
function GoalNode({ data }: NodeProps) {
  return (
    <div className="bsc-goal">
      <Handle id="in" type="target" position={Position.Bottom} />
      <Handle id="cause" type="source" position={Position.Top} />
      <Handle id="metric" type="source" position={Position.Right} />
      <Handle id="metric-left" type="source" position={Position.Left} />
      <strong>{String(data.label)}</strong>
      <small>{String(data.detail)}</small>
    </div>
  );
}
function MetricNode({ data }: NodeProps) {
  return (
    <div className="bsc-metric">
      <Handle id="in" type="target" position={Position.Left} />
      <Handle id="in-right" type="target" position={Position.Right} />
      <strong>{String(data.label)}</strong>
      <small>{String(data.detail)}</small>
    </div>
  );
}
function PerspectiveNode({ data }: NodeProps) {
  return (
    <strong className="bsc-perspective-label">
      {String(data.label)}
      <small>Открыть перспективу ↗</small>
    </strong>
  );
}
const TYPES = {
  goal: GoalNode,
  metric: MetricNode,
  perspective: PerspectiveNode,
};
function CausalEdge({
  sourceX,
  sourceY,
  targetX,
  targetY,
  markerEnd,
  style,
  data,
}: EdgeProps) {
  const bend = Number(data?.bend || 0);
  const path = `M ${sourceX},${sourceY} C ${sourceX + bend},${sourceY - 90} ${targetX + bend},${targetY + 90} ${targetX},${targetY}`;
  return <BaseEdge path={path} markerEnd={markerEnd} style={style} />;
}
const EDGE_TYPES = { causal: CausalEdge };
export function ScorecardMap({
  project,
  canEdit,
  onEdit,
}: {
  project: Project;
  canEdit: boolean;
  onEdit: (kind: Collection, row?: Item, initial?: Partial<Item>) => void;
}) {
  const d = project.state;
  const [focus, setFocus] = useState("");
  const [goalId, setGoalId] = useState("");
  const [showMetrics, setShowMetrics] = useState(true);
  const periods = [
    ...new Set(
      [...d.observations, ...d.metric_plans].map((o) => str(o, "period")),
    ),
  ]
    .sort()
    .reverse();
  const [period, setPeriod] = useState(
    periods[0] || new Date().toISOString().slice(0, 7),
  );
  const goal = d.goals.find((g) => g.id === goalId);
  const goalsIn = (key: string) =>
    d.goals.filter(
      (g) =>
        perspectiveKey(
          d.perspectives.find((p) => p.id === g.perspective_id),
        ) === key,
    );
  const groupPerspective = (key: string) =>
    d.perspectives.find((p) => perspectiveKey(p) === key);
  const metricDetail = (m: Item) => {
    const actual = d.observations.find(
      (o) => o.metric_id === m.id && o.period === period,
    );
    const plan =
      d.metric_plans.find((o) => o.metric_id === m.id && o.period === period)
        ?.value ?? m.target;
    return `${actual ? `Факт ${actual.value}` : "Нет факта"} · План ${plan ?? "не задан"} ${str(m, "unit")}`;
  };
  const graph = useMemo(() => {
    const nodes: Node[] = [];
    const edges: Edge[] = [];
    let y = 0;
    const placed = new Set<string>();
    PERSPECTIVES.forEach((p) => {
      const goals = goalsIn(p.key);
      const metricCount = goals.reduce(
        (n, g) => n + metricsForGoal(d, g.id).length,
        0,
      );
      const height = Math.max(
        240,
        Math.ceil(goals.length / 3) * 140 + 80,
        Math.ceil(metricCount / 2) * 100 + 90,
      );
      nodes.push({
        id: "lane-" + p.key,
        type: "perspective",
        position: { x: 0, y },
        data: { kind: "perspective", key: p.key, label: p.name },
        style: {
          width: 1480,
          height,
          background: "#fafafa",
          border: "1px solid #dedede",
          borderRadius: 0,
          padding: 20,
          fontWeight: 600,
          fontSize: 15,
        },
        draggable: false,
        zIndex: -1,
      });
      goals.forEach((g, i) => {
        const count = metricsForGoal(d, g.id).length;
        nodes.push({
          id: g.id,
          type: "goal",
          position: {
            x: 330 + ((3 - Math.min(3, goals.length)) / 2 + (i % 3)) * 260,
            y: y + 70 + Math.floor(i / 3) * 140,
          },
          data: {
            kind: "goals",
            label: str(g, "name"),
            detail: `Показатели: ${count}`,
          },
          draggable: false,
        });
        placed.add(g.id);
      });
      let k = 0;
      if (showMetrics)
        goals.forEach((g) =>
          metricsForGoal(d, g.id).forEach((m) => {
            const nodeId = `metric-${g.id}-${m.id}`;
            nodes.push({
              id: nodeId,
              type: "metric",
              position: {
                x: k % 2 === 0 ? 45 : 1190,
                y: y + 65 + Math.floor(k / 2) * 100,
              },
              data: {
                kind: "metrics",
                ref: m.id,
                label: str(m, "name"),
                detail: metricDetail(m),
              },
              draggable: false,
            });
            edges.push({
              id: `link-${g.id}-${m.id}`,
              source: g.id,
              target: nodeId,
              sourceHandle: k % 2 === 0 ? "metric-left" : "metric",
              targetHandle: k % 2 === 0 ? "in-right" : "in",
              style: { stroke: "#aaa", strokeDasharray: "5 5" },
              type: "smoothstep",
            });
            k++;
          }),
        );
      if (!goals.length)
        nodes.push({
          id: "empty-" + p.key,
          position: { x: 470, y: y + 95 },
          data: {
            kind: "perspective",
            key: p.key,
            label: canEdit ? "Добавить первую цель" : "Целей пока нет",
          },
          style: {
            width: 290,
            border: "1px dashed #ddd",
            background: "white",
            color: "#777",
            borderRadius: 12,
          },
          draggable: false,
        });
      y += height;
    });
    d.goal_links.forEach((l) => {
      const source = str(l, "source_id"),
        target = str(l, "target_id");
      if (placed.has(source) && placed.has(target))
        edges.push({
          id: l.id,
          source,
          target,
          sourceHandle: "cause",
          targetHandle: "in",
          markerEnd: { type: MarkerType.ArrowClosed, color: "#333" },
          type: "causal",
          style: {
            stroke: "#333",
            strokeWidth: 1.8,
            strokeDasharray: l.relation === "conflicts" ? "6 4" : undefined,
          },
          data: {
            kind: "goal_links",
            ref: l.id,
            bend:
              Math.abs(
                PERSPECTIVES.findIndex((p) =>
                  goalsIn(p.key).some((g) => g.id === source),
                ) -
                  PERSPECTIVES.findIndex((p) =>
                    goalsIn(p.key).some((g) => g.id === target),
                  ),
              ) > 1
                ? 320
                : 0,
          },
        });
    });
    return { nodes, edges };
  }, [d, period, showMetrics, canEdit]);
  const unassigned = d.goals.filter(
    (g) =>
      !perspectiveKey(d.perspectives.find((p) => p.id === g.perspective_id)),
  );
  return (
    <div className="scorecard-workspace">
      <div className="section-tools">
        <div className="tabbar">
          <button
            className={!focus ? "active" : ""}
            onClick={() => {
              setFocus("");
              setGoalId("");
            }}
          >
            Стратегическая карта
          </button>
          {PERSPECTIVES.map((p) => (
            <button
              key={p.key}
              className={focus === p.key ? "active" : ""}
              onClick={() => {
                setFocus(p.key);
                setGoalId("");
              }}
            >
              {p.name}
            </button>
          ))}
        </div>
        <label className="period-control">
          Период
          <input
            type="month"
            value={period}
            onChange={(e) => setPeriod(e.target.value)}
          />
        </label>
      </div>
      {!focus ? (
        <>
          <div className="map-tools">
            <UIField label="Показывать показатели" ><input
                type="checkbox"
                checked={showMetrics}
                onChange={(e) => setShowMetrics(e.target.checked)}
              /></UIField>
            <small>
              Цели связаны сплошными стрелками, показатели пунктирными. Нажмите
              цель или перспективу, чтобы открыть детали.
            </small>
          </div>
          <section className="scorecard-canvas">
            <ReactFlow
              nodes={graph.nodes}
              edges={graph.edges}
              nodeTypes={TYPES}
              edgeTypes={EDGE_TYPES}
              fitView
              minZoom={0.15}
              maxZoom={2}
              nodesConnectable={canEdit}
              nodesDraggable={false}
              deleteKeyCode={null}
              onNodeClick={(_, n) => {
                if (n.data.kind === "perspective") {
                  setFocus(String(n.data.key));
                  setGoalId("");
                } else if (n.data.kind === "goals") setGoalId(n.id);
                else if (n.data.kind === "metrics")
                  onEdit(
                    "metrics",
                    d.metrics.find((m) => m.id === n.data.ref),
                  );
              }}
              onEdgeClick={(_, e) => {
                if (e.data?.kind === "goal_links")
                  onEdit(
                    "goal_links",
                    d.goal_links.find((l) => l.id === e.id),
                  );
              }}
              onConnect={
                canEdit
                  ? (c) => {
                      if (!c.source || !c.target) return;
                      const target = graph.nodes.find((n) => n.id === c.target);
                      if (target?.data.kind === "goals")
                        onEdit("goal_links", undefined, {
                          source_id: c.source,
                          target_id: c.target,
                          relation: "supports",
                        });
                      else if (target?.data.kind === "metrics")
                        onEdit("metric_links", undefined, {
                          goal_id: c.source,
                          metric_id: String(target.data.ref),
                          weight: 1,
                        });
                    }
                  : undefined
              }
            >
              <Background gap={24} color="#eee" />
              <Controls />
            </ReactFlow>
          </section>
        </>
      ) : (
        <section className="panel perspective-detail">
          <div className="inline-heading">
            <div>
              <span className="eyebrow">Перспектива ССП</span>
              <h2>{PERSPECTIVES.find((p) => p.key === focus)?.name}</h2>
            </div>
            {canEdit && groupPerspective(focus) && (
              <button
                className="primary small"
                onClick={() =>
                  onEdit("goals", undefined, {
                    perspective_id: groupPerspective(focus)!.id,
                  })
                }
              >
                Добавить цель
              </button>
            )}
          </div>
          {goalsIn(focus).map((g) => (
            <div className="perspective-goal" key={g.id}>
              <button className="goal-title" onClick={() => setGoalId(g.id)}>
                {str(g, "name")} ↗
              </button>
              <p>{str(g, "description")}</p>
              <div className="metric-pills">
                {metricsForGoal(d, g.id).map((m) => (
                  <button key={m.id} onClick={() => onEdit("metrics", m)}>
                    <strong>{str(m, "name")}</strong>
                    <small>{metricDetail(m)}</small>
                  </button>
                ))}
              </div>
              {canEdit && (
                <button
                  className="text-button"
                  onClick={() =>
                    onEdit("metrics", undefined, { goal_id: g.id })
                  }
                >
                  Добавить показатель
                </button>
              )}
            </div>
          ))}
          {!goalsIn(focus).length && (
            <p className="quadrant-empty">В этой перспективе пока нет целей.</p>
          )}
        </section>
      )}
      {unassigned.length > 0 && (
        <details className="unassigned-goals">
          <summary>
            Цели без стандартной перспективы: {unassigned.length}
          </summary>
          {unassigned.map((g) => (
            <button
              className="secondary small"
              key={g.id}
              onClick={() => onEdit("goals", g)}
            >
              {str(g, "name")}
            </button>
          ))}
        </details>
      )}
      {goal && (
        <aside className="goal-drawer">
          <div className="inline-heading">
            <span className="eyebrow">Стратегическая цель</span>
            <button
              className="icon-button"
              aria-label="Закрыть цель"
              onClick={() => setGoalId("")}
            >
              ×
            </button>
          </div>
          <h2>{str(goal, "name")}</h2>
          <p>{str(goal, "description") || "Описание не добавлено"}</p>
          {canEdit && (
            <button className="secondary" onClick={() => onEdit("goals", goal)}>
              Изменить цель
            </button>
          )}
          <h3>Показатели</h3>
          {metricsForGoal(d, goal.id).map((m) => (
            <button
              key={m.id}
              className="drawer-metric"
              onClick={() => onEdit("metrics", m)}
            >
              <strong>{str(m, "name")}</strong>
              <small>{metricDetail(m)}</small>
            </button>
          ))}
          {canEdit && (
            <button
              className="text-button"
              onClick={() => onEdit("metrics", undefined, { goal_id: goal.id })}
            >
              Добавить показатель
            </button>
          )}
          <h3>Причинные связи</h3>
          {d.goal_links
            .filter((l) => l.source_id === goal.id || l.target_id === goal.id)
            .map((l) => (
              <button
                className="drawer-link"
                key={l.id}
                onClick={() => onEdit("goal_links", l)}
              >
                {str(
                  d.goals.find(
                    (g) =>
                      g.id ===
                      (l.source_id === goal.id ? l.target_id : l.source_id),
                  ) || l,
                  "name",
                )}
                <small>
                  {l.source_id === goal.id
                    ? "Эта цель влияет на результат"
                    : "Влияет на эту цель"}
                </small>
              </button>
            ))}
          {canEdit && (
            <button
              className="text-button"
              onClick={() =>
                onEdit("goal_links", undefined, {
                  source_id: goal.id,
                  relation: "supports",
                })
              }
            >
              Добавить связь
            </button>
          )}
        </aside>
      )}
    </div>
  );
}
