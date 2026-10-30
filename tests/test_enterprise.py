"""Enterprise migration, canonical storage and independent object commands."""

import copy
import json
import sqlite3

import pytest

from electromotiv_pipeline.ssp.domain import ValidationError, demo, enrich, validate
from electromotiv_pipeline.ssp.enterprise import current_people, sync_legacy, upgrade
from electromotiv_pipeline.ssp.objects import ObjectService
from electromotiv_pipeline.ssp.store import ConflictError, Store


@pytest.fixture
def model(tmp_path):
    store = Store(tmp_path / "model.sqlite3")
    project = store.get(store.list()[0]["id"])
    return store, ObjectService(store), project, dict(name="Эксперт", role="admin")


def test_upgrade_preserves_ids_and_separates_people_positions_functions():
    legacy = demo()
    state = upgrade(legacy)
    validate(state)
    assert upgrade(state) == state
    assert state["people"] == legacy["people"]
    assert state["appointments"][0]["person_id"] == "p1"
    assert state["appointments"][0]["position_id"] == "position-p1"
    assert state["goals"][0]["owner_position_id"] == "position-p2"
    assert len(state["functions"]) == 4
    assert not state["authorities"]  # Migration cannot invent a legal basis.
    assert not legacy["positions"]
    assert state["goal_links"][0]["source_id"] == "g2"


def test_legacy_database_migrates_with_backup_and_original_history(tmp_path):
    path = tmp_path / "old.sqlite3"
    original = json.dumps(demo(), ensure_ascii=False)
    with sqlite3.connect(path) as db:
        db.execute("CREATE TABLE projects(id TEXT PRIMARY KEY, revision INTEGER, state TEXT)")
        db.execute("INSERT INTO projects VALUES('old',7,?)", (original,))
    store = Store(path)
    project = store.get("old")
    assert project["revision"] == 7
    assert project["state"]["model_version"] == 2
    assert project["state"]["positions"][0]["id"] == "position-p1"
    with sqlite3.connect(tmp_path / "old.before-model-v2.sqlite3") as db:
        assert db.execute("SELECT state FROM projects").fetchone()[0] == original
    reopened = Store(path).get("old")
    assert reopened["state"]["positions"] == project["state"]["positions"]


def test_entities_are_canonical_and_relations_are_queryable(model):
    store, service, project, _ = model
    with store.connect() as db:
        mirror = json.loads(db.execute("SELECT state FROM projects").fetchone()[0])
        mirror["goals"][0]["name"] = "Stale mirror"
        db.execute("UPDATE projects SET state=?", (json.dumps(mirror),))
    result = store.get(project["id"])
    assert result["state"]["goals"][0]["name"] == project["state"]["goals"][0]["name"]
    related = service.related(project["id"], "position-p1")
    assert any(r["kind"] == "appointments" for r in related)
    assert any(r["kind"] == "responsibilities" for r in related)


def test_independent_versions_conflict_only_for_same_object(model):
    store, service, project, user = model
    first, second = copy.deepcopy(project["state"]["positions"])
    first["name"] = "Первая должность"
    second["name"] = "Вторая должность"
    service.save(project["id"], "positions", first["id"], dict(version=1, item=first), user)
    updated = service.save(
        project["id"], "positions", second["id"], dict(version=1, item=second), user
    )
    assert updated["revision"] == project["revision"] + 2
    assert [p["id"] for p in updated["state"]["positions"]] == [first["id"], second["id"]]
    with pytest.raises(ConflictError):
        service.save(project["id"], "positions", first["id"], dict(version=1, item=first), user)
    assert len(service.history(project["id"], "positions", first["id"])) == 2
    assert store.get(project["id"])["state"]["positions"][0]["name"] == first["name"]


def test_approval_is_bound_to_object_version_and_survives_unrelated_edit(model):
    store, service, project, user = model
    pid = project["id"]
    service.approve(pid, "positions", "position-p1", dict(version=1, decision="approved"), user)
    unrelated = copy.deepcopy(project["state"]["positions"][1])
    unrelated["name"] = "Новое имя другой должности"
    updated = service.save(pid, "positions", unrelated["id"], dict(version=1, item=unrelated), user)
    assert updated["state"]["object_meta"]["position-p1"]["decision"] == "approved"
    changed = copy.deepcopy(project["state"]["positions"][0])
    changed["description"] = "Изменена согласованная версия"
    updated = service.save(pid, "positions", changed["id"], dict(version=1, item=changed), user)
    assert updated["state"]["object_meta"][changed["id"]]["decision"] == "draft"
    assert service.history(pid, "positions", changed["id"])[1]["decision"] == "approved"
    with pytest.raises(ConflictError):
        service.approve(pid, "positions", changed["id"], dict(version=1, decision="approved"), user)
    with pytest.raises(ValidationError):
        service.approve(pid, "positions", changed["id"], dict(version=2, decision="rejected"), user)
    assert store.get(pid)["state"]["object_meta"][changed["id"]]["version"] == 2


