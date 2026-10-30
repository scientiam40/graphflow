"""Enterprise model v2: organization, typed strategy links and period plans."""

from __future__ import annotations

import copy
import math
import re
import uuid
from datetime import date

NEW_COLLECTIONS = (
    "positions",
    "appointments",
    "functions",
    "authorities",
    "responsibilities",
    "goal_links",
    "metric_links",
    "metric_plans",
    "process_steps",
    "process_flows",
    "process_scenarios",
    "process_diagrams",
    "analysis_factors",
    "ksu_processes",
)
UNNAMED = (
    "appointments",
    "responsibilities",
    "goal_links",
    "metric_links",
    "metric_plans",
    "process_flows",
)
REFERENCES = {
    "position_id": "positions",
    "person_id": "people",
    "function_id": "functions",
    "authority_id": "authorities",
    "owner_position_id": "positions",
    "hierarchy_parent_id": "goals",
    "parent_unit_id": "units",
    "scenario_id": "process_scenarios",
    "from_step_id": "process_steps",
    "to_step_id": "process_steps",
}


def upgrade(state):
    """Deterministic, idempotent conversion; never infer missing legal authority."""
    state = copy.deepcopy(state)
    for key in NEW_COLLECTIONS:
        state.setdefault(key, [])
    if state.get("model_version", 1) >= 2:
        return state
    for person in state.get("people", []):
        if not person.get("position"):
            continue
        position_id = "position-" + person["id"]
        state["positions"].append(
            dict(
                id=position_id,
                name=person["position"],
                unit_id=person.get("unit_id", ""),
                description="Из прежней модели",
            )
        )
        state["appointments"].append(
            dict(
                id="appointment-" + person["id"],
                person_id=person["id"],
                position_id=position_id,
                valid_from="",
                valid_to="",
            )
        )
        for index, title in enumerate(re.split(r"[;\n]", person.get("functions", ""))):
            if not title.strip():
                continue
            function_id = f"function-{person['id']}-{index}"
            state["functions"].append(
                dict(
                    id=function_id,
                    name=title.strip(),
                    description="Перенесено из карточки сотрудника",
                )
            )
            state["responsibilities"].append(
                dict(
                    id=f"responsibility-{person['id']}-{index}",
                    position_id=position_id,
                    function_id=function_id,
                    role="executor",
                    process_id="",
                    authority_id="",
                )
            )
        for kind in ("goals", "metrics", "processes", "actions"):
            for item in state.get(kind, []):
                if item.get("owner_id") == person["id"]:
                    item["owner_position_id"] = position_id
    for goal in state.get("goals", []):
        if goal.get("parent_id"):
            state["goal_links"].append(
                dict(
                    id="influence-" + goal["id"],
                    source_id=goal["id"],
                    target_id=goal["parent_id"],
                    relation="supports",
                    description="Управленческая гипотеза",
                )
            )
    for metric in state.get("metrics", []):
        if metric.get("goal_id"):
            state["metric_links"].append(
                dict(
                    id="measurement-" + metric["id"],
                    metric_id=metric["id"],
                    goal_id=metric["goal_id"],
                    weight=1,
                )
            )
    state["model_version"] = 2
    return state


def sync_legacy(old, state):
    """Translate edits from the original screens into explicit links, preserving other links."""
    for kind, field, collection, source, target in (
        ("goals", "parent_id", "goal_links", "source_id", "target_id"),
        ("metrics", "goal_id", "metric_links", "metric_id", "goal_id"),
    ):
        previous = {r["id"]: r for r in old[kind]}
        for row in state[kind]:
            before = previous.get(row["id"], {})
            if row.get(field) == before.get(field):
                # Explicit link commands also update compatibility fields for old views.
                if state[collection] != old[collection]:
                    matches = [
                        link
                        for link in state[collection]
                        if link.get(source) == row["id"]
                        and (kind != "goals" or link.get("relation") == "supports")
                    ]
                    if not any(link.get(target) == row.get(field) for link in matches):
                        row[field] = matches[0][target] if matches else ""
                continue
            state[collection] = [
                link
                for link in state[collection]
                if not (
                    link.get(source) == row["id"]
                    and link.get(target) == before.get(field)
                    and (kind != "goals" or link.get("relation") == "supports")
                )
            ]
            if row.get(field) and not any(
                link.get(source) == row["id"]
                and link.get(target) == row[field]
                and (kind != "goals" or link.get("relation") == "supports")
                for link in state[collection]
            ):
                state[collection].append(
                    dict(
                        id="legacy-" + uuid.uuid4().hex,
                        **{
                            source: row["id"],
                            target: row[field],
                            "weight": 1,
                            "relation": "supports",
                        },
                    )
                )


def current_people(state, position_id, at=None):
    today = at or date.today().isoformat()
    return [
        a["person_id"]
        for a in state["appointments"]
        if a["position_id"] == position_id
        and (not a.get("valid_from") or a["valid_from"] <= today)
        and (not a.get("valid_to") or a["valid_to"] >= today)
    ]


