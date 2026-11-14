"""Process diagrams and target scenarios. Changes become reviewable improvement tasks."""

import copy
import hashlib
import json
import math

from .domain import ValidationError, uid

STEP_FIELDS = ("name", "description", "position_id", "function_id", "metric_id", "kind")


def validate_processes(state):
    processes = {r["id"] for r in state["processes"]}
    scenarios = {r["id"]: r for r in state["process_scenarios"]}
    steps = {r["id"]: r for r in state["process_steps"]}
    for row in (*scenarios.values(), *steps.values(), *state["process_flows"]):
        if row.get("process_id") not in processes:
            raise ValidationError("Укажите процесс для схемы")
        scenario = scenarios.get(row.get("scenario_id"))
        if row.get("scenario_id") and (not scenario or scenario["process_id"] != row["process_id"]):
            raise ValidationError("Целевой вариант относится к другому процессу")
    for row in steps.values():
        if row.get("kind", "operation") not in ("operation", "decision"):
            raise ValidationError("Выберите действие или проверку")
        for key in ("x", "y"):
            if not isinstance(row.get(key, 0), (int, float)) or not math.isfinite(row.get(key, 0)):
                raise ValidationError("Некорректное положение шага на схеме")
    seen = set()
    for flow in state["process_flows"]:
        ends = [steps.get(flow.get(key)) for key in ("from_step_id", "to_step_id")]
        if any(not step for step in ends):
            raise ValidationError("Выберите начальный и конечный шаг")
        if flow["from_step_id"] == flow["to_step_id"]:
            raise ValidationError("Соедините два разных шага")
        if any(
            step["process_id"] != flow["process_id"]
            or step.get("scenario_id", "") != flow.get("scenario_id", "")
            for step in ends
        ):
            raise ValidationError("Связь может соединять только шаги одной схемы")
        key = (flow["from_step_id"], flow["to_step_id"])
        if key in seen:
            raise ValidationError("Эти шаги уже соединены")
        seen.add(key)


def signature(step):
    return {key: step.get(key, "") for key in STEP_FIELDS}


def compare(state, process_id, scenario_id):
    current = [
        s
        for s in state["process_steps"]
        if s["process_id"] == process_id and not s.get("scenario_id")
    ]
    target = [s for s in state["process_steps"] if s.get("scenario_id") == scenario_id]
    original = {s["id"]: s for s in current}
    changes = []
    retained = set()
    for step in target:
        before = original.get(step.get("origin_key"))
        if before:
            retained.add(before["id"])
        if before is None or signature(before) != signature(step):
            changes.append(
                dict(key=step["id"], kind="change" if before else "add", before=before, after=step)
            )
    changes.extend(
        dict(key=s["id"], kind="remove", before=s, after=None)
        for s in current
        if s["id"] not in retained
    )
    origin = {s["id"]: s.get("origin_key") or s["id"] for s in target}

    def flows(scenario):
        return sorted(
            (
                origin.get(f["from_step_id"], f["from_step_id"]),
                origin.get(f["to_step_id"], f["to_step_id"]),
                f.get("name", ""),
            )
            for f in state["process_flows"]
            if f["process_id"] == process_id and f.get("scenario_id", "") == scenario
        )

    if flows("") != flows(scenario_id):
        changes.append(dict(key="sequence", kind="sequence", before=None, after=None))
    return changes


def fingerprint(state, process_id):
    content = dict(
        steps=[
            dict(id=r["id"], **signature(r))
            for r in state["process_steps"]
            if r["process_id"] == process_id and not r.get("scenario_id")
        ],
        flows=[
            {key: r.get(key, "") for key in ("id", "from_step_id", "to_step_id", "name")}
            for r in state["process_flows"]
            if r["process_id"] == process_id and not r.get("scenario_id")
        ],
    )
    return hashlib.sha256(
        json.dumps(content, sort_keys=True, ensure_ascii=False).encode()
    ).hexdigest()


