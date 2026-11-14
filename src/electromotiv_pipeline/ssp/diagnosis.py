"""Evidence-backed organizational diagnosis with a versioned approval gate."""

from __future__ import annotations

import hashlib
import json
import re
from datetime import date

from . import repository
from .access import authorize
from .consulting import charter
from .domain import ValidationError, now
from .store import ConflictError

STATUSES = ("unverified", "supported", "assumption", "contradicted")
SOURCE_FIELDS = ("id", "name", "kind", "date", "reference", "summary")
FINDING_FIELDS = (
    "id",
    "name",
    "kind",
    "description",
    "status",
    "source_ids",
    "reason",
    "owner_id",
    "check_due",
    "object_ref",
)


def initialize(db):
    db.executescript("""
        CREATE TABLE IF NOT EXISTS consulting_diagnoses(
            project_id TEXT PRIMARY KEY REFERENCES projects(id), version INTEGER NOT NULL,
            payload TEXT NOT NULL, approved_at TEXT NOT NULL, approved_by TEXT NOT NULL,
            baseline TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS diagnosis_events(
            id INTEGER PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id),
            version INTEGER NOT NULL, at TEXT NOT NULL, actor_id TEXT NOT NULL,
            actor_name TEXT NOT NULL, action TEXT NOT NULL, snapshot TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS diagnosis_item_meta(
            project_id TEXT NOT NULL REFERENCES projects(id), kind TEXT NOT NULL,
            item_id TEXT NOT NULL, created_at TEXT NOT NULL, created_by TEXT NOT NULL,
            updated_at TEXT NOT NULL, updated_by TEXT NOT NULL,
            PRIMARY KEY(project_id,kind,item_id));
    """)


def load(db, project_id):
    row = db.execute(
        "SELECT * FROM consulting_diagnoses WHERE project_id=?", (project_id,)
    ).fetchone()
    if row:
        return dict(row, payload=json.loads(row["payload"]))
    return dict(
        project_id=project_id,
        version=0,
        payload=dict(sources=[], findings=[], summary=""),
        approved_at="",
        approved_by="",
        baseline="",
    )


def model(db, project_id):
    row = db.execute("SELECT state FROM projects WHERE id=?", (project_id,)).fetchone()
    if not row:
        raise KeyError("Проект не найден")
    return repository.load(db, project_id, json.loads(row["state"]))


def catalog(state, payload):
    result = {}
    for collection in ("documents", "facts"):
        for item in state[collection]:
            result[collection + ":" + item["id"]] = dict(item, source_kind=collection)
    for item in payload["sources"]:
        result["sources:" + item["id"]] = dict(item, source_kind=item["kind"])
    return result


def date_value(value):
    if value and (not re.fullmatch(r"\d{4}-\d{2}-\d{2}", value)):
        raise ValidationError("Укажите дату в формате ГГГГ-ММ-ДД")
    if value:
        try:
            date.fromisoformat(value)
        except ValueError as exc:
            raise ValidationError("Укажите существующую дату") from exc


def validate_payload(payload):
    if not isinstance(payload, dict) or set(payload) != {"sources", "findings", "summary"}:
        raise ValidationError("Некорректная структура диагностики")
    if not isinstance(payload["summary"], str) or len(payload["summary"]) > 10000:
        raise ValidationError("Итог диагностики должен содержать до 10000 символов")
    for key, fields in (("sources", SOURCE_FIELDS), ("findings", FINDING_FIELDS)):
        rows = payload[key]
        if not isinstance(rows, list) or len(rows) > 300:
            raise ValidationError("В каждом реестре допускается до 300 записей")
        ids = set()
        for item in rows:
            if not isinstance(item, dict) or set(item) != set(fields):
                raise ValidationError("Некорректные поля записи диагностики")
            for field in fields:
                if field != "source_ids" and (
                    not isinstance(item[field], str) or len(item[field]) > 5000
                ):
                    raise ValidationError("Поля записи должны содержать текст до 5000 символов")
            if not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", item["id"]) or item["id"] in ids:
                raise ValidationError("Идентификаторы записей должны быть уникальными")
            ids.add(item["id"])
            if key == "sources":
                if item["kind"] not in ("interview", "material"):
                    raise ValidationError("Выберите вид источника")
                date_value(item["date"])
            else:
                validate_finding(item)


