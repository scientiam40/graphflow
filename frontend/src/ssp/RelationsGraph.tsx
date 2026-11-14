import { useMemo, useState } from "react";
import {
  ReactFlow,
  Background,
  Controls,
  MiniMap,
  MarkerType,
  type Node,
  type Edge,
} from "@xyflow/react";
import {
  collectionNames,
  str,
  type Collection,
  type Item,
  type Project,
} from "./model";
const KINDS: Collection[] = [
  "units",
  "positions",
  "people",
  "products",
  "processes",
  "functions",
  "authorities",
  "goals",
  "metrics",
  "perspectives",
  "analysis_factors",
  "process_diagrams",
];
const REFS: Record<string, Collection> = {
  unit_id: "units",
  owner_id: "people",
  owner_position_id: "positions",
  process_id: "processes",
  goal_id: "goals",
  metric_id: "metrics",
  position_id: "positions",
  person_id: "people",
  function_id: "functions",
  authority_id: "authorities",
  perspective_id: "perspectives",
  hierarchy_parent_id: "goals",
  parent_unit_id: "units",
};
const LABELS: Record<string, string> = {
  unit_id: "подразделение",
  owner_id: "отвечает",
  owner_position_id: "ответственная должность",
  process_id: "процесс",
  goal_id: "цель",
  metric_id: "показатель",
  position_id: "должность",
  person_id: "сотрудник",
  function_id: "функция",
  authority_id: "полномочие",
  perspective_id: "перспектива",
  hierarchy_parent_id: "иерархия целей",
  parent_unit_id: "структура подразделений",
  supports: "поддерживает",
  conflicts: "противоречит",
  metric_link: "измеряет цель",
  appointment: "занимает должность",
};
export function RelationsGraph({
  project,
  onEdit,
}: {
  project: Project;
  onEdit: (kind: Collection, row?: Item) => void;
}) {
  const d = project.state;
  const [types, setTypes] = useState<Collection[]>(KINDS);
  const [search, setSearch] = useState("");
  const [focus, setFocus] = useState("");
  const [depth, setDepth] = useState(1);
  const [mode, setMode] = useState("all");
  const [relation, setRelation] = useState("");
  const [seed, setSeed] = useState(0);
  const [positions, setPositions] = useState<
    Record<string, { x: number; y: number }>
  >({});
  const model = useMemo(() => {
    const entities = KINDS.flatMap((kind) =>
      d[kind].map((item) => ({ kind, item })),
    );
    const map = new Map(entities.map((e) => [e.item.id, e]));
    const edges: Edge[] = [];
    function add(source: string, target: string, rel: string, key: string) {
      if (source !== target && map.has(source) && map.has(target))
        edges.push({
          id: key,
          source,
          target,
          label: LABELS[rel] || rel,
          data: { relation: rel },
          markerEnd: { type: MarkerType.ArrowClosed },
          style: { stroke: "#aaa" },
          labelStyle: { fontSize: 10 },
          type: "default",
        });
    }
    entities.forEach(({ kind, item }) =>
      Object.entries(REFS).forEach(([field]) => {
        if (
          item[field] &&
          !(
            kind === "metrics" &&
            field === "goal_id" &&
            d.metric_links.some(
              (l) => l.metric_id === item.id && l.goal_id === item.goal_id,
            )
          )
        )
          add(item.id, str(item, field), field, `${item.id}-${field}`);
      }),
    );
    d.goal_links.forEach((l) =>
      add(str(l, "source_id"), str(l, "target_id"), str(l, "relation"), l.id),
    );
    d.metric_links.forEach((l) =>
      add(str(l, "metric_id"), str(l, "goal_id"), "metric_link", l.id),
    );
    d.appointments.forEach((l) =>
      add(str(l, "person_id"), str(l, "position_id"), "appointment", l.id),
    );
    d.responsibilities.forEach((l) =>
      add(str(l, "position_id"), str(l, "function_id"), "function_id", l.id),
    );
    return { entities, map, edges };
  }, [d]);
  const graph = useMemo(() => {
    const validEdges = model.edges.filter(
      (e) => !relation || e.data?.relation === relation,
    );
    let ids = new Set(
      model.entities
        .filter((e) => types.includes(e.kind))
        .map((e) => e.item.id),
    );
    if (mode === "neighbors" && focus) {
      const neighbors = new Set([focus]);
      for (let i = 0; i < depth; i++) {
        const current = new Set(neighbors);
        validEdges.forEach((e) => {
          if (current.has(e.source)) neighbors.add(e.target);
          if (current.has(e.target)) neighbors.add(e.source);
        });
      }
      ids = new Set([...ids].filter((i) => neighbors.has(i)));
    }
    const all = [...ids];
    const shown = all.slice(0, 350);
    ids = new Set(shown);
    const links = validEdges.filter(
      (e) => ids.has(e.source) && ids.has(e.target),
    );
    const pts = shown.map((key, i) => ({
      id: key,
      x: Math.cos(i * 2.399 + seed) * Math.sqrt(i + 1) * 100,
      y: Math.sin(i * 2.399 + seed) * Math.sqrt(i + 1) * 100,
    }));
    const idx = new Map(pts.map((p, i) => [p.id, i]));
    for (let t = 0; t < 90; t++) {
      const disp = pts.map(() => ({ x: 0, y: 0 }));
      for (let i = 0; i < pts.length; i++)
        for (let j = i + 1; j < pts.length; j++) {
          const dx = pts[i].x - pts[j].x,
            dy = pts[i].y - pts[j].y,
            dist = Math.max(30, Math.hypot(dx, dy));
          const f = 19000 / (dist * dist);
          disp[i].x += dx * f;
          disp[i].y += dy * f;
          disp[j].x -= dx * f;
          disp[j].y -= dy * f;
        }
      links.forEach((e) => {
        const a = idx.get(e.source)!,
          b = idx.get(e.target)!;
        const dx = pts[b].x - pts[a].x,
          dy = pts[b].y - pts[a].y,
          dist = Math.hypot(dx, dy) || 1;
        const f = (dist - 320) * 0.014;
        disp[a].x += (dx / dist) * f;
        disp[a].y += (dy / dist) * f;
        disp[b].x -= (dx / dist) * f;
        disp[b].y -= (dy / dist) * f;
      });
      pts.forEach((p, i) => {
        p.x += Math.max(-22, Math.min(22, disp[i].x)) - p.x * 0.003;
        p.y += Math.max(-22, Math.min(22, disp[i].y)) - p.y * 0.003;
      });
    }
    const nodes: Node[] = pts.map((p) => {
      const entity = model.map.get(p.id)!;
      return {
        id: p.id,
        position: { x: p.x, y: p.y },
        data: {
          kind: entity.kind,
          label: (
            <div className="relation-node">
              <small>{collectionNames[entity.kind]}</small>
              <strong>{str(entity.item, "name")}</strong>
            </div>
          ),
        },
        style: {
          width: 200,
          border: focus === p.id ? "2px solid #222" : "1px solid #ddd",
          borderRadius: 12,
          padding: 12,
          background: focus === p.id ? "#fff8db" : "white",
        },
      };
    });
    return { nodes, edges: links, total: all.length };
  }, [model, types, mode, focus, depth, relation, seed]);
  const selected = model.map.get(focus);
  const related = model.edges.filter(
    (e) => e.source === focus || e.target === focus,
  );
  const matches = search
    ? model.entities
        .filter((e) =>
          str(e.item, "name").toLowerCase().includes(search.toLowerCase()),
        )
        .slice(0, 15)
    : [];
  return (
    <div className="relation-workspace">
      <div className="section-tools">
        <div className="graph-search">
          <input
            aria-label="Найти объект в графе"
            placeholder="Найти объект"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {matches.length > 0 && (
            <div className="graph-results">
              {matches.map((e) => (
                <button
                  key={e.item.id}
                  onClick={() => {
                    setFocus(e.item.id);
                    setMode("neighbors");
                    setSearch("");
                  }}
                >
                  <strong>{str(e.item, "name")}</strong>
                  <small>{collectionNames[e.kind]}</small>
                </button>
              ))}
            </div>
          )}
        </div>
        <select
          aria-label="Режим графа"
          value={mode}
          onChange={(e) => setMode(e.target.value)}
        >
          <option value="all">Вся модель</option>
          <option value="neighbors">Окружение объекта</option>
        </select>
        {mode === "neighbors" && (
          <select
            aria-label="Глубина связей"
            value={depth}
            onChange={(e) => setDepth(Number(e.target.value))}
          >
            <option value={1}>1 уровень связей</option>
            <option value={2}>2 уровня связей</option>
            <option value={3}>3 уровня связей</option>
          </select>
        )}
        <select
          aria-label="Тип связей"
          value={relation}
          onChange={(e) => setRelation(e.target.value)}
        >
          <option value="">Все связи</option>
          {[...new Set(model.edges.map((e) => String(e.data?.relation)))].map(
            (r) => (
              <option key={r} value={r}>
                {LABELS[r] || r}
              </option>
            ),
          )}
        </select>
        <button
          className="secondary small"
          onClick={() => {
            setSeed(seed + 1);
            setPositions({});
          }}
        >
          Перестроить
        </button>
      </div>
      <details className="graph-type-filter">
        <summary>
          Типы объектов · {types.length} из {KINDS.length}
        </summary>
        <div>
          {KINDS.map((k) => (
            <label key={k}>
              <input
                type="checkbox"
                checked={types.includes(k)}
                onChange={(e) =>
                  setTypes(
                    e.target.checked
                      ? [...types, k]
                      : types.filter((x) => x !== k),
                  )
                }
              />
              {collectionNames[k]}
            </label>
          ))}
        </div>
      </details>
      <div className="relation-graph-layout">
        <section className="relation-canvas">
          <ReactFlow
            key={`${mode}-${depth}-${seed}-${relation}-${mode === "neighbors" ? focus : "all"}`}
            nodes={graph.nodes.map((n) => ({
              ...n,
              position: positions[n.id] || n.position,
            }))}
            edges={graph.edges}
            fitView
            minZoom={0.08}
            maxZoom={2}
            nodesConnectable={false}
            deleteKeyCode={null}
            onNodeClick={(_, n) => setFocus(n.id)}
            onNodeDrag={(_, n) =>
              setPositions({ ...positions, [n.id]: n.position })
            }
          >
            <Background gap={24} color="#eee" />
            <MiniMap pannable zoomable />
            <Controls />
          </ReactFlow>
        </section>
        {selected && (
          <aside className="relation-inspector">
            <div className="inline-heading">
              <small>{collectionNames[selected.kind]}</small>
              <button
                className="icon-button"
                onClick={() => setFocus("")}
                aria-label="Закрыть объект"
              >
                ×
              </button>
            </div>
            <h2>{str(selected.item, "name")}</h2>
            <p>{str(selected.item, "description")}</p>
            <button
              className="secondary"
              onClick={() => onEdit(selected.kind, selected.item)}
            >
              Открыть карточку
            </button>
            <button
              className="text-button"
              onClick={() => setMode("neighbors")}
            >
              Показать окружение
            </button>
            <h3>Связи · {related.length}</h3>
            {related.map((e) => {
              const other = model.map.get(
                e.source === focus ? e.target : e.source,
              );
              return other ? (
                <button
                  className="drawer-link"
                  key={e.id}
                  onClick={() => setFocus(other.item.id)}
                >
                  {str(other.item, "name")}
                  <small>{e.label as string}</small>
                </button>
              ) : null;
            })}
          </aside>
        )}
      </div>
      <p className="studio-footnote muted">
        Объекты: {graph.nodes.length} · Связи: {graph.edges.length}
        {graph.total > 350
          ? ` · Из ${graph.total} объектов показаны первые 350. Уточните фильтр или откройте окружение объекта.`
          : ""}
      </p>
    </div>
  );
}
