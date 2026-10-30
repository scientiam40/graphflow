"""Object commands: independent optimistic concurrency, versions and approvals."""

from __future__ import annotations

import json

from . import repository
from .domain import COLLECTIONS, ValidationError, now
from .store import ConflictError


class ObjectService:
    def __init__(self, store):
        self.store = store

    def save(self, project_id, kind, item_id, data, user):
        if kind not in COLLECTIONS:
            raise ValidationError("Неизвестный тип объекта")
        if "item" not in data:
            raise ValidationError("Не передано содержимое объекта")
        with self.store.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            from .access import recheck

            user = recheck(db, project_id, user)
            project = db.execute("SELECT * FROM projects WHERE id=?", (project_id,)).fetchone()
            if not project:
                raise KeyError("Проект не найден")
            current = db.execute(
                "SELECT * FROM model_entities WHERE project_id=? AND id=?", (project_id, item_id)
            ).fetchone()
            version = current["version"] if current else 0
            if version != data.get("version"):
                raise ConflictError("Этот объект изменён другим пользователем. Обновите карточку.")
            if current and current["kind"] != kind:
                raise ValidationError("Идентификатор принадлежит другому типу объекта")
            old = repository.load(db, project_id, json.loads(project["state"]))
            state = self.store._clean(old)
            item = data.get("item")
            if item is not None and (not isinstance(item, dict) or item.get("id") != item_id):
                raise ValidationError("Некорректный объект")
            state[kind] = [
                item if r["id"] == item_id else r
                for r in state[kind]
                if r["id"] != item_id or item is not None
            ]
            if item is not None and current is None:
                state[kind].append(item)
            self.store._validate_change(state, old, user)
            self.store._stamp_assessments(state, old, user)
            state["company"].update(approved_at="", approval_revision=None)
            self.store._write(
                db,
                project_id,
                project["revision"] + 1,
                state,
                user["name"],
                ("Удалён" if item is None else "Обновлён") + f" объект {kind}: {item_id}",
            )
        return self.store.get(project_id)

    def approve(self, project_id, kind, item_id, data, user):
        if user["role"] != "admin" and not (user["role"] == "expert" and kind == "requirements"):
            raise PermissionError("Недостаточно прав для согласования этого объекта")
        if data.get("decision") not in ("approved", "rejected"):
            raise ValidationError("Выберите решение по согласованию")
        if data["decision"] == "rejected" and not str(data.get("comment", "")).strip():
            raise ValidationError("Укажите замечание при отклонении")
        with self.store.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            from .access import recheck

            user = recheck(db, project_id, user)
            if user["role"] != "admin" and not (
                user["role"] == "expert" and kind == "requirements"
            ):
                raise PermissionError("Недостаточно прав для согласования этого объекта")
            row = db.execute(
                "SELECT * FROM model_entities WHERE project_id=? AND id=? AND kind=?",
                (project_id, item_id, kind),
            ).fetchone()
            if not row:
                raise KeyError("Объект не найден")
            if row["version"] != data.get("version"):
                raise ConflictError("Версия объекта изменилась. Согласуйте актуальную версию.")
            db.execute(
                "INSERT OR REPLACE INTO object_approvals VALUES(?,?,?,?,?,?,?)",
                (
                    project_id,
                    item_id,
                    row["version"],
                    data["decision"],
                    str(data.get("comment", ""))[:3000],
                    user["name"],
                    now(),
                ),
            )
            project = db.execute("SELECT * FROM projects WHERE id=?", (project_id,)).fetchone()
            state = repository.load(db, project_id, json.loads(project["state"]))
            self.store._write(
                db,
                project_id,
                project["revision"] + 1,
                state,
                user["name"],
                f"Согласование {item_id}: {data['decision']}. {data.get('comment', '')}",
            )
        return self.store.get(project_id)

    def history(self, project_id, kind, item_id):
        with self.store.connect() as db:
            rows = db.execute(
                """SELECT v.*,a.decision,a.comment,a.actor AS approver
              FROM object_versions v LEFT JOIN object_approvals a
              ON v.project_id=a.project_id AND v.id=a.id AND v.version=a.version
              WHERE v.project_id=? AND v.kind=? AND v.id=? ORDER BY v.version DESC""",
                (project_id, kind, item_id),
            ).fetchall()
            return [
                dict(
                    version=r["version"],
                    at=r["at"],
                    actor=r["actor"],
                    item=json.loads(r["payload"]),
                    decision=r["decision"] or "draft",
                    comment=r["comment"] or "",
                    approver=r["approver"] or "",
                )
                for r in rows
            ]

    def related(self, project_id, item_id):
        with self.store.connect() as db:
            rows = db.execute(
                """SELECT r.*,e.kind,e.payload FROM model_relations r
                JOIN model_entities e ON e.project_id=r.project_id
                AND e.id=CASE WHEN r.source_id=? THEN r.target_id ELSE r.source_id END
                WHERE r.project_id=? AND (r.source_id=? OR r.target_id=?)""",
                (item_id, project_id, item_id, item_id),
            ).fetchall()
            return [
                dict(
                    relation=r["relation"],
                    direction="out" if r["source_id"] == item_id else "in",
                    kind=r["kind"],
                    item=json.loads(r["payload"]),
                )
                for r in rows
            ]
