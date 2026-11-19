from __future__ import annotations

import copy
import sqlite3

import pytest
from test_strategy import payload as choice_payload
from test_strategy import strategy_model

from electromotiv_pipeline.ssp.access import AccessService
from electromotiv_pipeline.ssp.domain import ValidationError
from electromotiv_pipeline.ssp.execution import ExecutionService, metrics_for_period, portfolio
from electromotiv_pipeline.ssp.store import ConflictError, Store
from electromotiv_pipeline.ssp.strategy import StrategyService


@pytest.fixture
def execution(tmp_path):
    return execution_model(tmp_path)


def execution_model(tmp_path):
    store, strategy, admin, project = strategy_model(tmp_path)
    strategy.command(project, admin, dict(action="save", version=0, payload=choice_payload()))
    current = strategy.describe(project, admin)
    strategy.command(project, admin, dict(action="approve", version=1, context=current["context"]))
    return store, ExecutionService(store), admin, project


def initiative(key="i1", **values):
    return dict(
        dict(
            id=key,
            name="Улучшить планирование",
            goal_ids=["g2"],
            action_ids=["a2"],
            owner_id="p2",
            due="2026-12-15",
            budget=25000,
            resources="Команда продаж",
            result="Сократить задержки",
            depends_on=[],
        ),
        **values,
    )


def decision(key="d1", **values):
    return dict(
        dict(
            id=key,
            name="Внедрить правила планирования",
            owner_id="p2",
            due="2026-12-15",
            action_id="a2",
            check_result="",
            followup_id="",
        ),
        **values,
    )


def review(key="r1", period="2026-10", **values):
    return dict(
        dict(
            id=key,
            period=period,
            summary="Отклонения рассмотрены",
            decisions=[decision()],
            explanations=dict(m1="Причины отклонения обсуждены", m2="Данные требуют проверки"),
        ),
        **values,
    )


def save(service, project, user, payload):
    current = service.describe(project, user)
    service.command(project, user, dict(action="save", version=current["version"], payload=payload))
    return service.describe(project, user)


def close(service, project, user, key="r1"):
    current = service.describe(project, user)
    service.command(
        project,
        user,
        dict(
            action="close",
            version=current["version"],
            review_id=key,
            context=current["reviews"][key]["context"],
        ),
    )
    return service.describe(project, user)


def task_done(store, project, user):
    current = store.get(project)
    task = next(a for a in current["state"]["actions"] if a["id"] == "a2")
    task.update(status="done", completion_evidence="Протокол внедрения")
    store.save(project, current["revision"], current["state"], user)


def test_initiative_reuses_tasks_and_does_not_claim_business_success(execution):
    store, service, admin, project = execution
    original = store.get(project)
    saved = save(service, project, admin, dict(initiatives=[initiative()], reviews=[]))
    assert saved["portfolio"]["i1"]["percent"] == 0
    assert not saved["initiative_issues"]["i1"]
    assert store.get(project) == original
    task_done(store, project, admin)
    updated = service.describe(project, admin)
    assert updated["portfolio"]["i1"]["percent"] == 100
    assert metrics_for_period(store.get(project)["state"], "2026-10") == metrics_for_period(
        original["state"], "2026-10"
    )
    assert (
        ExecutionService(Store(store.path)).describe(project, admin)["payload"] == saved["payload"]
    )


def test_month_is_exact_missing_is_not_zero_and_period_plan_is_used(execution):
    store, _, _, project = execution
    state = store.get(project)["state"]
    state["observations"] = [
        dict(id="o1", metric_id="m1", period="2026-10", value=0),
        dict(id="o2", metric_id="m1", period="2026-11", value=100),
    ]
    state["metric_plans"] = [dict(id="p1", metric_id="m1", period="2026-10", value=80)]
    october = {m["id"]: m for m in metrics_for_period(state, "2026-10")}
    assert october["m1"]["actual"] == 0
    assert not october["m1"]["missing"]
    assert october["m1"]["target"] == 80
    assert october["m2"]["missing"]
    assert all(m["missing"] for m in metrics_for_period(state, "2026-09"))


