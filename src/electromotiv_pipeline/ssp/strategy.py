"""Human strategic choice based on an approved diagnosis, never on scores alone."""

from __future__ import annotations

import hashlib
import json
import math
import re

from .access import authorize
from .consulting import charter
from .diagnosis import baseline as diagnosis_baseline
from .diagnosis import load as diagnosis_load
from .diagnosis import model
from .domain import ValidationError, now
from .store import ConflictError


def initialize(db):
    db.executescript("""
        CREATE TABLE IF NOT EXISTS strategic_choices(
            project_id TEXT PRIMARY KEY REFERENCES projects(id), version INTEGER NOT NULL,
            payload TEXT NOT NULL, approved_at TEXT NOT NULL, approved_by TEXT NOT NULL,
            baseline TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS strategy_events(
            id INTEGER PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id),
            version INTEGER NOT NULL, at TEXT NOT NULL, actor_id TEXT NOT NULL,
            actor_name TEXT NOT NULL, action TEXT NOT NULL, snapshot TEXT NOT NULL);
    """)


def load(db, project):
    row = db.execute("SELECT * FROM strategic_choices WHERE project_id=?", (project,)).fetchone()
    if row:
        return dict(row, payload=json.loads(row["payload"]))
    return dict(
        version=0,
        payload=dict(
            criteria=[], options=[], selected_id="", reason="", finding_ids=[], goal_ids=[]
        ),
        approved_at="",
        approved_by="",
        baseline="",
    )


def text(value):
    return isinstance(value, str) and len(value) <= 5000


def number(value, minimum, maximum):
    return type(value) in (int, float) and math.isfinite(value) and minimum <= value <= maximum