def test_reference_integrity_permissions_and_delete_restore(model):
    store, service, project, user = model
    pid = project["id"]
    position = copy.deepcopy(project["state"]["positions"][0])
    with pytest.raises(PermissionError):
        service.save(
            pid,
            "positions",
            position["id"],
            dict(version=1, item=position),
            dict(user, role="viewer"),
        )
    with pytest.raises(PermissionError):
        service.approve(
            pid,
            "positions",
            position["id"],
            dict(version=1, decision="approved"),
            dict(user, role="expert"),
        )
    with pytest.raises(ValidationError):
        service.save(pid, "positions", position["id"], dict(version=1, item=None), user)
    assert store.get(pid)["revision"] == project["revision"]
    item = dict(id="spare", name="Вакантная должность", unit_id="u1")
    service.save(pid, "positions", "spare", dict(version=0, item=item), user)
    service.save(pid, "positions", "spare", dict(version=1, item=None), user)
    restored = service.save(pid, "positions", "spare", dict(version=0, item=item), user)
    assert restored["state"]["object_meta"]["spare"]["version"] == 3
    assert [r["item"] for r in service.history(pid, "positions", "spare")] == [item, None, item]


def test_hierarchy_and_influence_have_separate_semantics():
    state = upgrade(demo())
    state["goals"][0]["hierarchy_parent_id"] = "g2"
    state["goal_links"].append(
        dict(id="reverse", source_id="g1", target_id="g2", relation="conflicts")
    )
    validate(state)  # Influence cycles are valid; hierarchy cycles are not.
    state["goals"][1]["hierarchy_parent_id"] = "g1"
    with pytest.raises(ValidationError, match="цикл"):
        validate(state)


def test_many_to_many_weighted_metrics_period_plans_and_coverage():
    state = upgrade(demo())
    metric = dict(state["metrics"][0], id="extra", goal_id="g1", baseline=0, target=100)
    state["metrics"].append(metric)
    state["observations"].append(
        dict(id="fact-extra", metric_id="extra", period="2026-10", value=100)
    )
    state["metric_links"].extend(
        [
            dict(id="extra-g1", metric_id="extra", goal_id="g1", weight=3),
            dict(id="extra-g2", metric_id="extra", goal_id="g2", weight=1),
        ]
    )
    state["metric_plans"].append(dict(id="plan", metric_id="m1", period="2026-10", value=80))
    validate(state)
    result = enrich(state)
    assert result["metric_results"]["m1"]["progress"] == 60
    assert result["metric_results"]["m1"]["target"] == 80
    assert result["goal_results"]["g1"]["progress"] == 90  # (60 + 3*100)/4
    assert result["goal_results"]["g1"]["measured"] == 2
    assert result["goal_results"]["g2"]["total"] >= 1
    state["metric_links"][0]["weight"] = -1
    with pytest.raises(ValidationError, match="Вес"):
        validate(state)


def test_appointment_periods_and_organizational_gaps():
    state = upgrade(demo())
    state["appointments"][0].update(valid_from="2026-01-01", valid_to="2026-09-30")
    assert current_people(state, "position-p1", "2026-09-30") == ["p1"]
    assert current_people(state, "position-p1", "2026-10-01") == []
    result = enrich(state)
    assert any(i["id"] == "vacancy-position-p1" for i in result["diagnostics"])
    assert any(i["id"].startswith("authority-") for i in result["diagnostics"])
    state["appointments"][0]["valid_to"] = "2025-01-01"
    with pytest.raises(ValidationError, match="раньше"):
        validate(state)


def test_unlinking_metric_updates_legacy_field_without_deletion_deadlock(model):
    _, service, project, user = model
    pid = project["id"]
    changed = service.save(pid, "metric_links", "measurement-m1", dict(version=1, item=None), user)
    metric = next(m for m in changed["state"]["metrics"] if m["id"] == "m1")
    assert metric["goal_id"] == ""
    assert changed["state"]["goal_results"]["g1"]["total"] == 0
    assert any(i["id"] == "unlinked-m1" for i in changed["state"]["diagnostics"])


def test_period_target_cannot_reverse_improvement_direction():
    state = upgrade(demo())
    state["metric_plans"].append(dict(id="plan", metric_id="m1", period="2026-10", value=10))
    with pytest.raises(ValidationError, match="направлению"):
        validate(state)


def test_legacy_goal_edit_preserves_conflict_links():
    old = upgrade(demo())
    old["goal_links"].append(
        dict(id="conflict", source_id="g2", target_id="g1", relation="conflicts")
    )
    state = copy.deepcopy(old)
    state["goals"][1]["parent_id"] = "g3"
    sync_legacy(old, state)
    validate(state)
    assert any(link["id"] == "conflict" for link in state["goal_links"])
    assert any(
        link["source_id"] == "g2" and link["target_id"] == "g3" and link["relation"] == "supports"
        for link in state["goal_links"]
    )
