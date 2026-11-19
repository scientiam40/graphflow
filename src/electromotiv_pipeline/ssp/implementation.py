"""Controlled adoption of a frozen target process, with an immutable prior model."""

import copy
import hashlib
import json

from .acceptance import required
from .access import authorize
from .diagnosis import model
from .domain import ValidationError, now, uid
from .execution import load as delivery
from .processes import compare, fingerprint
from .store import ConflictError


def initialize(db):
    db.executescript("""
        CREATE TABLE IF NOT EXISTS process_adoptions(
            project_id TEXT NOT NULL REFERENCES projects(id), id TEXT NOT NULL,
            version INTEGER NOT NULL, status TEXT NOT NULL, payload TEXT NOT NULL,
            PRIMARY KEY(project_id,id));
        CREATE TABLE IF NOT EXISTS adoption_events(
            id INTEGER PRIMARY KEY, project_id TEXT NOT NULL, adoption_id TEXT NOT NULL,
            version INTEGER NOT NULL, at TEXT NOT NULL, actor TEXT NOT NULL,
            action TEXT NOT NULL, snapshot TEXT NOT NULL);
    """)


def target(state, process, scenario):
    return {
        key: [
            r
            for r in state[key]
            if r["process_id"] == process and r.get("scenario_id", "") == scenario
        ]
        for key in ("process_steps", "process_flows")
    }


def digest(value):
    return hashlib.sha256(
        json.dumps(value, sort_keys=True, ensure_ascii=False).encode()
    ).hexdigest()


def import_current_diagram(state, process, diagram_id):
    """Explicit import of an existing saved flowchart, preserving its original representation."""
    diagram = next(
        (
            d
            for d in state["process_diagrams"]
            if d["id"] == diagram_id and d["process_id"] == process
        ),
        None,
    )
    if not diagram:
        raise ValidationError("Выберите сохранённую схему этого процесса")
    if diagram["notation"] not in ("flowchart", "crossfunctional"):
        raise ValidationError(
            "Для целевой модели выберите блок-схему или межфункциональную схему. "
            "Другие нотации сохраняются отдельно и не преобразуются автоматически."
        )
    graph = json.loads(diagram["content"])
    if not graph["nodes"]:
        raise ValidationError("Сначала добавьте шаги в исходную схему")
    ids = {n["id"]: uid() for n in graph["nodes"]}
    base = dict(process_id=process, scenario_id="")
    state["process_steps"] = [
        s for s in state["process_steps"] if s["process_id"] != process or s.get("scenario_id")
    ]
    state["process_flows"] = [
        s for s in state["process_flows"] if s["process_id"] != process or s.get("scenario_id")
    ]
    for n in graph["nodes"]:
        fields = n.get("data", {})
        state["process_steps"].append(
            dict(
                base,
                id=ids[n["id"]],
                name=str(fields.get("label") or fields.get("name") or "Шаг процесса"),
                description=str(fields.get("description", "")),
                kind="decision" if fields.get("kind") == "decision" else "operation",
                x=n.get("position", {}).get("x", 0),
                y=n.get("position", {}).get("y", 0),
            )
        )
    for f in graph["edges"]:
        state["process_flows"].append(
            dict(
                base,
                id=uid(),
                from_step_id=ids[f["source"]],
                to_step_id=ids[f["target"]],
                name=str(f.get("label") or f.get("data", {}).get("label") or ""),
            )
        )


