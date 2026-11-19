"""Named customer acceptance of immutable, versioned consulting deliverables."""

import json

from .access import authorize
from .diagnosis import model
from .domain import ValidationError, now, uid
from .store import ConflictError


def initialize(db):
    db.executescript("""
        CREATE TABLE IF NOT EXISTS deliverables(
            project_id TEXT NOT NULL REFERENCES projects(id), id TEXT NOT NULL,
            version INTEGER NOT NULL, status TEXT NOT NULL, payload TEXT NOT NULL,
            PRIMARY KEY(project_id,id));
        CREATE TABLE IF NOT EXISTS acceptance_events(
            id INTEGER PRIMARY KEY, project_id TEXT NOT NULL, deliverable_id TEXT NOT NULL,
            version INTEGER NOT NULL, at TEXT NOT NULL, actor_id TEXT NOT NULL,
            actor TEXT NOT NULL, action TEXT NOT NULL, note TEXT NOT NULL, snapshot TEXT NOT NULL);
    """)


def required(data, key, limit=5000):
    value = data.get(key)
    if not isinstance(value, str) or not value.strip() or len(value) > limit:
        raise ValidationError("Заполните поле: " + key)
    return value.strip()


class AcceptanceService:
    def __init__(self, store):
        self.store = store

    def describe(self, project, user):
        with self.store.connect() as db:
            scoped = authorize(db, project, user)
            items = [
                dict(r, payload=json.loads(r["payload"]))
                for r in db.execute(
                    "SELECT * FROM deliverables WHERE project_id=? ORDER BY rowid", (project,)
                )
            ]
            for item in items:
                item["history"] = [
                    dict(r, snapshot=json.loads(r["snapshot"]))
                    for r in db.execute(
                        "SELECT version,at,actor,action,note,snapshot FROM acceptance_events "
                        "WHERE project_id=? AND deliverable_id=? ORDER BY id",
                        (project, item["id"]),
                    )
                ]
            return dict(
                role=scoped["role"],
                user_id=user["id"],
                items=items,
                reviewers=[
                    dict(r)
                    for r in db.execute(
                        "SELECT u.id,u.name FROM users u JOIN project_memberships m ON "
                        "u.id=m.user_id "
                        "WHERE m.project_id=? ORDER BY u.name",
                        (project,),
                    )
                ],
            )

    def command(self, project, user, data):
        action = data.get("action")
        if action not in ("create", "revise", "submit", "comment", "return", "accept"):
            raise ValidationError("Неизвестное действие приёмки")
        with self.store.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            authorize(db, project, user, write=action in ("create", "revise", "submit"))
            if action == "create":
                return self.create(db, project, user, data)
            row = db.execute(
                "SELECT * FROM deliverables WHERE project_id=? AND id=?", (project, data.get("id"))
            ).fetchone()
            if not row:
                raise KeyError("Результат не найден")
            if type(data.get("version")) is not int or data["version"] != row["version"]:
                raise ConflictError("Результат изменился. Обновите страницу.")
            payload = json.loads(row["payload"])
            status = row["status"]
            note = ""
            if action == "revise":
                if status not in ("draft", "returned"):
                    raise ValidationError("Для доработки результат должен быть возвращён")
                payload = self.payload(db, project, data)
                status = "draft"
            elif action == "submit":
                if status != "draft":
                    raise ValidationError("Передать можно только черновик")
                self.reviewer(db, project, payload["reviewer_id"])
                payload["submitted_model"] = model(db, project)
                status = "submitted"
            else:
                if status != "submitted":
                    raise ValidationError("Результат сейчас не находится на приёмке")
                if action in ("return", "accept") and payload["reviewer_id"] != user["id"]:
                    raise PermissionError("Решение принимает назначенный представитель заказчика")
                note = required(data, "note")
                if action != "comment":
                    status = "accepted" if action == "accept" else "returned"
            self.write(
                db, project, row["id"], row["version"] + 1, status, payload, user, action, note
            )

    def create(self, db, project, user, data):
        self.write(
            db, project, uid(), 1, "draft", self.payload(db, project, data), user, "create", ""
        )

    @staticmethod
    def reviewer(db, project, reviewer):
        if (
            not isinstance(reviewer, str)
            or not db.execute(
                "SELECT 1 FROM project_memberships WHERE project_id=? AND user_id=?",
                (project, reviewer),
            ).fetchone()
        ):
            raise ValidationError("Выберите представителя заказчика среди участников проекта")

    def payload(self, db, project, data):
        payload = {k: required(data, k) for k in ("name", "content", "criteria", "reviewer_id")}
        self.reviewer(db, project, payload["reviewer_id"])
        return payload

    @staticmethod
    def write(db, project, key, version, status, payload, user, action, note):
        raw = json.dumps(payload, ensure_ascii=False)
        db.execute(
            "INSERT INTO deliverables VALUES(?,?,?,?,?) ON CONFLICT(project_id,id) "
            "DO UPDATE SET version=excluded.version,status=excluded.status,"
            "payload=excluded.payload",
            (project, key, version, status, raw),
        )
        db.execute(
            "INSERT INTO acceptance_events(project_id,deliverable_id,version,at,"
            "actor_id,actor,action,note,snapshot) VALUES(?,?,?,?,?,?,?,?,?)",
            (
                project,
                key,
                version,
                now(),
                user["id"],
                user["name"],
                action,
                note,
                json.dumps(dict(status=status, payload=payload), ensure_ascii=False),
            ),
        )
