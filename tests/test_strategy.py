from __future__ import annotations

import copy
import sqlite3

import pytest

from electromotiv_pipeline.ssp.access import AccessService
from electromotiv_pipeline.ssp.consulting import FIELDS, ConsultingService
from electromotiv_pipeline.ssp.diagnosis import DiagnosisService
from electromotiv_pipeline.ssp.domain import ValidationError
from electromotiv_pipeline.ssp.store import ConflictError, Store
from electromotiv_pipeline.ssp.strategy import StrategyService


@pytest.fixture
def strategy(tmp_path):
    return strategy_model(tmp_path)


def strategy_model(tmp_path):
    store = Store(tmp_path / "strategy.sqlite3")
    admin = store.user(store.login("demo@graphflow.local", "Graphflow2026!"))
    project = store.list()[0]["id"]
    charter = ConsultingService(store)
    charter.command(
        project,
        admin,
        dict(action="save", version=1, fields=dict.fromkeys(FIELDS, "Задача проекта")),
    )
    charter.command(project, admin, dict(action="approve", version=2))
    diagnosis = DiagnosisService(store)
    payload = dict(
        sources=[],
        summary="Предварительная диагностика",
        findings=[
            dict(
                id="finding",
                name="Проблема планирования",
                kind="problem",
                description="Нестабильные сроки",
                status="assumption",
                source_ids=[],
                reason="Проверить статистику",
                owner_id="p1",
                check_due="2027-01-01",
                object_ref="processes:pr1",
            )
        ],
    )
    diagnosis.command(project, admin, dict(action="save", version=0, payload=payload))
    current = diagnosis.describe(project, admin)
    diagnosis.command(project, admin, dict(action="approve", version=1, context=current["context"]))
    return store, StrategyService(store), admin, project


def payload():
    return dict(
        criteria=[
            dict(id="cost", name="Доступность ресурсов", weight=2),
            dict(id="effect", name="Ожидаемый эффект", weight=1),
        ],
        options=[
            dict(
                id="a",
                name="Рост",
                description="Расширить производство",
                risks="Риск спроса",
                resources="Инвестиции",
                scores=dict(cost=5, effect=5),
            ),
            dict(
                id="b",
                name="Стабилизация",
                description="Улучшить планирование",
                risks="Медленный рост",
                resources="Команда проекта",
                scores=dict(cost=4, effect=3),
            ),
        ],
        selected_id="b",
        reason="Выбран меньший риск; рост отложен до проверки спроса",
        finding_ids=["finding"],
        goal_ids=["g1"],
    )


def save(service, project, user, data):
    current = service.describe(project, user)
    service.command(project, user, dict(action="save", version=current["version"], payload=data))
    return service.describe(project, user)


def approve(service, project, user):
    current = service.describe(project, user)
    service.command(
        project,
        user,
        dict(action="approve", version=current["version"], context=current["context"]),
    )
    return service.describe(project, user)


def test_choice_is_human_weighted_and_preserves_rejected_alternative(strategy):
    store, service, admin, project = strategy
    before = store.get(project)
    saved = save(service, project, admin, payload())
    assert saved["scores"] == {"a": 5, "b": 3.67}
    assert not saved["issues"]
    accepted = approve(service, project, admin)
    assert accepted["approval_current"]
    assert accepted["payload"]["selected_id"] == "b"  # Scores never choose instead of the person.
    snapshot = service.history(project, admin, 2)
    assert len(snapshot["payload"]["options"]) == 2
    assert snapshot["evidence"]["findings"]["finding"]["status"] == "assumption"
    assert snapshot["evidence"]["goals"]["g1"]["name"]
    assert store.get(project) == before
    assert StrategyService(Store(store.path)).describe(project, admin)["approval_current"]
    assert save(service, project, admin, payload())["version"] == 2
    changed = dict(payload(), reason="Обновлённое обоснование")
    assert not save(service, project, admin, changed)["approved_at"]
    assert service.history(project, admin, 2)["payload"] == payload()


def test_changed_diagnosis_invalidates_choice_and_old_context_cannot_approve(strategy):
    store, service, admin, project = strategy
    save(service, project, admin, payload())
    accepted = approve(service, project, admin)
    diagnosis = DiagnosisService(store)
    current = diagnosis.describe(project, admin)
    current["payload"]["summary"] = "Пересмотр исходной картины"
    diagnosis.command(
        project, admin, dict(action="save", version=current["version"], payload=current["payload"])
    )
    assert not service.describe(project, admin)["approval_current"]
    with pytest.raises(ConflictError):
        service.command(
            project,
            admin,
            dict(action="approve", version=accepted["version"], context=accepted["context"]),
        )
    with pytest.raises(ValidationError, match="диагностику"):
        approve(service, project, admin)


