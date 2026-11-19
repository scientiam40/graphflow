"""Explicitly shared organization directory; project working models remain scoped."""

import json

from .acceptance import required
from .access import authorize
from .consulting import company_identity
from .diagnosis import model
from .domain import ValidationError, now, uid
from .store import ConflictError

KINDS = ("units", "people", "processes", "metrics")


def initialize(db):
    db.executescript("""
        CREATE TABLE IF NOT EXISTS organization_profiles(
            company_id TEXT PRIMARY KEY REFERENCES companies(id),
            version INTEGER NOT NULL, payload TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS organization_records(
            company_id TEXT NOT NULL REFERENCES companies(id), id TEXT NOT NULL,
            kind TEXT NOT NULL, version INTEGER NOT NULL, payload TEXT NOT NULL,
            PRIMARY KEY(company_id,id));
        CREATE TABLE IF NOT EXISTS organization_references(
            project_id TEXT NOT NULL REFERENCES projects(id), record_id TEXT NOT NULL,
            PRIMARY KEY(project_id,record_id));
        CREATE TABLE IF NOT EXISTS organization_events(
            id INTEGER PRIMARY KEY, company_id TEXT NOT NULL, project_id TEXT NOT NULL,
            at TEXT NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, snapshot TEXT NOT NULL);
    """)
    for row in db.execute(
        "SELECT p.state,c.company_id FROM projects p JOIN company_projects c "
        "ON p.id=c.project_id ORDER BY p.rowid"
    ):
        company = json.loads(row["state"])["company"]
        db.execute(
            "INSERT OR IGNORE INTO organization_profiles VALUES(?,1,?)",
            (
                row["company_id"],
                json.dumps(
                    dict(
                        name=company["name"],
                        industry=company.get("industry", ""),
                        description=company.get("description", ""),
                    ),
                    ensure_ascii=False,
                ),
            ),
        )


def profile(db, company):
    row = db.execute(
        "SELECT * FROM organization_profiles WHERE company_id=?", (company,)
    ).fetchone()
    return dict(row, payload=json.loads(row["payload"]))


def attach_existing(db, project, source, user):
    # Only new, empty projects can be attached. Never silently merge existing 719 organizations.
    authorize(db, source, user, manage=True)
    company = company_identity(db, source)
    db.execute("UPDATE company_projects SET company_id=? WHERE project_id=?", (company, project))
    db.execute(
        "UPDATE project_workspaces SET client_id=(SELECT client_id FROM project_workspaces "
        "WHERE project_id=?) WHERE project_id=?",
        (source, project),
    )


