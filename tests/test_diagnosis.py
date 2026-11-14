from __future__ import annotations

import copy
import sqlite3

import pytest

from electromotiv_pipeline.ssp.access import AccessService
from electromotiv_pipeline.ssp.consulting import FIELDS, ConsultingService
from electromotiv_pipeline.ssp.diagnosis import DiagnosisService
from electromotiv_pipeline.ssp.domain import ValidationError
from electromotiv_pipeline.ssp.store import ConflictError, Store


@pytest.fixture
def setup_diagnosis(tmp_path):
    store = Store(tmp_path / "diagnosis.sqlite3")
    admin = store.user(store.login("demo@graphflow.local", "Graphflow2026!"))
    project = store.list()[0]["id"]
    charter = ConsultingService(store)
    charter.command(
        project,
        admin,
        dict(action="save", version=1, fields=dict.fromkeys(FIELDS, "Условия проекта")),
    )
    charter.command(project, admin, dict(action="approve", version=2))
    return store, DiagnosisService(store), admin, project


def payload():
    return dict(
        sources=[
            dict(
                id="s1",
                name="Интервью с владельцем процесса",
                kind="interview",
                date="2026-10-01",
                reference="Руководитель производства; протокол встречи",
                summary="План заказов меняется в течение смены. Основание — интервью.",
            )
        ],
        findings=[
            dict(
                id="f1",
                name="Перепланирование заказов",
                kind="problem",
                description="Частое изменение плана приводит к задержкам",
                status="supported",
                source_ids=["sources:s1"],
                reason="Наблюдение подтверждено протоколом; объём задержек требует замера",
                owner_id="p1",
                check_due="",
                object_ref="processes:pr1",
            )
        ],
        summary="Изучен процесс планирования. Количественная оценка требует дополнительных данных.",
    )


def save(service, project, user, value):
    current = service.describe(project, user)
    service.command(project, user, dict(action="save", version=current["version"], payload=value))
    return service.describe(project, user)


def approve(service, project, user):
    current = service.describe(project, user)
    service.command(
        project,
        user,
        dict(action="approve", version=current["version"], context=current["context"]),
    )
    return service.describe(project, user)


def test_diagnosis_persists_without_altering_ssp_and_audits_evidence(setup_diagnosis):
    store, service, admin, project = setup_diagnosis
    original = store.get(project)
    saved = save(service, project, admin, payload())
    assert saved["issues"] == []
    assert saved["version"] == 1
    assert saved["metadata"]["findings:f1"]["created_by"] == admin["name"]
    accepted = approve(service, project, admin)
    assert accepted["approval_current"]
    assert accepted["approved_by"] == admin["name"]
    snapshot = service.history(project, admin, accepted["history"][0]["version"])["snapshot"]
    assert "snapshot" not in accepted["history"][0]
    with pytest.raises(KeyError):
        service.history(project, admin, 999)
    assert snapshot["evidence"]["sources"]["sources:s1"]["summary"]
    assert snapshot["evidence"]["charter"]["version"] == 3
    assert snapshot["evidence"]["owners"]["p1"]["name"]
    assert DiagnosisService(Store(store.path)).describe(project, admin)["approval_current"]
    assert store.get(project) == original
    with pytest.raises(ValidationError, match="уже согласована"):
        approve(service, project, admin)
    assert save(service, project, admin, payload())["approval_current"]  # No-op.
    changed = payload()
    changed["summary"] = "Дополненный итог"
    modified = save(service, project, admin, changed)
    assert not modified["approved_at"]
    assert (
        service.history(project, admin, modified["history"][1]["version"])["snapshot"]["payload"]
        == payload()
    )


def test_gate_requires_approved_charter_and_explicit_assumptions(setup_diagnosis):
    store, service, admin, project = setup_diagnosis
    incomplete = payload()
    incomplete["findings"][0]["status"] = "unverified"
    save(service, project, admin, incomplete)
    with pytest.raises(ValidationError, match="допущение"):
        approve(service, project, admin)
    incomplete["findings"][0].update(status="assumption", source_ids=[], check_due="")
    save(service, project, admin, incomplete)
    with pytest.raises(ValidationError, match="срок"):
        approve(service, project, admin)
    incomplete["findings"][0]["check_due"] = "2027-01-15"
    save(service, project, admin, incomplete)
    assert approve(service, project, admin)["approval_current"]
    charter = ConsultingService(store)
    charter.command(
        project, admin, dict(action="save", version=3, fields=dict.fromkeys(FIELDS, "Новая задача"))
    )
    assert not service.describe(project, admin)["approval_current"]
    with pytest.raises(ValidationError, match="постановку"):
        approve(service, project, admin)


def test_saved_draft_is_not_mistaken_for_ready_diagnosis(setup_diagnosis):
    _, service, admin, project = setup_diagnosis
    value = payload()
    value["sources"][0]["summary"] = ""
    value["findings"][0]["owner_id"] = ""
    result = save(service, project, admin, value)
    assert len(result["issues"]) >= 2
    with pytest.raises(ValidationError):
        approve(service, project, admin)
    result = save(service, project, admin, dict(sources=[], findings=[], summary=""))
    assert len(result["issues"]) == 2


def test_only_referenced_model_changes_invalidate_approval_and_stale_context_conflicts(
    setup_diagnosis,
):
    store, service, admin, project = setup_diagnosis
    save(service, project, admin, payload())
    accepted = approve(service, project, admin)
    current = store.get(project)
    current["state"]["products"][0]["description"] = "Неиспользуемая в диагностике информация"
    store.save(project, current["revision"], current["state"], admin)
    assert service.describe(project, admin)["approval_current"]
    current = store.get(project)
    current["state"]["processes"][0]["description"] = "Новые границы процесса"
    store.save(project, current["revision"], current["state"], admin)
    assert not service.describe(project, admin)["approval_current"]
    with pytest.raises(ConflictError, match="источники"):
        service.command(
            project,
            admin,
            dict(action="approve", version=accepted["version"], context=accepted["context"]),
        )
    assert approve(service, project, admin)["approval_current"]