def validate_finding(item):
    if item["kind"] not in ("problem", "conclusion") or item["status"] not in STATUSES:
        raise ValidationError("Выберите вид и степень подтверждения вывода")
    refs = item["source_ids"]
    if (
        not isinstance(refs, list)
        or len(refs) > 100
        or any(not isinstance(ref, str) or len(ref) > 100 for ref in refs)
        or len(refs) != len(set(refs))
    ):
        raise ValidationError("Некорректный список источников")
    date_value(item["check_due"])


def references(state, payload):
    sources = catalog(state, payload)
    people = {p["id"] for p in state["people"]}
    objects = {
        kind + ":" + row["id"] for kind in ("units", "processes", "products") for row in state[kind]
    }
    issues = []
    for item in payload["findings"]:
        label = item["name"].strip() or "Вывод без названия"
        if any(ref not in sources for ref in item["source_ids"]):
            issues.append(f"{label}: источник отсутствует в текущем проекте")
        if item["owner_id"] and item["owner_id"] not in people:
            issues.append(f"{label}: ответственный отсутствует в текущем проекте")
        if item["object_ref"] and item["object_ref"] not in objects:
            issues.append(f"{label}: объект отсутствует в текущем проекте")
    return issues


def gate(state, payload, engagement):
    issues = references(state, payload)
    if not engagement["approved_at"]:
        issues.append("Сначала согласуйте постановку задачи проекта")
    if not payload["summary"].strip():
        issues.append("Добавьте итог диагностики и её ограничения")
    if not payload["findings"]:
        issues.append("Добавьте хотя бы одну проблему или вывод")
    sources = catalog(state, payload)
    for item in payload["findings"]:
        label = item["name"].strip() or "Вывод без названия"
        if not all(item[k].strip() for k in ("name", "description", "reason", "owner_id")):
            issues.append(f"{label}: нужны описание, обоснование и ответственный")
        if item["status"] in ("unverified", "contradicted"):
            issues.append(f"{label}: устраните противоречие или явно оформите допущение")
        if item["status"] == "supported":
            if not item["source_ids"]:
                issues.append(f"{label}: у подтверждённого вывода должен быть источник")
            for ref in item["source_ids"]:
                source = sources.get(ref)
                if (
                    source
                    and source["source_kind"] in ("interview", "material")
                    and not all(source[k].strip() for k in ("name", "date", "reference", "summary"))
                ):
                    issues.append(f"{label}: заполните дату, основание и содержание источника")
        if item["status"] == "assumption" and not item["check_due"]:
            issues.append(f"{label}: назначьте срок проверки допущения")
    return issues


def evidence_snapshot(state, payload, engagement):
    sources = catalog(state, payload)
    selected = {
        ref: sources.get(ref) for finding in payload["findings"] for ref in finding["source_ids"]
    }
    documents = {d["id"]: d for d in state["documents"]}
    for source in list(selected.values()):
        if source and source.get("document_id"):
            document_id = source["document_id"]
            selected["documents:" + document_id] = documents.get(document_id)
    people = {p["id"]: p for p in state["people"]}
    objects = {
        kind + ":" + row["id"]: row
        for kind in ("units", "processes", "products")
        for row in state[kind]
    }
    related = {
        f["object_ref"]: objects.get(f["object_ref"])
        for f in payload["findings"]
        if f["object_ref"]
    }
    owners = {f["owner_id"]: people.get(f["owner_id"]) for f in payload["findings"]}
    return dict(charter=engagement, sources=selected, owners=owners, objects=related)


def baseline(state, payload, engagement):
    raw = json.dumps(
        evidence_snapshot(state, payload, engagement), sort_keys=True, ensure_ascii=False
    )
    return hashlib.sha256(raw.encode()).hexdigest()