class OrganizationService:
    def __init__(self, store):
        self.store = store

    def describe(self, project, user):
        with self.store.connect() as db:
            scoped = authorize(db, project, user)
            company = company_identity(db, project)
            refs = {
                r[0]
                for r in db.execute(
                    "SELECT record_id FROM organization_references WHERE project_id=?", (project,)
                )
            }
            records = [
                dict(r, payload=json.loads(r["payload"]), linked=r["id"] in refs)
                for r in db.execute(
                    "SELECT * FROM organization_records WHERE company_id=? ORDER BY kind,rowid",
                    (company,),
                )
            ]
            return dict(
                profile(db, company),
                role=scoped["role"],
                records=records,
                projects=[
                    dict(r)
                    for r in db.execute(
                        "SELECT c.project_id,w.name FROM company_projects c JOIN "
                        "project_memberships m ON m.project_id=c.project_id JOIN "
                        "project_workspaces w ON w.project_id=c.project_id "
                        "WHERE c.company_id=? AND m.user_id=?",
                        (company, user["id"]),
                    )
                ],
                history=[
                    dict(r, snapshot=json.loads(r["snapshot"]))
                    for r in db.execute(
                        "SELECT at,actor,action,snapshot FROM organization_events "
                        "WHERE company_id=? ORDER BY id DESC LIMIT 100",
                        (company,),
                    )
                ],
            )

    def command(self, project, user, data):
        action = data.get("action")
        if action not in ("profile", "record", "publish", "link", "unlink"):
            raise ValidationError("Неизвестное действие профиля")
        with self.store.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            authorize(db, project, user, write=True, manage=action not in ("link", "unlink"))
            company = company_identity(db, project)
            if action == "profile":
                payload = self.update_profile(db, company, data)
            elif action in ("record", "publish"):
                payload = self.update_record(db, company, project, data)
            else:
                key = required(data, "id", 64)
                if not db.execute(
                    "SELECT 1 FROM organization_records WHERE company_id=? AND id=?", (company, key)
                ).fetchone():
                    raise ValidationError("Запись отсутствует в профиле этой организации")
                if action == "link":
                    db.execute(
                        "INSERT OR IGNORE INTO organization_references VALUES(?,?)", (project, key)
                    )
                else:
                    db.execute(
                        "DELETE FROM organization_references WHERE project_id=? AND record_id=?",
                        (project, key),
                    )
                payload = dict(id=key)
            db.execute(
                "INSERT INTO organization_events(company_id,project_id,at,actor,action,"
                "snapshot) VALUES(?,?,?,?,?,?)",
                (
                    company,
                    project,
                    now(),
                    user["name"],
                    action,
                    json.dumps(payload, ensure_ascii=False),
                ),
            )

    @staticmethod
    def update_profile(db, company, data):
        current = profile(db, company)
        if type(data.get("version")) is not int or current["version"] != data["version"]:
            raise ConflictError("Профиль организации изменился. Обновите страницу.")
        payload = {key: required(data, key) for key in ("name", "industry", "description")}
        if len(payload["name"]) > 180:
            raise ValidationError("Название компании должно содержать до 180 символов")
        db.execute(
            "UPDATE organization_profiles SET version=version+1,payload=? WHERE company_id=?",
            (json.dumps(payload, ensure_ascii=False), company),
        )
        return payload

    @staticmethod
    def update_record(db, company, project, data):
        kind = data.get("kind")
        if kind not in KINDS:
            raise ValidationError("Выберите тип записи")
        key = data.get("id")
        if data["action"] == "publish":
            item = next(
                (r for r in model(db, project)[kind] if r["id"] == data.get("source_id")), None
            )
            if not item:
                raise ValidationError("Объект отсутствует в текущем проекте")
            # Stable origin-based key makes repeated publishing an update, never a duplicate.
            from uuid import NAMESPACE_URL, uuid5

            key = str(uuid5(NAMESPACE_URL, f"{project}:{kind}:{item['id']}"))
            payload = dict(
                name=item["name"],
                description=str(item.get("description", "")),
                owner_id="",
                unit_id="",
                source=dict(project=project, kind=kind, id=item["id"]),
            )
        else:
            if key is not None and (not isinstance(key, str) or not 1 <= len(key) <= 64):
                raise ValidationError("Некорректный идентификатор")
            key = key or uid()
            payload = dict(
                name=required(data, "name"),
                description=required(data, "description"),
                owner_id=data.get("owner_id", ""),
                unit_id=data.get("unit_id", ""),
            )
        old = db.execute(
            "SELECT * FROM organization_records WHERE company_id=? AND id=?", (company, key)
        ).fetchone()
        if type(data.get("version")) is not int or data["version"] != (
            old["version"] if old else 0
        ):
            raise ConflictError("Запись профиля изменилась. Обновите страницу.")
        if old and old["kind"] != kind:
            raise ValidationError("Тип общей записи менять нельзя")
        for field, expected in (("owner_id", "people"), ("unit_id", "units")):
            value = payload[field]
            if not isinstance(value, str) or (
                value
                and not db.execute(
                    "SELECT 1 FROM organization_records WHERE company_id=? AND id=? AND kind=?",
                    (company, value, expected),
                ).fetchone()
            ):
                raise ValidationError(
                    "Ответственный или подразделение относятся к другой организации"
                )
        if old and data["action"] == "record":
            payload["source"] = json.loads(old["payload"]).get("source")
        db.execute(
            "INSERT INTO organization_records VALUES(?,?,?,?,?) ON CONFLICT(company_id,id) "
            "DO UPDATE SET version=excluded.version,payload=excluded.payload",
            (
                company,
                key,
                kind,
                (old["version"] if old else 0) + 1,
                json.dumps(payload, ensure_ascii=False),
            ),
        )
        db.execute("INSERT OR IGNORE INTO organization_references VALUES(?,?)", (project, key))
        return dict(id=key, kind=kind, payload=payload)
