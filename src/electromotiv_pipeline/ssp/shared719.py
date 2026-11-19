"""Verified links to existing 719 cases; no copied users, organizations or cases."""

import base64
import hashlib
import hmac
import json
import os
import time
import urllib.error
import urllib.request
from uuid import UUID

from .acceptance import required
from .access import authorize
from .consulting import company_identity
from .diagnosis import model
from .domain import ValidationError, now, uid
from .execution import load
from .store import ConflictError


def initialize(db):
    db.executescript("""
        CREATE TABLE IF NOT EXISTS shared719_links(
            project_id TEXT NOT NULL REFERENCES projects(id), id TEXT NOT NULL,
            version INTEGER NOT NULL, case_id TEXT NOT NULL, object_kind TEXT NOT NULL,
            object_id TEXT NOT NULL, title TEXT NOT NULL, verified_at TEXT NOT NULL,
            PRIMARY KEY(project_id,id), UNIQUE(project_id,case_id,object_kind,object_id));
        CREATE TABLE IF NOT EXISTS shared719_events(
            id INTEGER PRIMARY KEY, project_id TEXT NOT NULL, at TEXT NOT NULL,
            actor TEXT NOT NULL, action TEXT NOT NULL, snapshot TEXT NOT NULL);
    """)


def case_info(store, project, user, case_id):
    secret = os.environ.get("SSP_719_BRIDGE_SECRET", "")
    if len(secret) < 32:
        raise ValidationError("Для связи дела запустите подключённый модуль 719")
    with store.connect() as db:
        scoped = authorize(db, project, user, write=True)
        company = company_identity(db, project)
        from .organization import profile

        name = profile(db, company)["payload"]["name"]
    path = "/api/cases/" + case_id
    context = dict(
        actor=user["id"],
        name=user["name"],
        project=project,
        company_id=company,
        company=name,
        role=scoped["role"],
        method="GET",
        path=path,
        timestamp=int(time.time()),
    )
    encoded = base64.urlsafe_b64encode(json.dumps(context).encode()).decode()
    signature = hmac.new(secret.encode(), encoded.encode(), hashlib.sha256).hexdigest()
    request = urllib.request.Request(
        os.environ.get("SSP_719_URL", "http://127.0.0.1:8000").rstrip("/") + path,
        headers={
            "X-Graphflow-Context": encoded,
            "X-Graphflow-Signature": signature,
            "Host": "backend",
        },
    )
    try:
        with urllib.request.urlopen(request, timeout=15) as response:
            result = json.load(response)
    except (OSError, ValueError) as exc:
        raise ValidationError(
            "Не удалось проверить дело в 719. Проверьте доступность модуля и дела."
        ) from exc
    if result.get("id") != case_id or result.get("organization_id") != company:
        raise ValidationError("Дело относится к другой организации")
    return result, company


class Shared719Service:
    def __init__(self, store):
        self.store = store

    def describe(self, project, user):
        with self.store.connect() as db:
            scoped = authorize(db, project, user)
            return dict(
                role=scoped["role"],
                company_id=company_identity(db, project),
                processes=model(db, project)["processes"],
                initiatives=load(db, project)["payload"]["initiatives"],
                items=[
                    dict(r)
                    for r in db.execute(
                        "SELECT * FROM shared719_links WHERE project_id=? ORDER BY rowid",
                        (project,),
                    )
                ],
                history=[
                    dict(r)
                    for r in db.execute(
                        "SELECT at,actor,action,snapshot FROM "
                        "shared719_events WHERE project_id=? ORDER BY id DESC LIMIT 100",
                        (project,),
                    )
                ],
            )

    def command(self, project, user, data):
        action = data.get("action")
        if action not in ("link", "unlink"):
            raise ValidationError("Неизвестное действие связи 719")
        verified, company = None, None
        if action == "link":
            try:
                case_id = str(UUID(required(data, "case_id", 64)))
            except ValueError as exc:
                raise ValidationError("Выберите дело 719") from exc
            verified, company = case_info(self.store, project, user, case_id)
        with self.store.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            authorize(db, project, user, write=True)
            if action == "unlink":
                row = db.execute(
                    "SELECT * FROM shared719_links WHERE project_id=? AND id=?",
                    (project, data.get("id")),
                ).fetchone()
                if not row:
                    raise KeyError("Связь не найдена")
                if type(data.get("version")) is not int or data["version"] != row["version"]:
                    raise ConflictError("Связь уже изменилась")
                db.execute(
                    "DELETE FROM shared719_links WHERE project_id=? AND id=?", (project, row["id"])
                )
                snapshot = dict(row)
            else:
                if company != company_identity(db, project):
                    raise ConflictError("Контекст организации изменился")
                kind = data.get("object_kind")
                if kind not in ("processes", "initiatives"):
                    raise ValidationError("Выберите процесс или инициативу")
                values = (
                    model(db, project)[kind]
                    if kind == "processes"
                    else load(db, project)["payload"][kind]
                )
                key = required(data, "object_id", 64)
                if key not in {r["id"] for r in values}:
                    raise ValidationError("Объект отсутствует в текущем проекте")
                if db.execute(
                    "SELECT 1 FROM shared719_links WHERE project_id=? AND case_id=? "
                    "AND object_kind=? AND object_id=?",
                    (project, case_id, kind, key),
                ).fetchone():
                    return
                snapshot = dict(
                    id=uid(),
                    case_id=case_id,
                    object_kind=kind,
                    object_id=key,
                    title=verified["title"],
                    verified_at=now(),
                )
                db.execute(
                    "INSERT INTO shared719_links VALUES(?,?,1,?,?,?,?,?)",
                    (
                        project,
                        snapshot["id"],
                        case_id,
                        kind,
                        key,
                        snapshot["title"],
                        snapshot["verified_at"],
                    ),
                )
            db.execute(
                "INSERT INTO shared719_events(project_id,at,actor,action,snapshot) "
                "VALUES(?,?,?,?,?)",
                (project, now(), user["name"], action, json.dumps(snapshot, ensure_ascii=False)),
            )
