"""Canonical per-object repository. Company snapshots remain immutable audit/export records."""

from __future__ import annotations

import json

from .domain import COLLECTIONS, now, validate
from .enterprise import REFERENCES, upgrade


def initialize(db):
    db.executescript("""
    CREATE TABLE IF NOT EXISTS model_schema(project_id TEXT PRIMARY KEY, version INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS model_entities(
      project_id TEXT NOT NULL, id TEXT NOT NULL, kind TEXT NOT NULL,
      version INTEGER NOT NULL, payload TEXT NOT NULL, ordinal INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY(project_id,id));
    CREATE INDEX IF NOT EXISTS entity_kind ON model_entities(project_id,kind);
    CREATE TABLE IF NOT EXISTS model_relations(
      project_id TEXT NOT NULL, id TEXT NOT NULL, source_id TEXT NOT NULL,
      target_id TEXT NOT NULL, relation TEXT NOT NULL,
      PRIMARY KEY(project_id,id),
      FOREIGN KEY(project_id,source_id) REFERENCES model_entities(project_id,id),
      FOREIGN KEY(project_id,target_id) REFERENCES model_entities(project_id,id));
    CREATE INDEX IF NOT EXISTS relation_source ON model_relations(project_id,source_id);
    CREATE INDEX IF NOT EXISTS relation_target ON model_relations(project_id,target_id);
    CREATE TABLE IF NOT EXISTS object_versions(
      project_id TEXT, id TEXT, kind TEXT, version INTEGER, at TEXT, actor TEXT,
      payload TEXT, PRIMARY KEY(project_id,id,version));
    CREATE TABLE IF NOT EXISTS object_approvals(
      project_id TEXT, id TEXT, version INTEGER, decision TEXT, comment TEXT,
      actor TEXT, at TEXT, PRIMARY KEY(project_id,id,version));
    """)
    if "ordinal" not in {r["name"] for r in db.execute("PRAGMA table_info(model_entities)")}:
        db.execute("ALTER TABLE model_entities ADD COLUMN ordinal INTEGER NOT NULL DEFAULT 0")
    for row in db.execute("SELECT * FROM projects").fetchall():
        if db.execute("SELECT 1 FROM model_schema WHERE project_id=?", (row["id"],)).fetchone():
            continue
        state = upgrade(json.loads(row["state"]))
        validate(state)
        write(db, row["id"], state, "Миграция модели v2")
        db.execute(
            "UPDATE projects SET state=? WHERE id=?",
            (json.dumps(state, ensure_ascii=False), row["id"]),
        )


def load(db, project_id, snapshot):
    state = upgrade(snapshot)
    for kind in COLLECTIONS:
        state[kind] = []
    for row in db.execute(
        "SELECT kind,payload FROM model_entities WHERE project_id=? ORDER BY ordinal,rowid",
        (project_id,),
    ):
        state[row["kind"]].append(json.loads(row["payload"]))
    return state


def write(db, project_id, state, actor):
    current = {
        r["id"]: dict(r)
        for r in db.execute("SELECT * FROM model_entities WHERE project_id=?", (project_id,))
    }
    incoming = {item["id"]: (kind, item) for kind in COLLECTIONS for item in state[kind]}
    ordinals = {item["id"]: i for kind in COLLECTIONS for i, item in enumerate(state[kind])}
    db.execute("DELETE FROM model_relations WHERE project_id=?", (project_id,))
    for item_id, (kind, item) in incoming.items():
        payload = json.dumps(item, ensure_ascii=False, sort_keys=True, allow_nan=False)
        before = current.get(item_id)
        if before and before["payload"] == payload and before["kind"] == kind:
            db.execute(
                "UPDATE model_entities SET ordinal=? WHERE project_id=? AND id=?",
                (ordinals[item_id], project_id, item_id),
            )
            continue
        last = (
            db.execute(
                "SELECT MAX(version) FROM object_versions WHERE project_id=? AND id=?",
                (project_id, item_id),
            ).fetchone()[0]
            or 0
        )
        version = last + 1
        db.execute(
            "INSERT INTO model_entities(project_id,id,kind,version,payload,ordinal) "
            "VALUES(?,?,?,?,?,?) "
            "ON CONFLICT(project_id,id) DO UPDATE SET kind=excluded.kind,version=excluded.version,"
            "payload=excluded.payload,ordinal=excluded.ordinal",
            (project_id, item_id, kind, version, payload, ordinals[item_id]),
        )
        db.execute(
            "INSERT INTO object_versions VALUES(?,?,?,?,?,?,?)",
            (project_id, item_id, kind, version, now(), actor, payload),
        )
    for item_id, before in current.items():
        if item_id in incoming:
            continue
        db.execute(
            "INSERT INTO object_versions VALUES(?,?,?,?,?,?,?)",
            (project_id, item_id, before["kind"], before["version"] + 1, now(), actor, "null"),
        )
        db.execute("DELETE FROM model_entities WHERE project_id=? AND id=?", (project_id, item_id))
    for kind in COLLECTIONS:
        for item in state[kind]:
            for field, target_id in reference_pairs(kind, item):
                if target_id in incoming:
                    db.execute(
                        "INSERT INTO model_relations VALUES(?,?,?,?,?)",
                        (
                            project_id,
                            item["id"] + ":" + field + ":" + target_id,
                            item["id"],
                            target_id,
                            field,
                        ),
                    )
    db.execute("INSERT OR REPLACE INTO model_schema VALUES(?,2)", (project_id,))


def reference_pairs(kind, item):
    refs = {
        **REFERENCES,
        "unit_id": "units",
        "owner_id": "people",
        "process_id": "processes",
        "goal_id": "goals",
        "metric_id": "metrics",
        "product_id": "products",
        "document_id": "documents",
        "source_document_id": "documents",
        "requirement_id": "requirements",
        "perspective_id": "perspectives",
        "source_fact_id": "facts",
    }
    for field in refs:
        if item.get(field):
            yield field, item[field]
    if kind == "goal_links":
        for field in ("source_id", "target_id"):
            yield field, item[field]
    for target in item.get("evidence_ids", []):
        yield "evidence", target


def metadata(db, project_id):
    result = {}
    for row in db.execute(
        """SELECT e.id,e.version,a.decision,a.actor,a.at,a.comment
          FROM model_entities e LEFT JOIN object_approvals a
          ON e.project_id=a.project_id AND e.id=a.id AND e.version=a.version
          WHERE e.project_id=?""",
        (project_id,),
    ):
        result[row["id"]] = dict(
            version=row["version"],
            decision=row["decision"] or "draft",
            actor=row["actor"] or "",
            at=row["at"] or "",
            comment=row["comment"] or "",
        )
    return result
