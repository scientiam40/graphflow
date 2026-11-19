"""Project access for the local prototype. Global roles never grant project data."""

from __future__ import annotations

import json

from .domain import ValidationError, now, uid
from .store import ConflictError

ROLES = ("admin", "analyst", "expert", "viewer")
STAGES = ("strategy", "cascade", "integration", "monitoring")


def initialize(db):
    db.executescript("""
        CREATE TABLE IF NOT EXISTS client_accounts(
            id TEXT PRIMARY KEY, name TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS project_workspaces(
            project_id TEXT PRIMARY KEY REFERENCES projects(id),
            client_id TEXT NOT NULL REFERENCES client_accounts(id),
            name TEXT NOT NULL, stage TEXT NOT NULL, version INTEGER NOT NULL);
        CREATE TABLE IF NOT EXISTS project_memberships(
            project_id TEXT REFERENCES projects(id), user_id TEXT REFERENCES users(id),
            role TEXT NOT NULL CHECK(role IN ('admin','analyst','expert','viewer')),
            PRIMARY KEY(project_id,user_id));
        CREATE TABLE IF NOT EXISTS access_events(
            id INTEGER PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id),
            at TEXT NOT NULL, actor_id TEXT NOT NULL, subject_id TEXT NOT NULL,
            action TEXT NOT NULL, before_value TEXT, after_value TEXT);
    """)
    # Only the original local custodian gets explicit migration grants. Other
    # legacy users, including other global admins, must be assigned individually.
    custodian = db.execute(
        "SELECT id FROM users WHERE role='admin' ORDER BY rowid LIMIT 1"
    ).fetchone()
    for row in db.execute(
        "SELECT p.id,p.state FROM projects p LEFT JOIN project_workspaces w "
        "ON w.project_id=p.id WHERE w.project_id IS NULL"
    ).fetchall():
        create_workspace(
            db,
            row["id"],
            json.loads(row["state"])["company"]["name"],
            custodian["id"] if custodian else None,
            migration=True,
        )


def event(db, project_id, actor_id, subject_id, action, before=None, after=None):
    db.execute(
        "INSERT INTO access_events(project_id,at,actor_id,subject_id,action,"
        "before_value,after_value) "
        "VALUES(?,?,?,?,?,?,?)",
        (
            project_id,
            now(),
            actor_id,
            subject_id,
            action,
            json.dumps(before, ensure_ascii=False),
            json.dumps(after, ensure_ascii=False),
        ),
    )


def create_workspace(
    db, project_id, company_name, actor_id, name="", migration=False, client_id=None
):
    if client_id is None:
        client_id = uid()
        db.execute("INSERT INTO client_accounts VALUES(?,?)", (client_id, company_name))
    db.execute(
        "INSERT INTO project_workspaces VALUES(?,?,?,?,?)",
        (project_id, client_id, name or "Внедрение ССП", "strategy", 1),
    )
    if actor_id:
        db.execute("INSERT INTO project_memberships VALUES(?,?,?)", (project_id, actor_id, "admin"))
        event(
            db,
            project_id,
            actor_id,
            actor_id,
            "migration_custodian" if migration else "project_created",
            after="admin",
        )


def authorize(db, project_id, user, write=False, manage=False):
    membership = db.execute(
        "SELECT role FROM project_memberships WHERE project_id=? AND user_id=?",
        (project_id, user["id"]),
    ).fetchone()
    if not membership:
        # Same response for missing and inaccessible IDs.
        raise KeyError("Проект не найден или доступ закрыт")
    role = membership["role"]
    if (write and role == "viewer") or (manage and role != "admin"):
        raise PermissionError("Недостаточно прав в этом проекте")
    return dict(user, role=role, project_scope=project_id)


def recheck(db, project_id, user):
    """Recheck HTTP actors inside each write transaction, including revocation."""
    if "project_scope" not in user:
        return user  # Trusted in-process maintenance API, not an HTTP bypass.
    if user["project_scope"] != project_id:
        raise PermissionError("Другой проект в контексте запроса")
    return authorize(db, project_id, user, write=True)


