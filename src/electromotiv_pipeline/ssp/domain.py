from __future__ import annotations

import copy
import math
import re
import uuid
from datetime import UTC, datetime
from urllib.parse import urlparse

from .enterprise import (
    NEW_COLLECTIONS,
    REFERENCES,
    UNNAMED,
    organization_issues,
    validate_enterprise,
)

COLLECTIONS = (
    "units",
    "people",
    "processes",
    "products",
    "perspectives",
    "goals",
    "metrics",
    "actions",
    "requirements",
    "documents",
    "facts",
    "observations",
) + NEW_COLLECTIONS
STATUSES = ("unknown", "passed", "failed", "na", "expert")


class ValidationError(ValueError):
    pass


def uid():
    return uuid.uuid4().hex


def now():
    return datetime.now(UTC).isoformat()


def blank(name):
    return {
        "company": {
            "name": name,
            "industry": "",
            "description": "",
            "approved_at": "",
            "approval_revision": None,
        },
        **{key: [] for key in COLLECTIONS},
    }


def demo():
    state = blank("Север Энерго · учебная компания")
    state["company"].update(
        industry="Промышленное производство",
        description=(
            "Демонстрационный кейс: производство аккумуляторных модулей. Все сведения условные."
        ),
    )
    state["perspectives"] = [
        dict(id=i, name=n, color=c)
        for i, n, c in [
            ("fin", "Финансы", "#277e62"),
            ("market", "Клиенты", "#3c6bba"),
            ("ops", "Внутренние бизнес процессы", "#ad763a"),
            ("dev", "Обучение и развитие", "#8661b5"),
        ]
    ]
    state["units"] = [
        dict(id="u1", name="Производство", description="Выпуск и контроль качества"),
        dict(id="u2", name="Коммерческий отдел", description="Продажи и развитие рынка"),
    ]
    state["people"] = [
        dict(
            id="p1",
            name="Анна Смирнова",
            position="Директор по производству",
            unit_id="u1",
            functions="Управление выпуском; контроль качества",
        ),
        dict(
            id="p2",
            name="Михаил Волков",
            position="Коммерческий директор",
            unit_id="u2",
            functions="Продажи; развитие клиентской базы",
        ),
    ]
    state["processes"] = [
        dict(
            id="pr1",
            name="Производство аккумуляторных модулей",
            owner_id="p1",
            unit_id="u1",
            description="Сборка, испытания, контроль качества",
        ),
        dict(
            id="pr2",
            name="Продажи промышленным заказчикам",
            owner_id="p2",
            unit_id="u2",
            description="От запроса до договора",
        ),
    ]
    state["products"] = [
        dict(
            id="prod1",
            name="Аккумуляторный модуль АМ-48",
            code="",
            description="Учебный продукт. Классификация не подтверждена.",
        )
    ]
    state["goals"] = [
        dict(
            id="g1",
            name="Увеличить выручку от промышленных клиентов",
            perspective_id="fin",
            owner_id="p2",
            parent_id="",
            process_id="pr2",
            due="2027-06-30",
            description="Демонстрационная стратегическая цель",
        ),
        dict(
            id="g2",
            name="Расширить портфель заказчиков",
            perspective_id="market",
            owner_id="p2",
            parent_id="g1",
            process_id="pr2",
            due="2027-06-30",
            description="",
        ),
        dict(
            id="g3",
            name="Подготовить доказательства производственных операций",
            perspective_id="ops",
            owner_id="p1",
            parent_id="g1",
            process_id="pr1",
            due="2027-03-31",
            description="Применимость нормативных требований проверяет эксперт",
        ),
        dict(
            id="g4",
            name="Развить компетенции команды",
            perspective_id="dev",
            owner_id="",
            parent_id="g3",
            process_id="",
            due="2027-03-31",
            description="",
        ),
    ]
    state["metrics"] = [
        dict(
            id="m1",
            name="Выручка от промышленных клиентов",
            goal_id="g1",
            owner_id="p2",
            unit="млн ₽",
            baseline=60,
            target=100,
            direction="up",
            frequency="Ежемесячно",
            formula="Сумма выручки за период",
            source="Управленческий учёт",
            due="2027-06-30",
        ),
        dict(
            id="m2",
            name="Активные заказчики",
            goal_id="g2",
            owner_id="p2",
            unit="компаний",
            baseline=8,
            target=15,
            direction="up",
            frequency="Ежемесячно",
            formula="Число клиентов с отгрузкой",
            source="CRM",
            due="2027-06-30",
        ),
    ]
    state["observations"] = [
        dict(id="o1", metric_id="m1", period="2026-10", value=72),
        dict(id="o2", metric_id="m2", period="2026-10", value=10),
    ]
    state["actions"] = [
        dict(
            id="a1",
            name="Подготовить карту производственных операций",
            goal_id="g3",
            requirement_id="r1",
            owner_id="p1",
            process_id="pr1",
            due="2027-01-31",
            status="doing",
            cost=80000,
            result="Согласованная карта операций с подтверждающими документами",
            completion_evidence="",
        ),
        dict(
            id="a2",
            name="Согласовать план развития продаж",
            goal_id="g2",
            requirement_id="",
            owner_id="p2",
            process_id="pr2",
            due="2026-12-15",
            status="todo",
            cost=25000,
            result="Утверждённый план работы с заказчиками",
            completion_evidence="",
        ),
    ]
    state["requirements"] = [
        dict(
            id="r1",
            name="Описать производственные операции",
            product_id="prod1",
            goal_id="g3",
            source="https://portfolio.gisp.gov.ru/pp719v2/i/",
            clause="",
            edition="",
            verified=False,
            status="unknown",
            evidence_ids=[],
            rationale="",
            applicability=(
                "Учебный вопрос для сбора сведений. Не является утверждённым требованием ПП №719."
            ),
        ),
        dict(
            id="r2",
            name="Подтвердить классификацию продукции",
            product_id="prod1",
            goal_id="g3",
            source="https://portfolio.gisp.gov.ru/pp719v2/i/",
            clause="",
            edition="",
            verified=False,
            status="expert",
            evidence_ids=[],
            rationale="Нужна проверка эксперта",
            applicability="Учебный вопрос. Код и применимый раздел необходимо определить.",
        ),
    ]
    return state


