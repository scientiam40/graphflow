"""Initiatives and monthly management reviews over canonical SSP goals and tasks."""

from __future__ import annotations

import hashlib
import json
import re

from .access import authorize
from .diagnosis import date_value, model
from .domain import ValidationError, metric_result, now
from .store import ConflictError
from .strategy import context as strategy_context
from .strategy import load as strategy_load
from .strategy import number, rows, text


def initialize(db):
    db.executescript("""
        CREATE TABLE IF NOT EXISTS strategy_delivery(
            project_id TEXT PRIMARY KEY REFERENCES projects(id), version INTEGER NOT NULL,
            payload TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS delivery_events(
            id INTEGER PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id),
            version INTEGER NOT NULL, at TEXT NOT NULL, actor TEXT NOT NULL,
            actor_id TEXT NOT NULL, action TEXT NOT NULL, snapshot TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS management_reviews(
            project_id TEXT NOT NULL REFERENCES projects(id), review_id TEXT NOT NULL,
            version INTEGER NOT NULL, at TEXT NOT NULL, actor TEXT NOT NULL,
            baseline TEXT NOT NULL, review_payload TEXT NOT NULL, decision_states TEXT NOT NULL,
            snapshot TEXT NOT NULL,
            PRIMARY KEY(project_id,review_id));
    """)


def load(db, project):
    row = db.execute("SELECT * FROM strategy_delivery WHERE project_id=?", (project,)).fetchone()
    return (
        dict(row, payload=json.loads(row["payload"]))
        if row
        else dict(version=0, payload=dict(initiatives=[], reviews=[]))
    )


def closed(db, project):
    return {
        r["review_id"]: dict(
            r, review=json.loads(r["review_payload"]), states=json.loads(r["decision_states"])
        )
        for r in db.execute(
            "SELECT review_id,version,at,actor,baseline,review_payload,decision_states "
            "FROM management_reviews WHERE project_id=? ORDER BY version",
            (project,),
        )
    }


def references(values, allowed, label):
    if (
        not isinstance(values, list)
        or len(values) > 300
        or any(not isinstance(v, str) for v in values)
        or len(values) != len(set(values))
    ):
        raise ValidationError("Некорректный список: " + label)
    if not set(values) <= set(allowed):
        raise ValidationError("Недоступная ссылка в текущем проекте: " + label)


def validate(payload, state, accepted):
    if not isinstance(payload, dict) or set(payload) != {"initiatives", "reviews"}:
        raise ValidationError("Некорректный план исполнения")
    ids = rows(
        payload["initiatives"],
        (
            "id",
            "name",
            "goal_ids",
            "action_ids",
            "owner_id",
            "due",
            "budget",
            "resources",
            "result",
            "depends_on",
        ),
        limit=200,
    )
    rows(payload["reviews"], ("id", "period", "summary", "explanations", "decisions"), limit=200)
    indexes = {
        key: {r["id"] for r in state[key]} for key in ("goals", "actions", "people", "metrics")
    }
    for item in payload["initiatives"]:
        if any(not text(item[k]) for k in ("name", "owner_id", "due", "resources", "result")):
            raise ValidationError("Текст инициативы должен содержать до 5000 символов")
        if not number(item["budget"], 0, 1e15):
            raise ValidationError("Бюджет должен быть конечным неотрицательным числом")
        date_value(item["due"])
        references(item["goal_ids"], indexes["goals"], "цели инициативы")
        references(item["action_ids"], indexes["actions"], "задачи инициативы")
        references(item["depends_on"], ids - {item["id"]}, "зависимости инициативы")
        if item["owner_id"] and item["owner_id"] not in indexes["people"]:
            raise ValidationError("Ответственный отсутствует в текущем проекте")
    validate_cycles(payload["initiatives"])
    periods = set()
    present = {r["id"]: r for r in payload["reviews"]}
    for key, record in accepted.items():
        if present.get(key) != record["review"]:
            raise ValidationError("Закрытый обзор неизменяем. Его снимок сохранён в истории.")
    for review in payload["reviews"]:
        validate_review(review, indexes, periods, review["id"] in accepted, accepted)


def validate_cycles(initiatives):
    links = {i["id"]: i["depends_on"] for i in initiatives}
    seen, active = set(), set()

    def visit(key):
        if key in active:
            raise ValidationError("Зависимости инициатив образуют цикл")
        if key in seen:
            return
        active.add(key)
        for dep in links[key]:
            visit(dep)
        active.remove(key)
        seen.add(key)

    for key in links:
        visit(key)