class ImplementationService:
    def __init__(self, store):
        self.store = store

    def describe(self, project, user):
        with self.store.connect() as db:
            scoped = authorize(db, project, user)
            state = model(db, project)
            return dict(
                role=scoped["role"],
                revision=db.execute(
                    "SELECT revision FROM projects WHERE id=?", (project,)
                ).fetchone()[0],
                steps=state["process_steps"],
                flows=state["process_flows"],
                diagrams=state["process_diagrams"],
                processes=state["processes"],
                scenarios=state["process_scenarios"],
                people=state["people"],
                actions=state["actions"],
                initiatives=delivery(db, project)["payload"]["initiatives"],
                items=[
                    dict(
                        r,
                        payload=json.loads(r["payload"]),
                        history=[
                            dict(e, snapshot=json.loads(e["snapshot"]))
                            for e in db.execute(
                                "SELECT version,at,actor,action,snapshot FROM adoption_events "
                                "WHERE project_id=? AND adoption_id=? ORDER BY id",
                                (project, r["id"]),
                            )
                        ],
                    )
                    for r in db.execute(
                        "SELECT * FROM process_adoptions WHERE project_id=? ORDER BY rowid",
                        (project,),
                    )
                ],
            )

    def command(self, project, user, data):
        action = data.get("action")
        if action not in ("scenario", "target", "plan", "create", "start", "verify", "publish"):
            raise ValidationError("Неизвестное действие внедрения")
        with self.store.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            scoped = authorize(
                db, project, user, write=True, manage=action in ("verify", "publish")
            )
            state = model(db, project)
            if action in ("scenario", "target", "plan"):
                return self.edit_target(db, project, scoped, data, state)
            if action == "create":
                return self.create(db, project, scoped, data, state)
            row = db.execute(
                "SELECT * FROM process_adoptions WHERE project_id=? AND id=?",
                (project, data.get("id")),
            ).fetchone()
            if not row:
                raise KeyError("Внедрение не найдено")
            if type(data.get("version")) is not int or data["version"] != row["version"]:
                raise ConflictError("Карточка внедрения изменилась")
            payload, status = json.loads(row["payload"]), row["status"]
            expected = dict(start="proposed", verify="implementing", publish="verified")[action]
            if status != expected:
                raise ValidationError("Недопустимый переход этапа внедрения")
            self.check_basis(state, payload)
            self.check_links(db, project, state, payload)
            if action in ("verify", "publish"):
                tasks = {r["id"]: r for r in state["actions"]}
                if not payload["action_ids"] or any(
                    tasks[k].get("status") != "done"
                    or not tasks[k].get("completion_evidence", "").strip()
                    for k in payload["action_ids"]
                ):
                    raise ValidationError(
                        "Завершите все задачи внедрения с подтверждением результата"
                    )
            if action == "verify":
                payload["acceptance_evidence"] = required(data, "evidence")
                status = "verified"
            elif action == "publish":
                self.publish(db, project, scoped, state, payload)
                status = "published"
            else:
                status = "implementing"
            self.write(db, project, row["id"], row["version"] + 1, status, payload, scoped, action)

    def edit_target(self, db, project, user, data, state):
        from .processes import ProcessService

        revision = db.execute("SELECT revision FROM projects WHERE id=?", (project,)).fetchone()[0]
        if type(data.get("revision")) is not int or data["revision"] != revision:
            raise ConflictError("Модель проекта изменилась. Обновите раздел.")
        before = copy.deepcopy(state)
        if data["action"] == "scenario":
            process = required(data, "process_id", 64)
            if process not in {p["id"] for p in state["processes"]}:
                raise ValidationError("Процесс отсутствует в проекте")
            if data.get("diagram_id"):
                import_current_diagram(state, process, data["diagram_id"])
            ProcessService(self.store).scenario(state, process, dict(name=required(data, "name")))
        elif data["action"] == "plan":
            scenario = next(
                (s for s in state["process_scenarios"] if s["id"] == data.get("scenario_id")), None
            )
            if not scenario:
                raise ValidationError("Выберите целевой вариант")
            process = next(p for p in state["processes"] if p["id"] == scenario["process_id"])
            ProcessService(self.store).plan(state, process, data)
        else:
            scenario_id = required(data, "scenario_id", 64)
            scenario = next((s for s in state["process_scenarios"] if s["id"] == scenario_id), None)
            if not scenario:
                raise ValidationError("Целевой вариант отсутствует")
            if any(
                json.loads(r[0])["scenario_id"] == scenario_id
                for r in db.execute(
                    "SELECT payload FROM process_adoptions "
                    "WHERE project_id=? AND status != 'proposed'",
                    (project,),
                )
            ):
                raise ValidationError(
                    "Вариант уже зафиксирован внедрением. Создайте новый вариант."
                )
            self.replace_target(state, scenario, data)
        self.store._validate_change(state, before, user)
        state["company"].update(approved_at="", approval_revision=None)
        self.store._write(
            db, project, revision + 1, state, user["name"], "Обновлена целевая модель"
        )

    @staticmethod
    def replace_target(state, scenario, data):
        from .strategy import rows, text

        steps, flows = data.get("steps"), data.get("flows")
        rows(steps, ("id", "name", "description", "kind"), limit=300)
        rows(flows, ("id", "from_step_id", "to_step_id", "name"), limit=800)
        old_steps = {
            s["id"]: s for s in state["process_steps"] if s.get("scenario_id") == scenario["id"]
        }
        outside = {
            r["id"]
            for key in ("process_steps", "process_flows")
            for r in state[key]
            if r.get("scenario_id") != scenario["id"]
        }
        if any(r["id"] in outside for r in (*steps, *flows)):
            raise ValidationError("Идентификатор занят другой схемой")
        if not steps or any(
            not text(s["name"])
            or not s["name"].strip()
            or not text(s["description"])
            or s["kind"] not in ("operation", "decision")
            for s in steps
        ):
            raise ValidationError("Заполните шаги целевой модели")
        if any(not text(f["name"]) for f in flows):
            raise ValidationError("Некорректное условие перехода")
        base = dict(process_id=scenario["process_id"], scenario_id=scenario["id"])
        for key in ("process_steps", "process_flows"):
            state[key] = [r for r in state[key] if r.get("scenario_id") != scenario["id"]]
        state["process_steps"].extend(
            dict(old_steps.get(s["id"], dict(x=i * 250, y=100)), **s, **base)
            for i, s in enumerate(steps)
        )
        state["process_flows"].extend(dict(f, **base) for f in flows)

    def create(self, db, project, user, data, state):
        scenario_id = required(data, "scenario_id", 64)
        scenario = next((r for r in state["process_scenarios"] if r["id"] == scenario_id), None)
        if not scenario:
            raise ValidationError("Выберите целевой вариант")
        process = scenario["process_id"]
        if not compare(state, process, scenario_id):
            raise ValidationError("Целевая модель не содержит изменений")
        payload = dict(
            process_id=process,
            scenario_id=scenario_id,
            owner_id=required(data, "owner_id", 64),
            criteria=required(data, "criteria"),
            initiative_id=required(data, "initiative_id", 64),
            action_ids=data.get("action_ids"),
            baseline=fingerprint(state, process),
            target=target(state, process, scenario_id),
            diagrams=[r for r in state["process_diagrams"] if r["process_id"] == process],
            changes=compare(state, process, scenario_id),
        )
        if scenario.get("baseline_fingerprint") != payload["baseline"]:
            raise ConflictError("Исходный процесс изменился. Создайте актуальный целевой вариант.")
        self.check_links(db, project, state, payload)
        from .processes import ProcessService

        planned = copy.deepcopy(state)
        process_row = next(p for p in state["processes"] if p["id"] == process)
        ProcessService(self.store).plan(planned, process_row, dict(scenario_id=scenario_id))
        required_tasks = {
            a["id"] for a in planned["actions"] if a.get("scenario_id") == scenario_id
        }
        if not required_tasks <= set(payload["action_ids"]):
            raise ValidationError("Сформируйте и включите все задачи изменений выбранного варианта")
        self.write(db, project, uid(), 1, "proposed", payload, user, "create")

    @staticmethod
    def check_links(db, project, state, payload):
        from .execution import references

        references(payload["action_ids"], {a["id"] for a in state["actions"]}, "задачи внедрения")
        if not payload["action_ids"]:
            raise ValidationError("Выберите задачи внедрения")
        if payload["owner_id"] not in {p["id"] for p in state["people"]}:
            raise ValidationError("Ответственный отсутствует в проекте")
        initiatives = delivery(db, project)["payload"]["initiatives"]
        initiative = next((r for r in initiatives if r["id"] == payload["initiative_id"]), None)
        if not initiative or not set(payload["action_ids"]) <= set(initiative["action_ids"]):
            raise ValidationError("Задачи внедрения должны входить в выбранную инициативу")

    @staticmethod
    def check_basis(state, payload):
        if (
            fingerprint(state, payload["process_id"]) != payload["baseline"]
            or digest(target(state, payload["process_id"], payload["scenario_id"]))
            != digest(payload["target"])
            or [r for r in state["process_diagrams"] if r["process_id"] == payload["process_id"]]
            != payload["diagrams"]
        ):
            raise ConflictError(
                "Модель процесса изменилась. Оформите новое внедрение на актуальной основе."
            )

    def publish(self, db, project, user, state, payload):
        before = copy.deepcopy(state)
        process = payload["process_id"]
        # Historical step IDs are retained in snapshots. Promoted steps get fresh IDs.
        ids = {r["id"]: uid() for r in payload["target"]["process_steps"]}
        steps = [
            dict(r, id=ids[r["id"]], scenario_id="", origin_key="")
            for r in payload["target"]["process_steps"]
        ]
        flows = [
            dict(
                r,
                id=uid(),
                scenario_id="",
                from_step_id=ids[r["from_step_id"]],
                to_step_id=ids[r["to_step_id"]],
            )
            for r in payload["target"]["process_flows"]
        ]
        for key, values in (("process_steps", steps), ("process_flows", flows)):
            state[key] = [
                r for r in state[key] if r["process_id"] != process or r.get("scenario_id")
            ] + values
        payload["previous_model"] = dict(target(before, process, ""), diagrams=payload["diagrams"])
        state["process_diagrams"] = [
            r for r in state["process_diagrams"] if r["process_id"] != process
        ]
        state["process_diagrams"].append(
            dict(
                id=uid(),
                process_id=process,
                name="Внедрённая модель процесса",
                notation="flowchart",
                content=json.dumps(
                    dict(
                        nodes=[
                            dict(
                                id=r["id"],
                                position=dict(x=r.get("x", 0), y=r.get("y", 0)),
                                data=dict(
                                    label=r["name"],
                                    kind="decision" if r.get("kind") == "decision" else "activity",
                                ),
                            )
                            for r in steps
                        ],
                        edges=[
                            dict(
                                id=r["id"],
                                source=r["from_step_id"],
                                target=r["to_step_id"],
                                label=r.get("name", ""),
                            )
                            for r in flows
                        ],
                    )
                ),
            )
        )
        state["company"].update(approved_at="", approval_revision=None)
        self.store._validate_change(state, before, user)
        revision = db.execute("SELECT revision FROM projects WHERE id=?", (project,)).fetchone()[0]
        self.store._write(
            db, project, revision + 1, state, user["name"], "Опубликован внедрённый процесс"
        )

    @staticmethod
    def write(db, project, key, version, status, payload, user, action):
        raw = json.dumps(payload, ensure_ascii=False)
        db.execute(
            "INSERT INTO process_adoptions VALUES(?,?,?,?,?) ON CONFLICT(project_id,id) "
            "DO UPDATE SET version=excluded.version,status=excluded.status,"
            "payload=excluded.payload",
            (project, key, version, status, raw),
        )
        db.execute(
            "INSERT INTO adoption_events(project_id,adoption_id,version,at,actor,action,snapshot) "
            "VALUES(?,?,?,?,?,?,?)",
            (project, key, version, now(), user["name"], action, raw),
        )