def validate(state):
    if not isinstance(state, dict) or not isinstance(state.get("company"), dict):
        raise ValidationError("Некорректная модель компании")
    if not str(state["company"].get("name", "")).strip():
        raise ValidationError("Укажите название компании")
    indexes = _indexes(state)
    _validate_links(state, indexes)
    _validate_measurements(state)
    _validate_goals(state)
    _validate_requirements(state, indexes)
    _validate_work(state)
    _validate_dates(state)
    validate_enterprise(state, ValidationError)
    from .processes import validate_processes

    validate_processes(state)
    from .studio import validate_studio

    validate_studio(state, ValidationError)


def _indexes(state):
    indexes = {}
    all_ids = set()
    for collection in COLLECTIONS:
        rows = state.get(collection)
        if not isinstance(rows, list) or len(rows) > 3000:
            raise ValidationError(f"Некорректный список: {collection}")
        ids = set()
        for row in rows:
            if not isinstance(row, dict) or not isinstance(row.get("id"), str) or not row["id"]:
                raise ValidationError(f"Нет идентификатора: {collection}")
            if row["id"] in ids:
                raise ValidationError(f"Повтор идентификатора: {collection}")
            ids.add(row["id"])
            if row["id"] in all_ids:
                raise ValidationError("Идентификатор повторяется в разных разделах")
            all_ids.add(row["id"])
            if (
                collection not in ("observations", "facts", *UNNAMED)
                and not str(row.get("name", "")).strip()
            ):
                raise ValidationError(f"Заполните название: {collection}")
        indexes[collection] = ids
    return indexes


def _validate_dates(state):
    for collection in COLLECTIONS:
        for row in state[collection]:
            if row.get("due"):
                try:
                    datetime.strptime(row["due"], "%Y-%m-%d")
                except ValueError as exc:
                    raise ValidationError("Срок должен быть корректной датой") from exc
    for observation in state["observations"]:
        if not re.fullmatch(r"\d{4}-\d{2}", observation["period"]):
            raise ValidationError("Период измерения: ГГГГ-ММ")