def test_sources_cannot_reference_another_project(setup_diagnosis):
    store, service, admin, project = setup_diagnosis
    other = store.create("Другой клиент", admin["name"], admin)
    uploaded = store.upload(other, "other.txt", b"secret", "secret", "ok", admin)
    document = uploaded["state"]["documents"][0]
    value = payload()
    value["findings"][0]["source_ids"] = ["documents:" + document["id"]]
    with pytest.raises(ValidationError, match="источник отсутствует"):
        save(service, project, admin, value)
    assert "documents:" + document["id"] not in service.describe(project, admin)["catalog"]
    value["findings"][0].update(source_ids=[], owner_id="foreign-person")
    with pytest.raises(ValidationError, match="ответственный"):
        save(service, project, admin, value)


def test_document_fact_provenance_is_preserved_and_checked(setup_diagnosis):
    store, service, admin, project = setup_diagnosis
    uploaded = store.upload(project, "report.txt", b"report", "report", "ok", admin)
    document = uploaded["state"]["documents"][0]
    current = store.get(project)
    current["state"]["facts"].append(
        dict(
            id="fact-a",
            name="Задержки",
            kind="processes",
            document_id=document["id"],
            quote="15% заказов задержаны",
            confirmed=False,
        )
    )
    store.save(project, current["revision"], current["state"], admin)
    value = payload()
    value["findings"][0]["source_ids"] = ["facts:fact-a"]
    save(service, project, admin, value)
    accepted = approve(service, project, admin)
    snapshot = service.history(project, admin, accepted["history"][0]["version"])["snapshot"]
    assert snapshot["evidence"]["sources"]["documents:" + document["id"]]["sha256"]
    current = store.get(project)
    current["state"]["facts"][0]["quote"] = "Уточнённая оценка"
    store.save(project, current["revision"], current["state"], admin)
    assert not service.describe(project, admin)["approval_current"]
    assert snapshot["evidence"]["sources"]["facts:fact-a"]["quote"] == "15% заказов задержаны"


@pytest.mark.parametrize("role", ["viewer", "analyst", "expert"])
def test_project_access_and_revocation(setup_diagnosis, role):
    store, service, admin, project = setup_diagnosis
    store.add_user(
        dict(email="member@test.local", name="Участник", role="admin", password="ClientPass2026!")
    )
    member = store.user(store.login("member@test.local", "ClientPass2026!"))
    with pytest.raises(KeyError):
        service.describe(project, member)
    with pytest.raises(KeyError):
        service.history(project, member, 1)
    access = AccessService(store)
    access.change_member(project, admin, dict(email=member["email"], role=role, expected_role=None))
    assert service.describe(project, member)["role"] == role
    if role == "viewer":
        with pytest.raises(PermissionError):
            save(service, project, member, payload())
    else:
        save(service, project, member, payload())
    with pytest.raises(PermissionError):
        approve(service, project, member)
    stale = access.scope(project, member)
    access.change_member(project, admin, dict(email=member["email"], role=None, expected_role=role))
    with pytest.raises(KeyError):
        service.command(project, stale, dict(action="save", version=1, payload=payload()))


def test_version_conflict_cannot_overwrite_another_consultant(setup_diagnosis):
    _, service, admin, project = setup_diagnosis
    save(service, project, admin, payload())
    with pytest.raises(ConflictError):
        service.command(project, admin, dict(action="save", version=0, payload=payload()))


@pytest.mark.parametrize(
    "change",
    [
        "duplicate",
        "bad-date",
        "unknown-state",
        "bad-list",
        "too-long",
        "bad-object",
        "duplicate-source",
    ],
)
def test_invalid_input_does_not_write_partial_state(setup_diagnosis, change):
    _, service, admin, project = setup_diagnosis
    value = payload()
    if change == "duplicate":
        value["findings"].append(copy.deepcopy(value["findings"][0]))
    elif change == "bad-date":
        value["sources"][0]["date"] = "2026-02-30"
    elif change == "unknown-state":
        value["findings"][0]["status"] = "auto-confirmed"
    elif change == "bad-list":
        value["findings"][0]["source_ids"] = [{"id": "bad"}]
    elif change == "too-long":
        value["findings"][0]["reason"] = "x" * 5001
    elif change == "bad-object":
        value["findings"][0]["object_ref"] = "processes:foreign"
    else:
        value["findings"][0]["source_ids"] = ["sources:s1", "sources:s1"]
    with pytest.raises(ValidationError):
        save(service, project, admin, value)
    assert service.describe(project, admin)["version"] == 0


def test_legacy_database_has_backup_before_diagnosis_tables_are_added(setup_diagnosis):
    store, _, admin, project = setup_diagnosis
    original = store.get(project)
    with store.connect() as db:
        db.executescript("DROP TABLE diagnosis_events; DROP TABLE consulting_diagnoses;")
    reopened = Store(store.path)
    assert reopened.get(project) == original
    backup = store.path.with_name("diagnosis.before-diagnosis.sqlite3")
    with sqlite3.connect(backup) as db:
        assert db.execute("SELECT count(*) FROM projects").fetchone()[0] == 1
    assert DiagnosisService(reopened).describe(project, admin)["version"] == 0