class AccessService:
    def __init__(self, store):
        self.store = store

    def scope(self, project_id, user, write=False):
        with self.store.connect() as db:
            return authorize(db, project_id, user, write=write)

    def describe(self, project_id, user):
        from .consulting import company_identity

        with self.store.connect() as db:
            scoped = authorize(db, project_id, user)
            row = db.execute(
                "SELECT * FROM project_workspaces WHERE project_id=?", (project_id,)
            ).fetchone()
            return dict(row, role=scoped["role"], company_id=company_identity(db, project_id))

    def list_projects(self, user):
        with self.store.connect() as db:
            return [
                dict(
                    id=r["id"],
                    revision=r["revision"],
                    name=json.loads(r["profile"])["name"]
                    if r["profile"]
                    else json.loads(r["state"])["company"]["name"],
                    engagement_name=r["name"],
                    stage=r["stage"],
                    role=r["role"],
                )
                for r in db.execute(
                    "SELECT p.id,p.revision,p.state,w.name,w.stage,m.role,o.payload AS "
                    "profile FROM projects p "
                    "JOIN project_memberships m ON m.project_id=p.id "
                    "JOIN project_workspaces w ON w.project_id=p.id "
                    "LEFT JOIN company_projects c ON c.project_id=p.id "
                    "LEFT JOIN organization_profiles o ON o.company_id=c.company_id "
                    "WHERE m.user_id=? ORDER BY p.rowid",
                    (user["id"],),
                )
            ]

    def members(self, project_id, user):
        with self.store.connect() as db:
            authorize(db, project_id, user, manage=True)
            return [
                dict(r)
                for r in db.execute(
                    "SELECT u.id,u.email,u.name,m.role FROM project_memberships m "
                    "JOIN users u ON u.id=m.user_id WHERE m.project_id=? ORDER BY u.name",
                    (project_id,),
                )
            ]

    def change_member(self, project_id, user, data):
        email = str(data.get("email", "")).strip().lower()
        role = data.get("role")
        if role is not None and role not in ROLES:
            raise ValidationError("Выберите роль участника")
        if not email or "expected_role" not in data:
            raise ValidationError("Укажите email и текущую роль участника")
        with self.store.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            authorize(db, project_id, user, manage=True)
            subject = db.execute("SELECT id FROM users WHERE email=?", (email,)).fetchone()
            if not subject:
                raise ValidationError(
                    "Учётная запись не найдена. Обратитесь к администратору пользователей."
                )
            old = db.execute(
                "SELECT role FROM project_memberships WHERE project_id=? AND user_id=?",
                (project_id, subject["id"]),
            ).fetchone()
            previous = old["role"] if old else None
            if previous != data["expected_role"]:
                raise ConflictError(
                    "Доступ изменён другим руководителем. Обновите список участников."
                )
            if previous == "admin" and role != "admin":
                count = db.execute(
                    "SELECT count(*) FROM project_memberships WHERE project_id=? AND role='admin'",
                    (project_id,),
                ).fetchone()[0]
                if count <= 1:
                    raise ValidationError("В проекте должен остаться хотя бы один руководитель")
            if role is None:
                db.execute(
                    "DELETE FROM project_memberships WHERE project_id=? AND user_id=?",
                    (project_id, subject["id"]),
                )
            else:
                db.execute(
                    "INSERT INTO project_memberships VALUES(?,?,?) "
                    "ON CONFLICT(project_id,user_id) DO UPDATE SET role=excluded.role",
                    (project_id, subject["id"], role),
                )
            event(db, project_id, user["id"], subject["id"], "membership_changed", previous, role)

    def update(self, project_id, user, data):
        name = str(data.get("name", "")).strip()
        if not name or len(name) > 180 or data.get("stage") not in STAGES:
            raise ValidationError("Укажите название проекта и этап работы")
        with self.store.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            authorize(db, project_id, user, manage=True)
            old = dict(
                db.execute(
                    "SELECT * FROM project_workspaces WHERE project_id=?", (project_id,)
                ).fetchone()
            )
            if old["version"] != data.get("version"):
                raise ConflictError("Карточка проекта изменилась. Обновите страницу.")
            db.execute(
                "UPDATE project_workspaces SET name=?,stage=?,version=version+1 WHERE project_id=?",
                (name, data["stage"], project_id),
            )
            event(db, project_id, user["id"], user["id"], "project_updated", old, data)

    def history(self, project_id, user):
        with self.store.connect() as db:
            authorize(db, project_id, user, manage=True)
            return [
                dict(r)
                for r in db.execute(
                    "SELECT e.*,u.name AS actor,s.name AS subject_name FROM access_events e "
                    "LEFT JOIN users u ON u.id=e.actor_id LEFT JOIN users s ON s.id=e.subject_id "
                    "WHERE project_id=? ORDER BY e.id DESC LIMIT 200",
                    (project_id,),
                )
            ]