def _validate_links(state, indexes):
    refs = {
        **REFERENCES,
        "unit_id": "units",
        "owner_id": "people",
        "process_id": "processes",
        "goal_id": "goals",
        "perspective_id": "perspectives",
        "parent_id": "goals",
        "requirement_id": "requirements",
        "product_id": "products",
        "document_id": "documents",
        "metric_id": "metrics",
        "source_fact_id": "facts",
        "source_document_id": "documents",
    }
    for collection in COLLECTIONS:
        for row in state[collection]:
            for field, target in refs.items():
                if row.get(field) and row[field] not in indexes[target]:
                    raise ValidationError(f"Объект ссылается на удалённую запись: {field}")


def _validate_measurements(state):
    for metric in state["metrics"]:
        for field in ("baseline", "target"):
            if not isinstance(metric.get(field), (int, float)) or not math.isfinite(metric[field]):
                raise ValidationError("Исходное и целевое значения должны быть числами")
        if metric.get("direction") not in ("up", "down"):
            raise ValidationError("Укажите направление показателя")
        if (
            state.get("model_version", 1) < 2
            and not metric.get("goal_id")
            and not any(link.get("metric_id") == metric["id"] for link in state["metric_links"])
        ):
            raise ValidationError("Показатель должен быть связан с целью")
        if (metric["direction"] == "up" and metric["target"] < metric["baseline"]) or (
            metric["direction"] == "down" and metric["target"] > metric["baseline"]
        ):
            raise ValidationError("Целевое значение противоречит направлению улучшения")
    periods = set()
    for item in state["observations"]:
        if (
            not item.get("metric_id")
            or not isinstance(item.get("value"), (float, int))
            or not math.isfinite(item["value"])
        ):
            raise ValidationError("Некорректное измерение")
        try:
            datetime.strptime(item.get("period", ""), "%Y-%m")
        except ValueError as exc:
            raise ValidationError("Период измерения: ГГГГ-ММ") from exc
        key = (item["metric_id"], item["period"])
        if key in periods:
            raise ValidationError("На один показатель и период допускается одно измерение")
        periods.add(key)


def _validate_goals(state):
    for goal in state["goals"]:
        if not goal.get("perspective_id"):
            raise ValidationError("Укажите перспективу ССП для цели")
        if state.get("model_version", 1) >= 2:
            continue  # Hierarchy and influence are separate in v2.
        visited = {goal["id"]}
        parent = goal.get("parent_id")
        while parent:
            if parent in visited:
                raise ValidationError("Связи целей образуют цикл")
            visited.add(parent)
            parent = next(g for g in state["goals"] if g["id"] == parent).get("parent_id")


def _validate_requirements(state, indexes):
    for requirement in state["requirements"]:
        if requirement.get("status") not in STATUSES:
            raise ValidationError("Некорректный статус требования")
        if any(i not in indexes["documents"] for i in requirement.get("evidence_ids", [])):
            raise ValidationError("Документ-доказательство не найден")
        if requirement.get("verified"):
            if not all(
                str(requirement.get(k, "")).strip()
                for k in ("source", "clause", "edition", "applicability")
            ):
                raise ValidationError(
                    "Для подтверждённого профиля укажите источник, пункт, редакцию и применимость"
                )
            source = urlparse(str(requirement["source"]))
            if source.scheme not in ("http", "https") or not source.netloc:
                raise ValidationError("Укажите ссылку на нормативный источник")
            if not requirement.get("product_id"):
                raise ValidationError("Для проверенного профиля укажите продукт")
        if requirement.get("status") in ("passed", "failed", "na") and (
            not requirement.get("verified") or not requirement.get("rationale", "").strip()
        ):
            raise ValidationError(
                "Для заключения подтвердите нормативный профиль и обоснуйте решение"
            )
        if requirement.get("status") == "passed" and not requirement.get("evidence_ids"):
            raise ValidationError("Для статуса «выполнено» прикрепите доказательство")