def test_rounding_never_unblocks_an_unfinished_dependency():
    actions = [dict(id=f"task{i}", status="done" if i < 199 else "doing") for i in range(200)]
    data = dict(
        initiatives=[
            dict(id="source", action_ids=[a["id"] for a in actions], depends_on=[]),
            dict(id="dependent", action_ids=["task0"], depends_on=["source"]),
        ]
    )
    result = portfolio(dict(actions=actions), data)
    assert result["source"]["percent"] == 99.5
    assert result["dependent"]["blocked"]


def test_review_close_freezes_snapshot_and_keeps_unfinished_decision(execution):
    store, service, admin, project = execution
    payload = dict(initiatives=[initiative()], reviews=[review()])
    saved = save(service, project, admin, payload)
    assert not saved["reviews"]["r1"]["issues"]
    accepted = close(service, project, admin)
    assert accepted["reviews"]["r1"]["closed"]
    assert accepted["pending"][0]["reference"] == "r1:d1"
    snapshot = service.snapshot(project, admin, "r1")
    assert snapshot["basis"]["tasks"]["a2"]["status"] == "todo"
    current = store.get(project)
    current["state"]["observations"][0]["value"] = 0
    store.save(project, current["revision"], current["state"], admin)
    assert service.describe(project, admin)["reviews"]["r1"]["basis_changed"]
    assert service.snapshot(project, admin, "r1") == snapshot
    for change in ("edit", "delete"):
        altered = copy.deepcopy(payload)
        if change == "edit":
            altered["reviews"][0]["summary"] = "Подмена протокола"
        else:
            altered["reviews"] = []
        with pytest.raises(ValidationError, match="неизменяем"):
            save(service, project, admin, altered)
    assert service.history(project, admin, 1) == payload


def test_completed_task_stays_pending_until_business_effect_reviewed(execution):
    store, service, admin, project = execution
    original = dict(initiatives=[initiative()], reviews=[review()])
    save(service, project, admin, original)
    close(service, project, admin)
    task_done(store, project, admin)
    assert service.describe(project, admin)["pending"][0]["task_status"] == "done"
    followup = review("r2", "2026-11", decisions=[decision("d2", followup_id="r1:d1")])
    payload = dict(original, reviews=[review(), followup])
    save(service, project, admin, payload)
    with pytest.raises(ValidationError, match="эффект"):
        close(service, project, admin, "r2")
    followup["decisions"][0]["check_result"] = "План внедрён, эффект пока не достигнут; нужен замер"
    save(service, project, admin, payload)
    accepted = close(service, project, admin, "r2")
    assert accepted["pending"] == []
    assert service.snapshot(project, admin, "r1")["basis"]["tasks"]["a2"]["status"] == "todo"
    assert service.snapshot(project, admin, "r2")["basis"]["tasks"]["a2"]["status"] == "done"


@pytest.mark.parametrize("gap", ["explanation", "summary", "owner", "task", "period"])
def test_close_requires_complete_review(execution, gap):
    _, service, admin, project = execution
    item = review()
    if gap == "explanation":
        item["explanations"] = {}
    elif gap == "summary":
        item["summary"] = ""
    elif gap == "owner":
        item["decisions"][0]["owner_id"] = ""
    elif gap == "task":
        item["decisions"][0]["action_id"] = ""
    else:
        item["period"] = ""
    save(service, project, admin, dict(initiatives=[], reviews=[item]))
    with pytest.raises(ValidationError):
        close(service, project, admin)


def test_stale_source_context_and_version_cannot_close_or_overwrite(execution):
    store, service, admin, project = execution
    saved = save(service, project, admin, dict(initiatives=[], reviews=[review()]))
    task_done(store, project, admin)
    with pytest.raises(ConflictError):
        service.command(
            project,
            admin,
            dict(
                action="close",
                version=saved["version"],
                review_id="r1",
                context=saved["reviews"]["r1"]["context"],
            ),
        )
    with pytest.raises(ConflictError):
        service.command(project, admin, dict(action="save", version=0, payload=saved["payload"]))