class DiagnosisService:
    def __init__(self, store):
        self.store = store

    def describe(self, project_id, user):
        with self.store.connect() as db:
            db.execute("BEGIN")
            scoped = authorize(db, project_id, user)
            current = load(db, project_id)
            state, engagement = model(db, project_id), charter(db, project_id)
            current["approval_current"] = bool(
                current["approved_at"]
                and engagement["approved_at"]
                and current["baseline"] == baseline(state, current["payload"], engagement)
            )
            current["context"] = baseline(state, current["payload"], engagement)
            current["issues"] = gate(state, current["payload"], engagement)
            current["role"] = scoped["role"]
            current["metadata"] = {
                r["kind"] + ":" + r["item_id"]: dict(r)
                for r in db.execute(
                    "SELECT * FROM diagnosis_item_meta WHERE project_id=?", (project_id,)
                )
            }
            current["catalog"] = catalog(state, current["payload"])
            current["people"] = [dict(id=p["id"], name=p["name"]) for p in state["people"]]
            current["objects"] = [
                dict(id=k + ":" + p["id"], name=p["name"])
                for k in ("units", "processes", "products")
                for p in state[k]
            ]
            current["history"] = [
                dict(r)
                for r in db.execute(
                    "SELECT version,at,actor_name,action FROM diagnosis_events "
                    "WHERE project_id=? ORDER BY id DESC LIMIT 30",
                    (project_id,),
                )
            ]
            return current

    def history(self, project_id, user, version):
        with self.store.connect() as db:
            authorize(db, project_id, user)
            row = db.execute(
                "SELECT version,at,actor_name,action,snapshot FROM diagnosis_events "
                "WHERE project_id=? AND version=?",
                (project_id, version),
            ).fetchone()
            if not row:
                raise KeyError("Версия диагностики не найдена")
            return dict(row, snapshot=json.loads(row["snapshot"]))

    def command(self, project_id, user, data):
        action = data.get("action")
        if action not in ("save", "approve"):
            raise ValidationError("Неизвестное действие диагностики")
        with self.store.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            authorize(db, project_id, user, write=True, manage=action == "approve")
            old = load(db, project_id)
            if type(data.get("version")) is not int or data["version"] != old["version"]:
                raise ConflictError(
                    "Диагностика изменена другим участником. Загрузите актуальную версию."
                )
            payload = old["payload"] if action == "approve" else data.get("payload")
            validate_payload(payload)
            state, engagement = model(db, project_id), charter(db, project_id)
            invalid = references(state, payload)
            if invalid:
                raise ValidationError(invalid[0])
            fingerprint = baseline(state, payload, engagement)
            if action == "approve":
                if data.get("context") != fingerprint:
                    raise ConflictError(
                        "Задача или источники изменились. Загрузите актуальную версию."
                    )
                issues = gate(state, payload, engagement)
                if issues:
                    raise ValidationError(issues[0])
                if old["approved_at"] and old["baseline"] == fingerprint:
                    raise ValidationError("Эта диагностика уже согласована")
            elif payload == old["payload"]:
                return
            self.write(
                db,
                project_id,
                user,
                old,
                payload,
                action,
                evidence_snapshot(state, payload, engagement),
                fingerprint,
            )

    @staticmethod
    def write(db, project_id, user, old, payload, action, evidence, fingerprint):
        version = old["version"] + 1
        at = now()
        approved_at, approved_by = (at, user["name"]) if action == "approve" else ("", "")
        fingerprint = fingerprint if action == "approve" else ""
        for kind in ("sources", "findings"):
            before = {r["id"]: r for r in old["payload"][kind]}
            for item in payload[kind]:
                if item != before.get(item["id"]):
                    db.execute(
                        "INSERT INTO diagnosis_item_meta VALUES(?,?,?,?,?,?,?) "
                        "ON CONFLICT(project_id,kind,item_id) DO UPDATE SET "
                        "updated_at=excluded.updated_at, updated_by=excluded.updated_by",
                        (project_id, kind, item["id"], at, user["name"], at, user["name"]),
                    )
        db.execute(
            "INSERT INTO consulting_diagnoses VALUES(?,?,?,?,?,?) "
            "ON CONFLICT(project_id) DO UPDATE SET version=excluded.version, "
            "payload=excluded.payload, approved_at=excluded.approved_at, "
            "approved_by=excluded.approved_by, baseline=excluded.baseline",
            (
                project_id,
                version,
                json.dumps(payload, ensure_ascii=False),
                approved_at,
                approved_by,
                fingerprint,
            ),
        )
        snapshot = dict(
            payload=payload,
            approved_at=approved_at,
            approved_by=approved_by,
            baseline=fingerprint,
            evidence=evidence,
        )
        db.execute(
            "INSERT INTO diagnosis_events(project_id,version,at,actor_id,actor_name,action,"
            "snapshot) "
            "VALUES(?,?,?,?,?,?,?)",
            (
                project_id,
                version,
                at,
                user["id"],
                user["name"],
                action,
                json.dumps(snapshot, ensure_ascii=False),
            ),
        )
