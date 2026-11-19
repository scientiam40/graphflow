"""Resource approval, append-only review corrections and responsible users' inbox."""

import json
from collections import defaultdict
from datetime import date, timedelta

from .acceptance import required
from .access import authorize
from .diagnosis import date_value, model
from .domain import ValidationError, now
from .execution import closed, initiative_issues, load, pending_decisions, portfolio
from .implementation import digest
from .store import ConflictError
from .strategy import number, rows, text


def initialize(db):
    db.executescript("""
        CREATE TABLE IF NOT EXISTS portfolio_controls(
            project_id TEXT PRIMARY KEY REFERENCES projects(id), version INTEGER NOT NULL,
            payload TEXT NOT NULL, approved_context TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS portfolio_control_events(
            id INTEGER PRIMARY KEY, project_id TEXT NOT NULL, at TEXT NOT NULL, actor TEXT NOT NULL,
            action TEXT NOT NULL, version INTEGER NOT NULL, snapshot TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS review_corrections(
            project_id TEXT NOT NULL, review_id TEXT NOT NULL, version INTEGER NOT NULL,
            at TEXT NOT NULL, actor TEXT NOT NULL, reason TEXT NOT NULL, snapshot TEXT NOT NULL,
            PRIMARY KEY(project_id,review_id,version));
        CREATE TABLE IF NOT EXISTS reminder_receipts(
            project_id TEXT NOT NULL, user_id TEXT NOT NULL, reference TEXT NOT NULL,
            at TEXT NOT NULL, PRIMARY KEY(project_id,user_id,reference));
    """)


def controls(db, project):
    row = db.execute("SELECT * FROM portfolio_controls WHERE project_id=?", (project,)).fetchone()
    return (
        dict(row, payload=json.loads(row["payload"]))
        if row
        else dict(
            version=0, payload=dict(budget=0, capacities=[], allocations=[]), approved_context=""
        )
    )


def context(state, initiatives, payload):
    return digest(dict(initiatives=initiatives, controls=payload, people=state["people"]))


def validate(payload, state, initiatives, members):
    if not isinstance(payload, dict) or set(payload) != {"budget", "capacities", "allocations"}:
        raise ValidationError("Некорректный ресурсный план")
    if not number(payload["budget"], 0, 1e15):
        raise ValidationError("Укажите доступный бюджет")
    rows(payload["capacities"], ("id", "weekly_hours", "user_id"), limit=300)
    rows(
        payload["allocations"],
        ("id", "initiative_id", "person_id", "start", "end", "weekly_hours"),
        limit=500,
    )
    people = {p["id"] for p in state["people"]}
    ids = {i["id"] for i in initiatives}
    for capacity in payload["capacities"]:
        if (
            capacity["id"] not in people
            or not number(capacity["weekly_hours"], 0, 168)
            or not isinstance(capacity["user_id"], str)
            or (capacity["user_id"] and capacity["user_id"] not in members)
        ):
            raise ValidationError("Проверьте сотрудника, учётную запись и доступные часы")
    for allocation in payload["allocations"]:
        if (
            allocation["initiative_id"] not in ids
            or allocation["person_id"] not in people
            or not number(allocation["weekly_hours"], 0, 168)
        ):
            raise ValidationError("Проверьте инициативу, сотрудника и часы загрузки")
        for key in ("start", "end"):
            if not isinstance(allocation[key], str) or not allocation[key]:
                raise ValidationError("Укажите начало и конец загрузки")
            date_value(allocation[key])
        if allocation["start"] > allocation["end"]:
            raise ValidationError("Конец загрузки раньше начала")
        if (
            date.fromisoformat(allocation["end"]) - date.fromisoformat(allocation["start"])
        ).days > 3660:
            raise ValidationError("Период загрузки не должен превышать десять лет")