def test_review_requires_current_approved_strategy(execution):
    store, service, admin, project = execution
    save(service, project, admin, dict(initiatives=[], reviews=[review()]))
    strategy = StrategyService(store)
    current = strategy.describe(project, admin)
    current["payload"]["reason"] = "Новые основания выбора"
    strategy.command(
        project, admin, dict(action="save", version=current["version"], payload=current["payload"])
    )
    with pytest.raises(ValidationError, match="стратегическое решение"):
        close(service, project, admin)


def test_dependencies_are_acyclic_and_block_transitively(execution):
    _, service, admin, project = execution
    payload = dict(
        initiatives=[
            initiative("a", action_ids=[]),
            initiative("b", depends_on=["a"]),
            initiative("c", depends_on=["b"]),
        ],
        reviews=[],
    )
    result = save(service, project, admin, payload)
    assert result["portfolio"]["b"]["blocked"]
    assert result["portfolio"]["c"]["blocked"]
    payload["initiatives"][0]["depends_on"] = ["c"]
    with pytest.raises(ValidationError, match="цикл"):
        save(service, project, admin, payload)


@pytest.mark.parametrize(
    "bad", ["foreign", "negative-budget", "nan", "bad-month", "duplicate-month", "foreign-followup"]
)
def test_invalid_or_foreign_references_do_not_write(execution, bad):
    _, service, admin, project = execution
    payload = dict(initiatives=[initiative()], reviews=[review()])
    if bad == "foreign":
        payload["initiatives"][0]["action_ids"] = ["another-project-task"]
    elif bad == "negative-budget":
        payload["initiatives"][0]["budget"] = -1
    elif bad == "nan":
        payload["initiatives"][0]["budget"] = float("nan")
    elif bad == "bad-month":
        payload["reviews"][0]["period"] = "2026-13"
    elif bad == "duplicate-month":
        payload["reviews"].append(review("r2"))
    else:
        payload["reviews"][0]["decisions"][0]["followup_id"] = "other-review:decision"
    with pytest.raises(ValidationError):
        save(service, project, admin, payload)
    assert service.describe(project, admin)["version"] == 0


@pytest.mark.parametrize("role", ["viewer", "analyst", "expert"])
def test_access_and_revocation_apply_to_every_review(execution, role):
    store, service, admin, project = execution
    store.add_user(
        dict(email="worker@test.local", name="Участник", role="admin", password="ClientPass2026!")
    )
    user = store.user(store.login("worker@test.local", "ClientPass2026!"))
    with pytest.raises(KeyError):
        service.describe(project, user)
    access = AccessService(store)
    save(service, project, admin, dict(initiatives=[], reviews=[review()]))
    access.change_member(project, admin, dict(email=user["email"], role=role, expected_role=None))
    if role == "viewer":
        with pytest.raises(PermissionError):
            save(service, project, user, dict(initiatives=[], reviews=[review()]))
    else:
        save(service, project, user, dict(initiatives=[], reviews=[review()]))
    with pytest.raises(PermissionError):
        close(service, project, user)
    access.change_member(project, admin, dict(email=user["email"], role=None, expected_role=role))
    with pytest.raises(KeyError):
        service.snapshot(project, user, "r1")


def test_backup_before_migration_preserves_existing_data(execution):
    store, _, admin, project = execution
    original = store.get(project)
    with store.connect() as db:
        db.executescript(
            "DROP TABLE management_reviews; DROP TABLE delivery_events; "
            "DROP TABLE strategy_delivery;"
        )
    restored = Store(store.path)
    assert restored.get(project) == original
    backup = store.path.with_name("strategy.before-delivery.sqlite3")
    with sqlite3.connect(backup) as db:
        assert db.execute("SELECT count(*) FROM projects").fetchone()[0] == 1
    assert ExecutionService(restored).describe(project, admin)["version"] == 0