class ProcessService:
    def __init__(self, store):
        self.store = store

    def command(self, project_id, process_id, action, data, user):
        project = self.store.get(project_id)
        state = self.store._clean(project["state"])
        if action == "example":
            self.example(state)
            summary = "Добавлен учебный сквозной процесс"
        else:
            process = next((p for p in state["processes"] if p["id"] == process_id), None)
            if not process:
                raise KeyError("Процесс не найден")
            if action == "scenario":
                self.scenario(state, process_id, data)
                summary = "Создан целевой вариант процесса"
            elif action == "plan":
                self.plan(state, process, data)
                summary = "Изменения процесса добавлены в план улучшений"
            else:
                raise KeyError("Команда процесса не найдена")
        return self.store.save(project_id, data.get("revision"), state, user, summary)

    def scenario(self, state, process_id, data):
        steps = [
            s
            for s in state["process_steps"]
            if s["process_id"] == process_id and not s.get("scenario_id")
        ]
        if not steps:
            raise ValidationError("Сначала опишите, как процесс работает сейчас")
        scenario_id = uid()
        state["process_scenarios"].append(
            dict(
                id=scenario_id,
                process_id=process_id,
                name=str(data.get("name", "Целевой процесс")).strip() or "Целевой процесс",
                baseline_fingerprint=fingerprint(state, process_id),
            )
        )
        ids = {s["id"]: uid() for s in steps}
        state["process_steps"].extend(
            dict(copy.deepcopy(s), id=ids[s["id"]], scenario_id=scenario_id, origin_key=s["id"])
            for s in steps
        )
        flows = [
            f
            for f in state["process_flows"]
            if f["process_id"] == process_id and not f.get("scenario_id")
        ]
        state["process_flows"].extend(
            dict(
                copy.deepcopy(f),
                id=uid(),
                scenario_id=scenario_id,
                from_step_id=ids[f["from_step_id"]],
                to_step_id=ids[f["to_step_id"]],
            )
            for f in flows
        )

    def plan(self, state, process, data):
        scenario = next(
            (
                s
                for s in state["process_scenarios"]
                if s["id"] == data.get("scenario_id") and s["process_id"] == process["id"]
            ),
            None,
        )
        if not scenario:
            raise ValidationError("Выберите целевой вариант этого процесса")
        if scenario.get("baseline_fingerprint") != fingerprint(state, process["id"]):
            raise ValidationError(
                "Текущий процесс изменился после создания варианта. "
                "Создайте новый вариант на актуальной основе."
            )
        existing = {a.get("change_key") for a in state["actions"]}
        for change in compare(state, process["id"], scenario["id"]):
            item = change["after"] or change["before"] or {}
            values = dict(
                before=signature(change["before"]) if change["before"] else None,
                after=signature(change["after"]) if change["after"] else None,
            )
            if change["kind"] == "sequence":
                values = dict(
                    flows=[
                        (f["from_step_id"], f["to_step_id"], f.get("name", ""))
                        for f in state["process_flows"]
                        if f.get("scenario_id") == scenario["id"]
                    ]
                )
            digest = hashlib.sha256(json.dumps(values, sort_keys=True).encode()).hexdigest()[:20]
            key = f"{scenario['id']}:{change['key']}:{digest}"
            if key in existing:
                continue
            verb = dict(
                add="Добавить шаг",
                change="Изменить шаг",
                remove="Убрать шаг",
                sequence="Изменить последовательность",
            )
            title = item.get("name", process["name"])
            state["actions"].append(
                dict(
                    id=uid(),
                    name=f"{verb[change['kind']]}: {title}",
                    process_id=process["id"],
                    scenario_id=scenario["id"],
                    change_key=key,
                    owner_position_id=item.get("position_id")
                    or process.get("owner_position_id", ""),
                    owner_id=process.get("owner_id", ""),
                    status="todo",
                    cost=0,
                    evidence_ids=[],
                    result=(
                        str(item.get("description") or item.get("name") or "")
                        if change["after"]
                        else "Согласовано и выполнено изменение процесса"
                    ),
                    description="Предложение по процессу «"
                    + process["name"]
                    + "». "
                    + (
                        "Сейчас: "
                        + str(change["before"].get("description") or change["before"]["name"])
                        + ". "
                        if change["before"]
                        else ""
                    )
                    + (
                        "Цель: "
                        + str(change["after"].get("description") or change["after"]["name"])
                        if change["after"]
                        else "Уточнить и согласовать изменение последовательности."
                        if change["kind"] == "sequence"
                        else "Исключить шаг из процесса после согласования."
                    ),
                )
            )

    def example(self, state):
        if any(p.get("example_key") == "order-to-delivery" for p in state["processes"]):
            raise ValidationError("Учебный сквозной процесс уже добавлен")
        process_id = uid()
        state["processes"].append(
            dict(
                id=process_id,
                name="От заказа до отгрузки · пример",
                example_key="order-to-delivery",
                description=(
                    "Учебный сквозной процесс. Уточните шаги, ответственных "
                    "и показатели по данным компании."
                ),
            )
        )
        titles = [
            "Принять заказ клиента",
            "Определить требования к продукту",
            "Спланировать выпуск",
            "Обеспечить материалы",
            "Изготовить продукцию",
            "Проверить качество",
            "Подготовить комплект документов",
            "Отгрузить и получить обратную связь",
        ]
        steps = [
            dict(
                id=uid(),
                name=name,
                process_id=process_id,
                scenario_id="",
                kind="decision" if i == 5 else "operation",
                x=(i % 4) * 260,
                y=(i // 4) * 190,
                description="Учебный шаг. Опишите вход, результат и критерий завершения.",
            )
            for i, name in enumerate(titles)
        ]
        state["process_steps"].extend(steps)
        state["process_flows"].extend(
            dict(
                id=uid(),
                process_id=process_id,
                scenario_id="",
                from_step_id=a["id"],
                to_step_id=b["id"],
                name="",
            )
            for a, b in zip(steps, steps[1:], strict=False)
        )
        state["process_flows"].append(
            dict(
                id=uid(),
                process_id=process_id,
                scenario_id="",
                from_step_id=steps[5]["id"],
                to_step_id=steps[4]["id"],
                name="Нужна доработка",
            )
        )
