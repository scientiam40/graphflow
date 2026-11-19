"""Company identity and the first approval gate of a consulting engagement."""

from __future__ import annotations

import json
from uuid import NAMESPACE_URL, uuid5

from .domain import ValidationError, now

FIELDS = ("problem", "outcome", "scope", "exclusions", "sponsor")


def initialize(db):
    db.executescript("""
        CREATE TABLE IF NOT EXISTS companies(id TEXT PRIMARY KEY, created_at TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS company_projects(
            project_id TEXT PRIMARY KEY REFERENCES projects(id),
            company_id TEXT NOT NULL REFERENCES companies(id));
        CREATE TABLE IF NOT EXISTS consulting_charters(
            project_id TEXT PRIMARY KEY REFERENCES projects(id),
            version INTEGER NOT NULL, payload TEXT NOT NULL,
            approved_at TEXT NOT NULL, approved_by TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS consulting_events(
            id INTEGER PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id),
            version INTEGER NOT NULL, at TEXT NOT NULL, actor_id TEXT NOT NULL,
            actor_name TEXT NOT NULL, action TEXT NOT NULL, snapshot TEXT NOT NULL);
    """)
    for row in db.execute("SELECT id FROM projects").fetchall():
        attach(db, row["id"])


def attach(db, project_id, company_id=None):
    # Preserve the exact organization UUID already used by 719. Never merge by name.
    existing = db.execute(
        "SELECT company_id FROM company_projects WHERE project_id=?", (project_id,)
    ).fetchone()
    if not existing:
        company_id = company_id or str(uuid5(NAMESPACE_URL, "graphflow:ssp:" + project_id))
        db.execute("INSERT OR IGNORE INTO companies VALUES(?,?)", (company_id, now()))
        db.execute("INSERT INTO company_projects VALUES(?,?)", (project_id, company_id))
    db.execute(
        "INSERT OR IGNORE INTO consulting_charters VALUES(?,1,?,'','')",
        (project_id, json.dumps(dict.fromkeys(FIELDS, ""))),
    )


def company_identity(db, project_id):
    row = db.execute(
        "SELECT company_id FROM company_projects WHERE project_id=?", (project_id,)
    ).fetchone()
    if not row:
        raise KeyError("Компания не найдена")
    return row["company_id"]


def charter(db, project_id):
    row = db.execute(
        "SELECT * FROM consulting_charters WHERE project_id=?", (project_id,)
    ).fetchone()
    if not row:
        raise KeyError("Проект не найден")
    return dict(
        version=row["version"],
        fields=json.loads(row["payload"]),
        approved_at=row["approved_at"],
        approved_by=row["approved_by"],
    )


class ConsultingService:
    def __init__(self, store):
        self.store = store

    def describe(self, project_id, user):
        from .access import authorize

        with self.store.connect() as db:
            scoped = authorize(db, project_id, user)
            history = [
                dict(r)
                for r in db.execute(
                    "SELECT version,at,actor_name,action,snapshot FROM consulting_events "
                    "WHERE project_id=? ORDER BY id DESC LIMIT 30",
                    (project_id,),
                )
            ]
            return dict(
                charter(db, project_id),
                company_id=company_identity(db, project_id),
                role=scoped["role"],
                history=history,
            )

    def command(self, project_id, user, data):
        from .access import authorize
        from .store import ConflictError

        action = data.get("action")
        if action not in ("save", "approve"):
            raise ValidationError("Неизвестное действие")
        with self.store.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            authorize(db, project_id, user, write=True, manage=action == "approve")
            old = charter(db, project_id)
            if type(data.get("version")) is not int or data["version"] != old["version"]:
                raise ConflictError("Постановка задачи изменилась. Обновите страницу.")
            fields = old["fields"] if action == "approve" else data.get("fields")
            if not isinstance(fields, dict) or set(fields) != set(FIELDS):
                raise ValidationError("Заполните поля постановки задачи")
            if any(not isinstance(v, str) or len(v) > 5000 for v in fields.values()):
                raise ValidationError("Каждое поле должно содержать текст до 5000 символов")
            fields = {k: v.strip() for k, v in fields.items()}
            if action == "approve" and not all(fields.values()):
                raise ValidationError("Перед согласованием заполните все пять полей")
            if action == "approve" and old["approved_at"]:
                raise ValidationError("Эта постановка задачи уже согласована")
            if action == "save" and fields == old["fields"]:
                return
            version = old["version"] + 1
            approved_at = now() if action == "approve" else ""
            approved_by = user["name"] if action == "approve" else ""
            db.execute(
                "UPDATE consulting_charters SET version=?,payload=?,approved_at=?,approved_by=? "
                "WHERE project_id=?",
                (
                    version,
                    json.dumps(fields, ensure_ascii=False),
                    approved_at,
                    approved_by,
                    project_id,
                ),
            )
            db.execute(
                "INSERT INTO consulting_events(project_id,version,at,actor_id,actor_name,action,"
                "snapshot) VALUES(?,?,?,?,?,?,?)",
                (
                    project_id,
                    version,
                    now(),
                    user["id"],
                    user["name"],
                    action,
                    json.dumps(
                        dict(fields=fields, approved_at=approved_at, approved_by=approved_by),
                        ensure_ascii=False,
                    ),
                ),
            )