def validate_review(review, indexes, periods, immutable, accepted):
    if not text(review["period"]) or not text(review["summary"]):
        raise ValidationError("Некорректный период или итог обзора")
    if review["period"]:
        if not re.fullmatch(r"\d{4}-(0[1-9]|1[0-2])", review["period"]):
            raise ValidationError("Период обзора должен иметь формат ГГГГ-ММ")
        date_value(review["period"] + "-01")
        if review["period"] in periods:
            raise ValidationError("Обзор за этот месяц уже существует")
        periods.add(review["period"])
    notes = review["explanations"]
    if not isinstance(notes, dict) or any(not text(k) or not text(v) for k, v in notes.items()):
        raise ValidationError("Некорректные объяснения отклонений")
    if not immutable and not set(notes) <= indexes["metrics"]:
        raise ValidationError("Показатель объяснения отсутствует в проекте")
    rows(
        review["decisions"],
        ("id", "name", "owner_id", "due", "action_id", "check_result", "followup_id"),
    )
    originals = {
        rid + ":" + d["id"]
        for rid, record in accepted.items()
        for d in record["review"]["decisions"]
        if not d["followup_id"]
    }
    followups = set()
    assessed = {
        d["followup_id"] or rid + ":" + d["id"]
        for rid, record in accepted.items()
        for d in record["review"]["decisions"]
        if record["states"].get(d["id"]) == "done" and d["check_result"].strip()
    }
    for decision in review["decisions"]:
        if any(not text(v) for v in decision.values()):
            raise ValidationError("Некорректные поля решения обзора")
        date_value(decision["due"])
        if not immutable:
            if decision["followup_id"] and decision["followup_id"] in assessed:
                raise ValidationError(
                    "Проверка этого поручения уже зафиксирована в закрытом обзоре"
                )
            if decision["followup_id"] and decision["followup_id"] in followups:
                raise ValidationError("Проверка одного поручения повторяется в обзоре")
            followups.add(decision["followup_id"])
            if decision["followup_id"] and decision["followup_id"] not in originals:
                raise ValidationError("Исходное решение отсутствует в закрытых обзорах проекта")
            for field, collection in (("owner_id", "people"), ("action_id", "actions")):
                if decision[field] and decision[field] not in indexes[collection]:
                    raise ValidationError("Решение связано с недоступным сотрудником или задачей")


def metrics_for_period(state, period):
    filtered = dict(state, observations=[o for o in state["observations"] if o["period"] == period])
    result = []
    for metric in state["metrics"]:
        value = metric_result(filtered, metric)
        actual = value["actual"]
        target = next(
            (
                p["value"]
                for p in state["metric_plans"]
                if p["metric_id"] == metric["id"] and p["period"] == period
            ),
            metric["target"],
        )
        off = actual is not None and (
            actual < target if metric["direction"] == "up" else actual > target
        )
        result.append(
            dict(
                id=metric["id"],
                name=metric["name"],
                unit=metric["unit"],
                actual=actual,
                target=target,
                missing=actual is None,
                off_track=off,
            )
        )
    return result


def portfolio(state, payload):
    tasks = {a["id"]: a for a in state["actions"]}
    progress = {}
    for item in payload["initiatives"]:
        total = len(item["action_ids"])
        done = sum(tasks.get(key, {}).get("status") == "done" for key in item["action_ids"])
        progress[item["id"]] = dict(
            total=total, done=done, percent=round(100 * done / total, 1) if total else None
        )
    links = {i["id"]: i["depends_on"] for i in payload["initiatives"]}
    cached = {}

    def blocked(key, trail):
        if key in cached:
            return cached[key]
        if key in trail:
            return True
        cached[key] = any(
            not progress.get(dep, {}).get("total")
            or progress[dep]["done"] != progress[dep]["total"]
            or blocked(dep, trail | {key})
            for dep in links.get(key, [])
        )
        return cached[key]

    for key in progress:
        progress[key]["blocked"] = blocked(key, set())
    return progress