@pytest.mark.parametrize("gap", ["alternative", "criterion", "source", "reason", "score", "risk"])
def test_incomplete_draft_saves_but_cannot_be_approved(strategy, gap):
    _, service, admin, project = strategy
    value = payload()
    if gap == "alternative":
        value["options"] = value["options"][:1]
        value["selected_id"] = "a"
    elif gap == "criterion":
        value["criteria"][0]["name"] = ""
    elif gap == "source":
        value["finding_ids"] = []
    elif gap == "reason":
        value["reason"] = ""
    elif gap == "score":
        value["options"][0]["scores"] = {}
    else:
        value["options"][0]["risks"] = ""
    assert save(service, project, admin, value)["issues"]
    with pytest.raises(ValidationError):
        approve(service, project, admin)


@pytest.mark.parametrize("bad", [True, float("nan"), float("inf"), -1, 6, "5"])
def test_invalid_scores_never_write(strategy, bad):
    _, service, admin, project = strategy
    value = payload()
    value["options"][0]["scores"]["cost"] = bad
    with pytest.raises(ValidationError):
        save(service, project, admin, value)
    assert service.describe(project, admin)["version"] == 0


def test_unknown_references_duplicate_ids_and_stale_version_are_rejected(strategy):
    _, service, admin, project = strategy
    for field in ("finding_ids", "goal_ids"):
        value = dict(payload(), **{field: ["foreign-object"]})
        with pytest.raises(ValidationError):
            save(service, project, admin, value)
    value = payload()
    value["options"].append(copy.deepcopy(value["options"][0]))
    with pytest.raises(ValidationError):
        save(service, project, admin, value)
    save(service, project, admin, payload())
    with pytest.raises(ConflictError):
        service.command(project, admin, dict(action="save", version=0, payload=payload()))


@pytest.mark.parametrize("role", ["viewer", "analyst", "expert"])
def test_project_permissions_and_revocation(strategy, role):
    store, service, admin, project = strategy
    store.add_user(
        dict(email="member@test.local", name="Участник", role="admin", password="ClientPass2026!")
    )
    member = store.user(store.login("member@test.local", "ClientPass2026!"))
    with pytest.raises(KeyError):
        service.describe(project, member)
    access = AccessService(store)
    access.change_member(project, admin, dict(email=member["email"], role=role, expected_role=None))
    if role == "viewer":
        with pytest.raises(PermissionError):
            save(service, project, member, payload())
    else:
        save(service, project, member, payload())
    with pytest.raises(PermissionError):
        approve(service, project, member)
    access.change_member(project, admin, dict(email=member["email"], role=None, expected_role=role))
    with pytest.raises(KeyError):
        service.history(project, member, 1)


def test_backup_and_repeated_initialization_preserve_model(strategy):
    store, service, admin, project = strategy
    save(service, project, admin, payload())
    original = store.get(project)
    with store.connect() as db:
        db.executescript("DROP TABLE strategic_choices; DROP TABLE strategy_events;")
    reopened = Store(store.path)
    assert reopened.get(project) == original
    backup = store.path.with_name("strategy.before-strategy.sqlite3")
    with sqlite3.connect(backup) as db:
        assert db.execute("SELECT count(*) FROM projects").fetchone()[0] == 1
    assert StrategyService(reopened).describe(project, admin)["version"] == 0


def test_deleted_goal_is_a_repairable_link_and_history_keeps_original(strategy):
    store, service, admin, project = strategy
    current = store.get(project)
    goal = dict(current["state"]["goals"][0], id="temporary-goal", name="Временная цель")
    current["state"]["goals"].append(goal)
    store.save(project, current["revision"], current["state"], admin)
    value = dict(payload(), goal_ids=[goal["id"]])
    save(service, project, admin, value)
    approve(service, project, admin)
    current = store.get(project)
    current["state"]["goals"] = [g for g in current["state"]["goals"] if g["id"] != goal["id"]]
    store.save(project, current["revision"], current["state"], admin)
    stale = service.describe(project, admin)
    assert not stale["approval_current"]
    assert stale["issues"]
    assert stale["payload"]["goal_ids"] == [goal["id"]]
    assert (
        service.history(project, admin, 2)["evidence"]["goals"][goal["id"]]["name"] == goal["name"]
    )
    assert not save(service, project, admin, dict(value, goal_ids=[]))["issues"]