def conflicts(state, initiatives, payload):
    result = []
    total = sum(i["budget"] for i in initiatives)
    if total > payload["budget"]:
        result.append(f"Бюджет превышен на {total - payload['budget']:g}")
    capacities = {c["id"]: c["weekly_hours"] for c in payload["capacities"]}
    people = {p["id"]: p["name"] for p in state["people"]}
    allocation_groups = defaultdict(list)
    # Weekly reservations are conservative: a partial week reserves the stated weekly hours.
    weeks = defaultdict(float)
    for a in payload["allocations"]:
        allocation_groups[a["initiative_id"]].append(a)
        start, end = date.fromisoformat(a["start"]), date.fromisoformat(a["end"])
        week = start - timedelta(days=start.weekday())
        while week <= end:
            weeks[a["person_id"], week] += a["weekly_hours"]
            week += timedelta(days=7)
    for (person, week), hours in sorted(weeks.items(), key=lambda r: (r[0][1], r[0][0])):
        available = capacities.get(person, 0)
        if hours > available:
            result.append(
                f"Перегрузка: {people.get(person, person)}, неделя {week}: "
                f"{hours:g} ч при доступных {available:g} ч"
            )
    by_id = {i["id"]: i for i in initiatives}
    for item in initiatives:
        result.extend(
            f"{item['name']}: {issue}"
            for issue in initiative_issues(state, dict(initiatives=[item]))[item["id"]]
        )
        allocations = allocation_groups[item["id"]]
        if not allocations:
            result.append(item["name"] + ": не запланированы трудовые ресурсы")
        if any(a["end"] > item["due"] for a in allocations):
            result.append(item["name"] + ": загрузка выходит за срок инициативы")
        start = min((a["start"] for a in allocations), default="")
        for dep in item["depends_on"]:
            if dep not in by_id or (start and by_id[dep]["due"] >= start):
                result.append(item["name"] + ": начало конфликтует со сроком зависимости " + dep)
    return result


