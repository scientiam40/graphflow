"""Deterministic graph evaluation without database access or HTTP state."""

from collections import defaultdict

SUCCESS = {"done", "skipped"}


def prerequisite_groups(node, by_id, dependencies):
    groups, seen = [], set()
    current = node
    while current is not None:
        key = str(current.id)
        if key in seen:
            raise ValueError("Cyclic hierarchy")
        seen.add(key)
        groups.append((current.dependency_mode, dependencies[key]))
        current = by_id.get(str(current.parent_id)) if current.parent_id else None
    return groups


def unmet_prerequisites(node, nodes, dependencies, resolve):
    unmet = []
    for mode, prerequisites in prerequisite_groups(node, nodes, dependencies):
        resolved = [(p, resolve(p)) for p in prerequisites]
        missing = [p for p, s in resolved if s not in SUCCESS]
        if bool(missing) if mode == "all" else bool(resolved) and len(missing) == len(resolved):
            unmet.extend(missing)
    return unmet


def stage_state(children):
    states = [s for _, s in children]
    if states and all(s in SUCCESS for s in states):
        return "done"
    if any(s == "stale" for s in states):
        return "stale"
    if states and all(s in ["blocked", "refused"] for s in states):
        return "blocked"
    if any(s in ["active", "review", "waiting", "done", "skipped"] for s in states):
        return "active"
    return "available"


def evaluate_graph(nodes, dependencies, evidence):
    by_id = {str(n.id): n for n in nodes}
    parents = defaultdict(list)
    for n in nodes:
        if n.parent_id:
            parents[str(n.parent_id)].append(str(n.id))
    states, reasons, visiting = {}, {}, set()

    def state(key):
        if key in states:
            return states[key]
        if key in visiting or key not in by_id:
            raise ValueError("Cyclic or invalid process dependency")
        visiting.add(key)
        n = by_id[key]
        unmet = unmet_prerequisites(n, by_id, dependencies, state)
        waiting = bool(unmet)
        children = [(c, state(c)) for c in parents[key] if by_id[c].required]
        accepted = [
            e
            for e in evidence[key]
            if e.accepted_at
            and e.version.state == "clean"
            and e.version.document.current_version_id == e.version_id
        ]
        invalid_evidence = any(
            e.accepted_at
            and (
                e.version.document.current_version_id != e.version_id or e.version.state != "clean"
            )
            for e in evidence[key]
        )
        reason = []
        if n.state == "skipped":
            value = "stale" if n.stale else "skipped"
        elif waiting:
            value = "stale" if n.state == "done" else "blocked"
            reason = ["Не завершено: " + by_id[p].title for p in unmet]
        elif n.kind == "stage":
            unfinished = [c for c, s in children if s not in SUCCESS]
            value = stage_state(children)
            reason = ["Осталось: " + by_id[c].title for c in unfinished]
            if not children:
                reason = ["Добавьте работы или требования этапа."]
        elif n.stale or (n.state == "done" and invalid_evidence):
            value, reason = "stale", ["Исходные сведения изменились. Нужна повторная проверка."]
        elif n.state == "done" and n.kind == "requirement" and not accepted:
            value, reason = "stale", ["Нет подтверждённого актуального доказательства."]
        else:
            value = "available" if n.state == "todo" else n.state
        states[key], reasons[key] = value, reason
        visiting.remove(key)
        return value

    for key in by_id:
        state(key)
    return states, reasons