def _validate_work(state):
    for fact in state["facts"]:
        if (
            fact.get("kind") not in ("units", "people", "processes", "products")
            or not fact.get("document_id")
            or not fact.get("quote", "").strip()
            or not fact.get("name", "").strip()
        ):
            raise ValidationError("Факт должен иметь название, тип, документ и цитату")
    for action in state["actions"]:
        if action.get("status") not in ("todo", "doing", "done"):
            raise ValidationError("Некорректный статус мероприятия")
        if (
            not isinstance(action.get("cost", 0), (int, float))
            or not math.isfinite(action.get("cost", 0))
            or action.get("cost", 0) < 0
        ):
            raise ValidationError("Затраты должны быть неотрицательным числом")
        if (
            action.get("status") == "done"
            and not str(action.get("completion_evidence", "")).strip()
        ):
            raise ValidationError("Для завершения мероприятия укажите подтверждение результата")


def diagnostics(state):
    issues = []

    def add(key, title, detail, goal="", requirement=""):
        issues.append(
            dict(id=key, name=title, detail=detail, goal_id=goal, requirement_id=requirement)
        )

    for goal in state["goals"]:
        if not goal.get("owner_id") and not goal.get("owner_position_id"):
            add("owner-" + goal["id"], "Назначить владельца цели", goal["name"], goal["id"])
        if not any(m.get("goal_id") == goal["id"] for m in state["metrics"]) and not any(
            link.get("goal_id") == goal["id"] for link in state["metric_links"]
        ):
            add(
                "metric-" + goal["id"], "Определить показатель достижения", goal["name"], goal["id"]
            )
        if not goal.get("process_id"):
            add("process-" + goal["id"], "Связать цель с процессом", goal["name"], goal["id"])
    for metric in state["metrics"]:
        if not metric.get("owner_id") and not metric.get("owner_position_id"):
            add(
                "metric-owner-" + metric["id"],
                "Назначить ответственного за показатель",
                metric["name"],
                metric.get("goal_id", ""),
            )
        if not metric.get("source") or not metric.get("formula"):
            add(
                "source-" + metric["id"],
                "Определить расчёт и источник данных",
                metric["name"],
                metric.get("goal_id", ""),
            )
    for req in state["requirements"]:
        if req["status"] not in ("passed", "na"):
            add(
                "req-" + req["id"],
                "Подготовить сведения для проверки",
                req["name"],
                req.get("goal_id", ""),
                req["id"],
            )
    for process in state["processes"]:
        if not process.get("owner_id") and not process.get("owner_position_id"):
            add("pr-" + process["id"], "Назначить владельца процесса", process["name"])
    for action in state["actions"]:
        if (
            action["status"] != "done"
            and not action.get("owner_id")
            and not action.get("owner_position_id")
        ):
            add(
                "action-" + action["id"],
                "Назначить исполнителя мероприятия",
                action["name"],
                action.get("goal_id", ""),
            )
    return issues + organization_issues(state)


def metric_result(state, metric):
    values = sorted(
        (o for o in state["observations"] if o["metric_id"] == metric["id"]),
        key=lambda o: o["period"],
    )
    if not values:
        return dict(actual=None, progress=None, period=None)
    actual = values[-1]["value"]
    target = next(
        (
            plan["value"]
            for plan in state["metric_plans"]
            if plan["metric_id"] == metric["id"] and plan["period"] == values[-1]["period"]
        ),
        metric["target"],
    )
    span = target - metric["baseline"]
    if span:
        progress = max(0, min(100, (actual - metric["baseline"]) / span * 100))
    else:
        progress = (
            100 if (actual >= target if metric["direction"] == "up" else actual <= target) else 0
        )
    return dict(actual=actual, progress=round(progress), period=values[-1]["period"], target=target)


def enrich(state):
    result = copy.deepcopy(state)
    result["diagnostics"] = diagnostics(state)
    result["metric_results"] = {m["id"]: metric_result(state, m) for m in state["metrics"]}
    result["goal_results"] = goal_results(state, result["metric_results"])
    return result


def goal_results(state, measurements):
    result = {}
    for goal in state["goals"]:
        links = [r for r in state["metric_links"] if r["goal_id"] == goal["id"]]
        available = [
            r for r in links if measurements.get(r["metric_id"], {}).get("progress") is not None
        ]
        progress = None
        if available:
            total = sum(r["weight"] for r in available)
            progress = round(
                sum(measurements[r["metric_id"]]["progress"] * r["weight"] for r in available)
                / total
            )
        result[goal["id"]] = dict(progress=progress, measured=len(available), total=len(links))
    return result