class GovernanceService:
    def __init__(self, store):
        self.store = store

    def describe(self, project, user):
        with self.store.connect() as db:
            db.execute("BEGIN")
            scoped = authorize(db, project, user)
            state, current = model(db, project), controls(db, project)
            initiatives = load(db, project)["payload"]["initiatives"]
            pending = pending_decisions(closed(db, project), state)
            today = date.today().isoformat()
            overdue = [dict(d, overdue=True) for d in pending if d["due"] and d["due"] < today]
            owners = {c["id"]: c["user_id"] for c in current["payload"]["capacities"]}
            receipts = {
                r[0]
                for r in db.execute(
                    "SELECT reference FROM reminder_receipts WHERE project_id=? AND user_id=?",
                    (project, user["id"]),
                )
            }
            reminders = [
                dict(
                    d,
                    reminder_id=d["reference"] + ":" + d["due"],
                    read=d["reference"] + ":" + d["due"] in receipts,
                )
                for d in overdue
                if owners.get(d["owner_id"]) == user["id"]
            ]
            stamp = context(state, initiatives, current["payload"])
            return dict(
                current,
                role=scoped["role"],
                context=stamp,
                approval_current=bool(current["approved_context"] == stamp),
                conflicts=conflicts(state, initiatives, current["payload"]),
                blocked=portfolio(state, dict(initiatives=initiatives)),
                overdue=overdue,
                reminders=reminders,
                people=state["people"],
                initiatives=initiatives,
                members=[
                    dict(r)
                    for r in db.execute(
                        "SELECT u.id,u.name FROM users u JOIN "
                        "project_memberships m ON u.id=m.user_id WHERE m.project_id=?",
                        (project,),
                    )
                ],
                reviews=[
                    dict(r, snapshot=json.loads(r["snapshot"]))
                    for r in db.execute(
                        "SELECT review_id,at,actor,review_payload,snapshot "
                        "FROM management_reviews WHERE project_id=? ORDER BY version",
                        (project,),
                    )
                ],
                corrections=[
                    dict(r, snapshot=json.loads(r["snapshot"]))
                    for r in db.execute(
                        "SELECT * FROM review_corrections WHERE project_id=? "
                        "ORDER BY review_id,version",
                        (project,),
                    )
                ],
                history=[
                    dict(r, snapshot=json.loads(r["snapshot"]))
                    for r in db.execute(
                        "SELECT version,at,actor,action,snapshot FROM portfolio_control_events "
                        "WHERE project_id=? ORDER BY id DESC LIMIT 100",
                        (project,),
                    )
                ],
            )

    def command(self, project, user, data):
        action = data.get("action")
        if action not in ("save", "approve", "correct", "read"):
            raise ValidationError("Неизвестное действие контроля исполнения")
        with self.store.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            authorize(db, project, user, manage=action != "read")
            if action == "correct":
                return self.correct(db, project, user, data)
            if action == "read":
                return self.read(db, project, user, data)
            current = controls(db, project)
            if type(data.get("version")) is not int or data["version"] != current["version"]:
                raise ConflictError("Ресурсный план изменился")
            state = model(db, project)
            initiatives = load(db, project)["payload"]["initiatives"]
            payload = data.get("payload") if action == "save" else current["payload"]
            members = {
                r[0]
                for r in db.execute(
                    "SELECT user_id FROM project_memberships WHERE project_id=?", (project,)
                )
            }
            validate(payload, state, initiatives, members)
            stamp = context(state, initiatives, payload)
            approved = ""
            if action == "approve":
                if data.get("context") != stamp:
                    raise ConflictError("Состав инициатив или ресурсы изменились")
                issues = conflicts(state, initiatives, payload)
                if not initiatives or issues:
                    raise ValidationError(issues[0] if issues else "Добавьте инициативы")
                approved = stamp
            version = current["version"] + 1
            db.execute(
                "INSERT INTO portfolio_controls VALUES(?,?,?,?) ON CONFLICT(project_id) "
                "DO UPDATE SET version=excluded.version,payload=excluded.payload,"
                "approved_context=excluded.approved_context",
                (project, version, json.dumps(payload, ensure_ascii=False), approved),
            )
            db.execute(
                "INSERT INTO portfolio_control_events(project_id,at,actor,action,version,snapshot) "
                "VALUES(?,?,?,?,?,?)",
                (
                    project,
                    now(),
                    user["name"],
                    action,
                    version,
                    json.dumps(
                        dict(payload=payload, initiatives=initiatives, approved=approved),
                        ensure_ascii=False,
                    ),
                ),
            )

    @staticmethod
    def correct(db, project, user, data):
        key = required(data, "review_id", 64)
        original = db.execute(
            "SELECT snapshot FROM management_reviews WHERE project_id=? AND review_id=?",
            (project, key),
        ).fetchone()
        if not original:
            raise KeyError("Закрытый обзор не найден")
        latest = (
            db.execute(
                "SELECT MAX(version) FROM review_corrections WHERE project_id=? AND review_id=?",
                (project, key),
            ).fetchone()[0]
            or 0
        )
        if type(data.get("version")) is not int or data["version"] != latest:
            raise ConflictError("Уточнение протокола уже изменилось")
        reason, summary = required(data, "reason"), required(data, "summary")
        explanations = data.get("explanations")
        basis = json.loads(original["snapshot"])
        previous = db.execute(
            "SELECT snapshot FROM review_corrections WHERE project_id=? "
            "AND review_id=? AND version=?",
            (project, key, latest),
        ).fetchone()
        if previous:
            basis = json.loads(previous["snapshot"])
        if (
            not isinstance(explanations, dict)
            or any(not text(k) or not text(v) for k, v in explanations.items())
            or not set(explanations) <= {m["id"] for m in basis["basis"]["metrics"]}
        ):
            raise ValidationError("Пояснения должны относиться к показателям исходного протокола")
        basis["review"]["summary"] = summary
        basis["review"]["explanations"].update(explanations)
        from .execution import close_issues

        issues = close_issues(basis["review"], basis["basis"])
        if issues:
            raise ValidationError(issues[0])
        db.execute(
            "INSERT INTO review_corrections VALUES(?,?,?,?,?,?,?)",
            (
                project,
                key,
                latest + 1,
                now(),
                user["name"],
                reason,
                json.dumps(basis, ensure_ascii=False),
            ),
        )

    @staticmethod
    def read(db, project, user, data):
        reference = required(data, "reference", 180)
        current, state = controls(db, project), model(db, project)
        people = {c["id"] for c in current["payload"]["capacities"] if c["user_id"] == user["id"]}
        valid = {
            d["reference"] + ":" + d["due"]
            for d in pending_decisions(closed(db, project), state)
            if d["owner_id"] in people and d["due"] and d["due"] < date.today().isoformat()
        }
        if reference not in valid:
            raise KeyError("Напоминание не найдено")
        db.execute(
            "INSERT OR IGNORE INTO reminder_receipts VALUES(?,?,?,?)",
            (project, user["id"], reference, now()),
        )