def validate_enterprise(state, error):
    indexes = {
        kind: {r["id"] for r in rows} for kind, rows in state.items() if isinstance(rows, list)
    }
    for rows in (state[key] for key in NEW_COLLECTIONS):
        for row in rows:
            for field, kind in REFERENCES.items():
                if row.get(field) and row[field] not in indexes[kind]:
                    raise error(f"Связанный объект не найден: {field}")
    _appointments(state, error)
    _strategy(state, error)
    _responsibilities(state, error)
    for kind, parent in (("units", "parent_unit_id"), ("goals", "hierarchy_parent_id")):
        _hierarchy(state[kind], parent, error)


def _appointments(state, error):
    for row in state["appointments"]:
        if not row.get("person_id") or not row.get("position_id"):
            raise error("Для назначения укажите человека и должность")
        for field in ("valid_from", "valid_to"):
            if row.get(field):
                try:
                    date.fromisoformat(row[field])
                except ValueError as exc:
                    raise error("Некорректная дата назначения") from exc
        if row.get("valid_from") and row.get("valid_to") and row["valid_from"] > row["valid_to"]:
            raise error("Дата окончания назначения раньше даты начала")
    seen = set()
    for row in state["appointments"]:
        key = (
            row["person_id"],
            row["position_id"],
            row.get("valid_from", ""),
            row.get("valid_to", ""),
        )
        if key in seen:
            raise error("Такое назначение уже существует")
        seen.add(key)


def _strategy(state, error):
    goals = {g["id"] for g in state["goals"]}
    metrics = {m["id"] for m in state["metrics"]}
    seen = set()
    for link in state["goal_links"]:
        if link.get("source_id") not in goals or link.get("target_id") not in goals:
            raise error("Укажите обе цели связи влияния")
        if link["source_id"] == link["target_id"]:
            raise error("Цель не может влиять сама на себя")
        if link.get("relation") not in ("supports", "conflicts"):
            raise error("Тип влияния: поддержка или противоречие")
        key = (link["source_id"], link["target_id"], link["relation"])
        if key in seen:
            raise error("Такая связь целей уже существует")
        seen.add(key)
    _measurements(state, goals, metrics, error)


def _measurements(state, goals, metrics, error):
    seen = set()
    for link in state["metric_links"]:
        if link.get("metric_id") not in metrics or link.get("goal_id") not in goals:
            raise error("Укажите показатель и цель")
        if (
            not isinstance(link.get("weight"), (int, float))
            or not math.isfinite(link["weight"])
            or link["weight"] <= 0
        ):
            raise error("Вес показателя должен быть положительным числом")
        key = (link["metric_id"], link["goal_id"])
        if key in seen:
            raise error("Показатель уже связан с этой целью")
        seen.add(key)
    seen = set()
    for plan in state["metric_plans"]:
        if plan.get("metric_id") not in metrics or not re.fullmatch(
            r"\d{4}-\d{2}", plan.get("period", "")
        ):
            raise error("Укажите показатель и период плана ГГГГ-ММ")
        try:
            date.fromisoformat(plan["period"] + "-01")
        except ValueError as exc:
            raise error("Некорректный месяц плана") from exc
        if not isinstance(plan.get("value"), (int, float)) or not math.isfinite(plan["value"]):
            raise error("Плановое значение должно быть числом")
        metric = next(m for m in state["metrics"] if m["id"] == plan["metric_id"])
        if (metric["direction"] == "up" and plan["value"] < metric["baseline"]) or (
            metric["direction"] == "down" and plan["value"] > metric["baseline"]
        ):
            raise error("План периода противоречит направлению улучшения")
        key = (plan["metric_id"], plan["period"])
        if key in seen:
            raise error("Для показателя уже задан план на этот период")
        seen.add(key)


def _responsibilities(state, error):
    for row in state["responsibilities"]:
        if not row.get("position_id") or not row.get("function_id"):
            raise error("Укажите должность и функцию")
        if row.get("role") not in ("owner", "executor", "reviewer", "controller"):
            raise error("Некорректная роль ответственности")


def _hierarchy(rows, field, error):
    parents = {r["id"]: r.get(field) for r in rows}
    for item in rows:
        seen = {item["id"]}
        parent = parents[item["id"]]
        while parent:
            if parent not in parents:
                raise error("Родитель иерархии не найден")
            if parent in seen:
                raise error("Иерархия содержит цикл")
            seen.add(parent)
            parent = parents[parent]


def organization_issues(state):
    issues = []

    def add(key, title, detail):
        issues.append(dict(id=key, name=title, detail=detail, goal_id="", requirement_id=""))

    for metric in state["metrics"]:
        if state.get("model_version", 1) >= 2 and not any(
            link["metric_id"] == metric["id"] for link in state["metric_links"]
        ):
            add("unlinked-" + metric["id"], "Связать показатель с целью", metric["name"])
    for position in state["positions"]:
        if not current_people(state, position["id"]):
            add(
                "vacancy-" + position["id"],
                "Закрыть вакансию или назначить замещение",
                position["name"],
            )
    for function in state["functions"]:
        assignments = [
            r for r in state["responsibilities"] if r.get("function_id") == function["id"]
        ]
        if not assignments:
            add("function-" + function["id"], "Закрепить функцию за должностью", function["name"])
        for assignment in assignments:
            if not assignment.get("authority_id"):
                add(
                    "authority-" + assignment["id"],
                    "Проверить полномочия для выполнения функции",
                    function["name"],
                )
    return issues