def rows(value, fields, limit=50):
    if not isinstance(value, list) or len(value) > limit:
        raise ValidationError(f"Допускается до {limit} записей")
    ids = set()
    for row in value:
        if not isinstance(row, dict) or set(row) != set(fields):
            raise ValidationError("Некорректные поля критерия или варианта")
        if not isinstance(row["id"], str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", row["id"]):
            raise ValidationError("Некорректный идентификатор")
        if row["id"] in ids:
            raise ValidationError("Идентификаторы должны быть уникальными")
        ids.add(row["id"])
    return ids


def validate(payload):
    if not isinstance(payload, dict) or set(payload) != {
        "criteria",
        "options",
        "selected_id",
        "reason",
        "finding_ids",
        "goal_ids",
    }:
        raise ValidationError("Некорректная структура стратегического выбора")
    criteria = rows(payload["criteria"], ("id", "name", "weight"))
    options = rows(
        payload["options"], ("id", "name", "description", "risks", "resources", "scores")
    )
    for criterion in payload["criteria"]:
        if not text(criterion["name"]) or not number(criterion["weight"], 0.01, 100):
            raise ValidationError("Укажите название критерия и вес от 0,01 до 100")
    for option in payload["options"]:
        if any(not text(option[k]) for k in ("name", "description", "risks", "resources")):
            raise ValidationError("Текст варианта должен содержать до 5000 символов")
        scores = option["scores"]
        if (
            not isinstance(scores, dict)
            or not set(scores) <= criteria
            or any(not number(score, 0, 5) for score in scores.values())
        ):
            raise ValidationError("Оценки должны быть числами от 0 до 5 для существующих критериев")
    if not text(payload["selected_id"]) or not text(payload["reason"]):
        raise ValidationError("Некорректный выбор или обоснование")
    if payload["selected_id"] and payload["selected_id"] not in options:
        raise ValidationError("Выбранный вариант отсутствует")
    for field in ("finding_ids", "goal_ids"):
        refs = payload[field]
        if (
            not isinstance(refs, list)
            or len(refs) > 300
            or any(not isinstance(ref, str) or len(ref) > 100 for ref in refs)
            or len(refs) != len(set(refs))
        ):
            raise ValidationError("Некорректный список оснований или целей")


def context(db, project, payload):
    state = model(db, project)
    diagnosis = diagnosis_load(db, project)
    engagement = charter(db, project)
    active = bool(
        diagnosis["approved_at"]
        and engagement["approved_at"]
        and diagnosis["baseline"] == diagnosis_baseline(state, diagnosis["payload"], engagement)
    )
    findings = {f["id"]: f for f in diagnosis["payload"]["findings"]}
    goals = {g["id"]: g for g in state["goals"]}
    if any(ref not in findings for ref in payload["finding_ids"]):
        raise ValidationError("Вывод отсутствует в диагностике текущего проекта")
    if any(ref not in goals for ref in payload["goal_ids"]):
        raise ValidationError("Цель отсутствует в текущем проекте")
    evidence = dict(
        diagnosis_version=diagnosis["version"],
        diagnosis_context=diagnosis_baseline(state, diagnosis["payload"], engagement),
        diagnosis_active=active,
        findings={ref: findings[ref] for ref in payload["finding_ids"]},
        goals={ref: goals[ref] for ref in payload["goal_ids"]},
    )
    fingerprint = hashlib.sha256(
        json.dumps(evidence, sort_keys=True, ensure_ascii=False).encode()
    ).hexdigest()
    return fingerprint, evidence, findings, goals


def issues(payload, active):
    result = []
    if not active:
        result.append("Сначала согласуйте актуальную диагностику организации")
    if len(payload["options"]) < 2:
        result.append(
            "Добавьте хотя бы два варианта, включая сохранение текущего курса при необходимости"
        )
    if not payload["criteria"] or any(not c["name"].strip() for c in payload["criteria"]):
        result.append("Укажите критерии сравнения и их названия")
    if not payload["finding_ids"]:
        result.append("Укажите выводы диагностики, на которых основан выбор")
    if not payload["selected_id"] or not payload["reason"].strip():
        result.append("Выберите вариант и обоснуйте выбор и отказ от альтернатив")
    for option in payload["options"]:
        if any(not option[k].strip() for k in ("name", "description", "risks", "resources")):
            result.append("Для каждого варианта заполните название, содержание, риски и ресурсы")
        if set(option["scores"]) != {c["id"] for c in payload["criteria"]}:
            result.append("Оцените каждый вариант по всем критериям")
    return list(dict.fromkeys(result))


class StrategyService:
    def __init__(self, store):
        self.store = store

    def describe(self, project, user):
        with self.store.connect() as db:
            db.execute("BEGIN")
            scoped = authorize(db, project, user)
            current = load(db, project)
            # Removed model objects must remain visible as a repairable draft.
            try:
                stamp, evidence, findings, goals = context(db, project, current["payload"])
                errors = issues(current["payload"], evidence["diagnosis_active"])
            except ValidationError as exc:
                stamp, evidence = "", {}
                errors = [str(exc)]
                state, diagnosis = model(db, project), diagnosis_load(db, project)
                findings = {f["id"]: f for f in diagnosis["payload"]["findings"]}
                goals = {g["id"]: g for g in state["goals"]}
            current.update(
                context=stamp,
                role=scoped["role"],
                issues=errors,
                approval_current=bool(
                    current["approved_at"] and stamp and current["baseline"] == stamp
                ),
                findings=list(findings.values()),
                goals=list(goals.values()),
            )
            current["scores"] = self.scores(current["payload"])
            current["history"] = [
                dict(r)
                for r in db.execute(
                    "SELECT version,at,actor_name,action FROM strategy_events "
                    "WHERE project_id=? ORDER BY id DESC LIMIT 30",
                    (project,),
                )
            ]
            return current

    @staticmethod
    def scores(payload):
        weight = sum(c["weight"] for c in payload["criteria"])
        return {
            o["id"]: (
                round(
                    sum(o["scores"][c["id"]] * c["weight"] for c in payload["criteria"]) / weight, 2
                )
                if weight and len(o["scores"]) == len(payload["criteria"])
                else None
            )
            for o in payload["options"]
        }

    def command(self, project, user, data):
        action = data.get("action")
        if action not in ("save", "approve"):
            raise ValidationError("Неизвестное действие")
        with self.store.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            authorize(db, project, user, write=True, manage=action == "approve")
            old = load(db, project)
            if type(data.get("version")) is not int or old["version"] != data["version"]:
                raise ConflictError("Стратегический выбор изменился. Загрузите актуальную версию.")
            payload = old["payload"] if action == "approve" else data.get("payload")
            validate(payload)
            stamp, evidence, _, _ = context(db, project, payload)
            if action == "approve":
                if data.get("context") != stamp:
                    raise ConflictError("Основания изменились. Загрузите актуальную версию.")
                errors = issues(payload, evidence["diagnosis_active"])
                if errors:
                    raise ValidationError(errors[0])
                if old["approved_at"] and old["baseline"] == stamp:
                    raise ValidationError("Решение уже согласовано")
            elif payload == old["payload"]:
                return
            self.write(db, project, user, old, payload, action, stamp, evidence)

    @staticmethod
    def write(db, project, user, old, payload, action, stamp, evidence):
        at, version = now(), old["version"] + 1
        approved_at, approved_by = (at, user["name"]) if action == "approve" else ("", "")
        stamp = stamp if action == "approve" else ""
        db.execute(
            "INSERT INTO strategic_choices VALUES(?,?,?,?,?,?) ON CONFLICT(project_id) "
            "DO UPDATE SET version=excluded.version,payload=excluded.payload,"
            "approved_at=excluded.approved_at,approved_by=excluded.approved_by,baseline=excluded.baseline",
            (
                project,
                version,
                json.dumps(payload, ensure_ascii=False),
                approved_at,
                approved_by,
                stamp,
            ),
        )
        snapshot = dict(
            payload=payload,
            evidence=evidence,
            approved_at=approved_at,
            approved_by=approved_by,
            scores=StrategyService.scores(payload),
        )
        db.execute(
            "INSERT INTO strategy_events(project_id,version,at,actor_id,actor_name,action,"
            "snapshot) "
            "VALUES(?,?,?,?,?,?,?)",
            (
                project,
                version,
                at,
                user["id"],
                user["name"],
                action,
                json.dumps(snapshot, ensure_ascii=False),
            ),
        )

    def history(self, project, user, version):
        with self.store.connect() as db:
            authorize(db, project, user)
            row = db.execute(
                "SELECT snapshot FROM strategy_events WHERE project_id=? AND version=?",
                (project, version),
            ).fetchone()
            if not row:
                raise KeyError("Версия не найдена")
            return json.loads(row["snapshot"])