def initiative_issues(state, payload):
    result = {}
    indexes = {key: {r["id"] for r in state[key]} for key in ("goals", "actions", "people")}
    for item in payload["initiatives"]:
        problems = []
        if any(not item[k].strip() for k in ("name", "owner_id", "due", "resources", "result")):
            problems.append("Укажите название, ответственного, срок, ресурсы и ожидаемый эффект")
        if not item["goal_ids"] or not item["action_ids"]:
            problems.append("Свяжите инициативу с целями и задачами")
        if (
            not set(item["goal_ids"]) <= indexes["goals"]
            or not set(item["action_ids"]) <= indexes["actions"]
            or (item["owner_id"] and item["owner_id"] not in indexes["people"])
        ):
            problems.append("Связанные данные удалены; исправьте ссылки")
        result[item["id"]] = problems
    return result


def review_basis(db, project, state, payload, review):
    strategy = strategy_load(db, project)
    try:
        stamp, evidence, _, _ = strategy_context(db, project, strategy["payload"])
        active = bool(strategy["approved_at"] and strategy["baseline"] == stamp)
    except ValidationError:
        evidence, active = {}, False
    task_ids = {key for i in payload["initiatives"] for key in i["action_ids"]}
    task_ids.update(
        d["action_id"]
        for r in payload["reviews"]
        if r["period"] <= review["period"]
        for d in r["decisions"]
        if d["action_id"]
    )
    basis = dict(
        review_id=review["id"],
        period=review["period"],
        strategy=dict(
            version=strategy["version"],
            active=active,
            payload=strategy["payload"],
            evidence=evidence,
        ),
        metrics=metrics_for_period(state, review["period"]),
        metric_definitions=state["metrics"],
        metric_links=state["metric_links"],
        observations=[o for o in state["observations"] if o["period"] == review["period"]],
        plans=[p for p in state["metric_plans"] if p["period"] == review["period"]],
        tasks={a["id"]: a for a in state["actions"] if a["id"] in task_ids},
        goals={g["id"]: g for g in state["goals"]},
        people={p["id"]: p for p in state["people"]},
        initiatives=payload["initiatives"],
    )
    digest = hashlib.sha256(
        json.dumps(basis, sort_keys=True, ensure_ascii=False).encode()
    ).hexdigest()
    return digest, basis


def close_issues(review, basis):
    result = []
    if not basis["strategy"]["active"]:
        result.append("Сначала согласуйте актуальное стратегическое решение")
    if not review["period"] or not review["summary"].strip():
        result.append("Укажите месяц и итог управленческого обзора")
    if not basis["metrics"]:
        result.append("Добавьте показатели для контроля стратегии")
    for metric in basis["metrics"]:
        if (metric["missing"] or metric["off_track"]) and not review["explanations"].get(
            metric["id"], ""
        ).strip():
            result.append("Объясните отклонение или отсутствие факта: " + metric["name"])
    for decision in review["decisions"]:
        if not all(decision[k].strip() for k in ("name", "owner_id", "due", "action_id")):
            result.append("У решения должны быть содержание, ответственный, срок и задача")
        task = basis["tasks"].get(decision["action_id"], {})
        if task.get("status") == "done" and not decision["check_result"].strip():
            result.append("Оцените эффект выполненного решения: " + decision["name"])
    return result


def pending_decisions(accepted, state):
    tasks = {a["id"]: a for a in state["actions"]}
    originals, latest, assessed = {}, {}, set()
    for rid, record in accepted.items():
        for decision in record["review"]["decisions"]:
            ref = decision["followup_id"] or rid + ":" + decision["id"]
            if not decision["followup_id"]:
                originals[ref] = dict(decision, period=record["review"]["period"])
            latest[ref] = decision
            if record["states"].get(decision["id"]) == "done" and decision["check_result"].strip():
                assessed.add(ref)
    result = []
    for ref, original in originals.items():
        if ref in assessed:
            continue
        decision = latest[ref]
        task = tasks.get(decision["action_id"])
        result.append(
            dict(
                original,
                reference=ref,
                action_id=decision["action_id"],
                owner_id=decision["owner_id"],
                due=decision["due"],
                task_status=task["status"] if task else "missing",
            )
        )
    return result


