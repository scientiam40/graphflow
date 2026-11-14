import copy

import pytest

from electromotiv_pipeline.ssp.domain import ValidationError, validate
from electromotiv_pipeline.ssp.processes import ProcessService, compare
from electromotiv_pipeline.ssp.store import ConflictError, Store


@pytest.fixture
def process_model(tmp_path):
    store = Store(tmp_path / "processes.sqlite3")
    service = ProcessService(store)
    project = store.get(store.list()[0]["id"])
    user = dict(role="admin", name="Тест")
    project = service.command(project["id"], "new", "example", dict(revision=1), user)
    process_id = project["state"]["processes"][-1]["id"]
    return store, service, project, process_id, user


def target(model):
    store, service, project, process_id, user = model
    changed = service.command(
        project["id"], process_id, "scenario", dict(revision=project["revision"]), user
    )
    return store, service, changed, process_id, user


def test_example_is_explicit_and_repeat_is_rejected(process_model):
    store, service, project, process_id, user = process_model
    state = project["state"]
    assert len(state["process_steps"]) == 8
    assert len(state["process_flows"]) == 8
    assert state["processes"][-1]["example_key"] == "order-to-delivery"
    assert all(not s.get("position_id") for s in state["process_steps"])
    assert all(s["process_id"] == process_id for s in state["process_steps"])
    with pytest.raises(ValidationError, match="уже добавлен"):
        service.command(project["id"], "new", "example", dict(revision=2), user)
    assert store.get(project["id"])["revision"] == 2


def test_target_is_independent_and_unchanged_has_no_tasks(process_model):
    _, service, project, process_id, user = target(process_model)
    state = project["state"]
    scenario_id = state["process_scenarios"][-1]["id"]
    assert len(state["process_steps"]) == 16
    current = [s for s in state["process_steps"] if not s.get("scenario_id")]
    planned = [s for s in state["process_steps"] if s.get("scenario_id") == scenario_id]
    assert {s["origin_key"] for s in planned} == {s["id"] for s in current}
    assert not compare(state, process_id, scenario_id)
    after = service.command(
        project["id"],
        process_id,
        "plan",
        dict(revision=project["revision"], scenario_id=scenario_id),
        user,
    )
    assert after["state"]["actions"] == state["actions"]


def test_compare_generates_tasks_once_with_owner_and_source(process_model):
    store, service, project, process_id, user = target(process_model)
    state = copy.deepcopy(project["state"])
    scenario_id = state["process_scenarios"][-1]["id"]
    step = next(s for s in state["process_steps"] if s.get("scenario_id") == scenario_id)
    step.update(name="Обработать заказ в одном окне", position_id="position-p2")
    saved = store.save(project["id"], project["revision"], state, user)
    planned = service.command(
        project["id"],
        process_id,
        "plan",
        dict(revision=saved["revision"], scenario_id=scenario_id),
        user,
    )
    generated = [a for a in planned["state"]["actions"] if a.get("scenario_id") == scenario_id]
    assert len(generated) == 1
    assert generated[0]["owner_position_id"] == "position-p2"
    assert generated[0]["status"] == "todo"
    assert generated[0]["process_id"] == process_id
    assert "Сейчас:" in generated[0]["description"]
    assert "Цель:" in generated[0]["description"]
    repeated = service.command(
        project["id"],
        process_id,
        "plan",
        dict(revision=planned["revision"], scenario_id=scenario_id),
        user,
    )
    assert len(repeated["state"]["actions"]) == len(planned["state"]["actions"])


def test_stale_baseline_is_rejected_but_layout_change_is_allowed(process_model):
    store, service, project, process_id, user = target(process_model)
    state = copy.deepcopy(project["state"])
    scenario_id = state["process_scenarios"][-1]["id"]
    state["process_steps"][0]["x"] = 120
    saved = store.save(project["id"], project["revision"], state, user)
    saved = service.command(
        project["id"],
        process_id,
        "plan",
        dict(revision=saved["revision"], scenario_id=scenario_id),
        user,
    )
    state = copy.deepcopy(saved["state"])
    state["process_steps"][0]["name"] = "Актуальный процесс изменён"
    saved = store.save(project["id"], saved["revision"], state, user)
    with pytest.raises(ValidationError, match="Текущий процесс изменился"):
        service.command(
            project["id"],
            process_id,
            "plan",
            dict(revision=saved["revision"], scenario_id=scenario_id),
            user,
        )


def test_flows_cannot_cross_process_or_scenario(process_model):
    _, _, project, _, _ = target(process_model)
    state = copy.deepcopy(project["state"])
    state["process_flows"][0]["to_step_id"] = state["process_steps"][-1]["id"]
    with pytest.raises(ValidationError, match="одной схемы"):
        validate(state)
    state = copy.deepcopy(project["state"])
    state["process_flows"][0]["to_step_id"] = "missing"
    with pytest.raises(ValidationError):
        validate(state)


def test_commands_respect_role_and_revision(process_model):
    store, service, project, process_id, user = process_model
    with pytest.raises(PermissionError):
        service.command(
            project["id"], process_id, "scenario", dict(revision=2), dict(user, role="viewer")
        )
    with pytest.raises(ConflictError):
        service.command(project["id"], process_id, "scenario", dict(revision=1), user)
    assert store.get(project["id"])["revision"] == 2


def test_removed_step_and_sequence_are_in_plan(process_model):
    store, service, project, process_id, user = target(process_model)
    state = copy.deepcopy(project["state"])
    scenario_id = state["process_scenarios"][-1]["id"]
    row = next(s for s in state["process_steps"] if s.get("scenario_id") == scenario_id)
    state["process_steps"] = [s for s in state["process_steps"] if s["id"] != row["id"]]
    state["process_flows"] = [
        f for f in state["process_flows"] if row["id"] not in (f["from_step_id"], f["to_step_id"])
    ]
    saved = store.save(project["id"], project["revision"], state, user)
    planned = service.command(
        project["id"],
        process_id,
        "plan",
        dict(revision=saved["revision"], scenario_id=scenario_id),
        user,
    )
    actions = [a for a in planned["state"]["actions"] if a.get("scenario_id") == scenario_id]
    assert any(a["name"].startswith("Убрать шаг") for a in actions)
    assert any(a["name"].startswith("Изменить последовательность") for a in actions)