class ExecutionService:
    def __init__(self, store):
        self.store = store

    def describe(self, project, user):
        with self.store.connect() as db:
            db.execute("BEGIN")
            scoped = authorize(db, project, user)
            current = load(db, project)
            state, accepted = model(db, project), closed(db, project)
            current.update(
                role=scoped["role"],
                portfolio=portfolio(state, current["payload"]),
                initiative_issues=initiative_issues(state, current["payload"]),
                goals=state["goals"],
                people=state["people"],
                actions=state["actions"],
                reviews={},
                pending=pending_decisions(accepted, state),
            )
            current["history"] = [
                dict(r)
                for r in db.execute(
                    "SELECT version,at,actor,action FROM delivery_events "
                    "WHERE project_id=? ORDER BY id DESC LIMIT 30",
                    (project,),
                )
            ]
            for review in current["payload"]["reviews"]:
                stamp, basis = review_basis(db, project, state, current["payload"], review)
                record = accepted.get(review["id"])
                current["reviews"][review["id"]] = dict(
                    context=stamp,
                    metrics=basis["metrics"],
                    issues=close_issues(review, basis),
                    closed=bool(record),
                    at=record["at"] if record else "",
                    actor=record["actor"] if record else "",
                    basis_changed=bool(record and record["baseline"] != stamp),
                )
            return current

    def command(self, project, user, data):
        if data.get("action") not in ("save", "close"):
            raise ValidationError("Неизвестное действие исполнения стратегии")
        with self.store.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            authorize(db, project, user, write=True, manage=data["action"] == "close")
            old = load(db, project)
            if type(data.get("version")) is not int or data["version"] != old["version"]:
                raise ConflictError("План исполнения изменился. Загрузите актуальную версию.")
            payload = data.get("payload") if data["action"] == "save" else old["payload"]
            state, accepted = model(db, project), closed(db, project)
            validate(payload, state, accepted)
            if data["action"] == "close":
                self.close(db, project, user, data, old, state, accepted)
            elif payload != old["payload"]:
                self.write(db, project, user, old["version"] + 1, payload, "save")

    def close(self, db, project, user, data, old, state, accepted):
        review = next(
            (r for r in old["payload"]["reviews"] if r["id"] == data.get("review_id")), None
        )
        if not review:
            raise KeyError("Обзор не найден")
        if review["id"] in accepted:
            raise ValidationError("Обзор уже закрыт")
        stamp, basis = review_basis(db, project, state, old["payload"], review)
        if data.get("context") != stamp:
            raise ConflictError("Данные обзора изменились. Обновите страницу перед закрытием.")
        issues = close_issues(review, basis)
        if issues:
            raise ValidationError(issues[0])
        snapshot = dict(review=review, basis=basis)
        db.execute(
            "INSERT INTO management_reviews VALUES(?,?,?,?,?,?,?,?,?)",
            (
                project,
                review["id"],
                old["version"] + 1,
                now(),
                user["name"],
                stamp,
                json.dumps(review, ensure_ascii=False),
                json.dumps(
                    {
                        d["id"]: basis["tasks"].get(d["action_id"], {}).get("status", "missing")
                        for d in review["decisions"]
                    }
                ),
                json.dumps(snapshot, ensure_ascii=False),
            ),
        )
        self.write(db, project, user, old["version"] + 1, old["payload"], "close")

    @staticmethod
    def write(db, project, user, version, payload, action):
        db.execute(
            "INSERT INTO strategy_delivery VALUES(?,?,?) ON CONFLICT(project_id) "
            "DO UPDATE SET version=excluded.version,payload=excluded.payload",
            (project, version, json.dumps(payload, ensure_ascii=False)),
        )
        db.execute(
            "INSERT INTO delivery_events(project_id,version,at,actor,actor_id,action,snapshot) "
            "VALUES(?,?,?,?,?,?,?)",
            (
                project,
                version,
                now(),
                user["name"],
                user["id"],
                action,
                json.dumps(payload, ensure_ascii=False),
            ),
        )

    def snapshot(self, project, user, review_id):
        with self.store.connect() as db:
            authorize(db, project, user)
            row = db.execute(
                "SELECT snapshot FROM management_reviews WHERE project_id=? AND review_id=?",
                (project, review_id),
            ).fetchone()
            if not row:
                raise KeyError("Закрытый обзор не найден")
            return json.loads(row["snapshot"])

    def history(self, project, user, version):
        with self.store.connect() as db:
            authorize(db, project, user)
            row = db.execute(
                "SELECT snapshot FROM delivery_events WHERE project_id=? AND version=?",
                (project, version),
            ).fetchone()
            if not row:
                raise KeyError("Версия плана не найдена")
            return json.loads(row["snapshot"])
