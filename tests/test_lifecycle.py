import json
from uuid import uuid4

import pytest
from test_execution import close, decision, execution_model, initiative, review, save

from electromotiv_pipeline.ssp.acceptance import AcceptanceService
from electromotiv_pipeline.ssp.access import AccessService
from electromotiv_pipeline.ssp.domain import ValidationError
from electromotiv_pipeline.ssp.governance import GovernanceService
from electromotiv_pipeline.ssp.implementation import ImplementationService
from electromotiv_pipeline.ssp.organization import OrganizationService
from electromotiv_pipeline.ssp.shared719 import Shared719Service
from electromotiv_pipeline.ssp.store import ConflictError, Store


@pytest.fixture
def execution(tmp_path):
    return execution_model(tmp_path)


@pytest.fixture
def basic(tmp_path):
    store = Store(tmp_path / "model.sqlite3")
    user = store.user(store.login("demo@graphflow.local", "Graphflow2026!"))
    return store, user, store.list()[0]["id"]


def member(store, project, admin, email="client@example.test", role="viewer"):
    store.add_user(dict(email=email, name="Заказчик", role="viewer", password="TestPassword123!"))
    user = store.user(store.login(email, "TestPassword123!"))
    AccessService(store).change_member(
        project, admin, dict(email=email, expected_role=None, role=role)
    )
    return user


def result_data(reviewer, **values):
    return dict(
        dict(
            name="Стратегия",
            content="Вариант 1",
            criteria="Согласованы цели и бюджет",
            reviewer_id=reviewer["id"],
        ),
        **values,
    )


def test_acceptance_return_revise_accept_preserves_submitted_versions(basic):
    store, admin, project = basic
    client = member(store, project, admin)
    service = AcceptanceService(store)
    service.command(project, admin, dict(action="create", **result_data(client)))
    item = service.describe(project, client)["items"][0]
    key = item["id"]
    service.command(project, admin, dict(action="submit", id=key, version=1))
    submitted = service.describe(project, admin)["items"][0]["payload"]["submitted_model"]
    with pytest.raises(PermissionError):
        service.command(
            project, admin, dict(action="accept", id=key, version=2, note="Чужое решение")
        )
    service.command(
        project, client, dict(action="comment", id=key, version=2, note="Уточнить бюджет")
    )
    service.command(
        project, client, dict(action="return", id=key, version=3, note="Доработать расчёт")
    )
    service.command(
        project,
        admin,
        dict(action="revise", id=key, version=4, **result_data(client, content="Вариант 2")),
    )
    service.command(project, admin, dict(action="submit", id=key, version=5))
    service.command(
        project, client, dict(action="accept", id=key, version=6, note="Критерии выполнены")
    )
    accepted = service.describe(project, client)["items"][0]
    assert accepted["status"] == "accepted"
    assert accepted["history"][1]["snapshot"]["payload"]["content"] == "Вариант 1"
    assert accepted["history"][1]["snapshot"]["payload"]["submitted_model"] == submitted
    assert accepted["history"][-1]["snapshot"]["payload"]["content"] == "Вариант 2"
    assert "Уточнить бюджет" in [e["note"] for e in accepted["history"]]
    with pytest.raises(ValidationError):
        service.command(
            project, admin, dict(action="revise", id=key, version=7, **result_data(client))
        )
    reopened = AcceptanceService(Store(store.path)).describe(project, client)["items"][0]
    assert reopened == accepted


def test_acceptance_acl_revocation_and_conflict(basic):
    store, admin, project = basic
    client = member(store, project, admin)
    service = AcceptanceService(store)
    with pytest.raises(PermissionError):
        service.command(project, client, dict(action="create", **result_data(client)))
    service.command(project, admin, dict(action="create", **result_data(client)))
    key = service.describe(project, admin)["items"][0]["id"]
    service.command(project, admin, dict(action="submit", id=key, version=1))
    with pytest.raises(ConflictError):
        service.command(project, client, dict(action="accept", id=key, version=1, note="Принято"))
    AccessService(store).change_member(
        project, admin, dict(email=client["email"], expected_role="viewer", role=None)
    )
    with pytest.raises(KeyError):
        service.command(project, client, dict(action="accept", id=key, version=2, note="Принято"))


def test_shared_profile_two_projects_and_company_isolation(basic):
    store, admin, project = basic
    other = store.create("Другая компания", admin["name"], admin)
    second = store.create("", admin["name"], admin, "Второй проект", organization_project=project)
    with store.connect() as db:
        assert db.execute("SELECT count(*) FROM companies").fetchone()[0] == 2
        assert db.execute("SELECT count(*) FROM client_accounts").fetchone()[0] == 2
    service = OrganizationService(store)
    first = service.describe(project, admin)
    assert service.describe(second, admin)["company_id"] == first["company_id"]
    assert service.describe(other, admin)["company_id"] != first["company_id"]
    service.command(
        project,
        admin,
        dict(
            action="profile",
            version=1,
            name="Общая компания",
            industry="Промышленность",
            description="Единая карточка",
        ),
    )
    assert store.get(second)["state"]["company"]["name"] == "Общая компания"
    service.command(
        project,
        admin,
        dict(
            action="record",
            kind="units",
            version=0,
            name="Центр стратегии",
            description="Общее подразделение",
        ),
    )
    record = service.describe(second, admin)["records"][0]
    assert not record["linked"]
    service.command(second, admin, dict(action="link", id=record["id"]))
    service.command(
        second,
        admin,
        dict(
            action="record",
            kind="units",
            id=record["id"],
            version=1,
            name="Центр развития",
            description="Новое описание",
        ),
    )
    assert service.describe(project, admin)["records"][0]["payload"]["name"] == "Центр развития"
    assert service.describe(other, admin)["records"] == []
    with pytest.raises(ValidationError):
        service.command(other, admin, dict(action="link", id=record["id"]))
    with pytest.raises(ConflictError):
        service.command(project, admin, dict(action="profile", version=1, name="Устаревшая версия"))
    assert Store(store.path).get(second)["state"]["company"]["name"] == "Общая компания"


def test_profile_publish_is_explicit_idempotent_and_access_scoped(basic):
    store, admin, project = basic
    service = OrganizationService(store)
    assert service.describe(project, admin)["records"] == []
    service.command(
        project, admin, dict(action="publish", kind="people", source_id="p1", version=0)
    )
    with pytest.raises(ConflictError):
        service.command(
            project, admin, dict(action="publish", kind="people", source_id="p1", version=0)
        )
    assert len(service.describe(project, admin)["records"]) == 1
    viewer = member(store, project, admin)
    with pytest.raises(PermissionError):
        service.command(
            project, viewer, dict(action="publish", kind="people", source_id="p2", version=0)
        )
    other = store.create("Закрытая", admin["name"], admin)
    with pytest.raises(KeyError):
        service.describe(other, viewer)
    with pytest.raises(KeyError):
        # The global account role does not grant organization membership.
        store.create("Чужая", "Заказчик", dict(viewer, role="admin"), organization_project=other)


def prepare_adoption(execution):
    store, delivery, admin, project = execution
    service = ImplementationService(store)
    current = store.get(project)
    current["state"]["process_steps"] = [
        dict(
            id="step1",
            name="Принять заказ",
            description="Вход",
            process_id="pr1",
            scenario_id="",
            kind="operation",
            x=0,
            y=0,
        ),
        dict(
            id="step2",
            name="Проверить заказ",
            description="Контроль",
            process_id="pr1",
            scenario_id="",
            kind="decision",
            x=200,
            y=0,
        ),
    ]
    current["state"]["process_flows"] = [
        dict(
            id="flow1",
            name="",
            process_id="pr1",
            scenario_id="",
            from_step_id="step1",
            to_step_id="step2",
        )
    ]
    store.save(project, current["revision"], current["state"], admin)
    before = store.get(project)
    service.command(
        project,
        admin,
        dict(
            action="scenario", revision=before["revision"], process_id="pr1", name="Целевой процесс"
        ),
    )
    current = service.describe(project, admin)
    scenario = current["scenarios"][-1]["id"]
    steps = [
        {k: r.get(k, "") for k in ("id", "name", "description", "kind")}
        for r in current["steps"]
        if r.get("scenario_id") == scenario
    ]
    flows = [
        {k: r.get(k, "") for k in ("id", "name", "from_step_id", "to_step_id")}
        for r in current["flows"]
        if r.get("scenario_id") == scenario
    ]
    # Seed demo has a canonical process model.
    if not steps:
        raise AssertionError("Expected demo process steps")
    steps[0]["name"] = "Новый порядок обработки"
    service.command(
        project,
        admin,
        dict(
            action="target",
            revision=current["revision"],
            scenario_id=scenario,
            steps=steps,
            flows=flows,
        ),
    )
    current = service.describe(project, admin)
    service.command(
        project, admin, dict(action="plan", revision=current["revision"], scenario_id=scenario)
    )
    tasks = [
        a["id"] for a in store.get(project)["state"]["actions"] if a.get("scenario_id") == scenario
    ]
    save(delivery, project, admin, dict(initiatives=[initiative(action_ids=tasks)], reviews=[]))
    service.command(
        project,
        admin,
        dict(
            action="create",
            scenario_id=scenario,
            action_ids=tasks,
            initiative_id="i1",
            owner_id="p2",
            criteria="Проверены сроки и качество",
        ),
    )
    return store, service, admin, project, before, tasks


def test_process_adoption_requires_acceptance_then_publishes_and_archives(execution):
    store, service, admin, project, before, tasks = prepare_adoption(execution)
    item = service.describe(project, admin)["items"][0]
    key = item["id"]
    with pytest.raises(ValidationError):
        service.command(project, admin, dict(action="publish", id=key, version=1))
    service.command(project, admin, dict(action="start", id=key, version=1))
    with pytest.raises(ValidationError):
        service.command(
            project, admin, dict(action="verify", id=key, version=2, evidence="Проверено")
        )
    current = store.get(project)
    for task in current["state"]["actions"]:
        if task["id"] in tasks:
            task.update(status="done", completion_evidence="Проверка выполнена")
    store.save(project, current["revision"], current["state"], admin)
    service.command(
        project, admin, dict(action="verify", id=key, version=2, evidence="Критерии выполнены")
    )
    assert [
        s for s in store.get(project)["state"]["process_steps"] if not s.get("scenario_id")
    ] == [s for s in before["state"]["process_steps"] if not s.get("scenario_id")]
    service.command(project, admin, dict(action="publish", id=key, version=3))
    published = service.describe(project, admin)["items"][0]
    assert published["status"] == "published"
    assert published["payload"]["previous_model"]["process_steps"]
    assert "Новый порядок обработки" in [
        s["name"] for s in store.get(project)["state"]["process_steps"] if not s.get("scenario_id")
    ]
    assert Store(store.path).get(project)["state"] == store.get(project)["state"]
    with pytest.raises(ValidationError):
        service.command(project, admin, dict(action="publish", id=key, version=4))


def test_adoption_detects_changed_model_and_denies_viewer(execution):
    store, service, admin, project, _, _ = prepare_adoption(execution)
    item = service.describe(project, admin)["items"][0]
    viewer = member(store, project, admin)
    with pytest.raises(PermissionError):
        service.command(project, viewer, dict(action="start", id=item["id"], version=1))
    current = store.get(project)
    current["state"]["process_steps"][0]["name"] = "Основа изменена"
    store.save(project, current["revision"], current["state"], admin)
    with pytest.raises(ConflictError):
        service.command(project, admin, dict(action="start", id=item["id"], version=1))


def resource_plan(admin):
    return dict(
        budget=25000,
        capacities=[dict(id="p2", weekly_hours=40, user_id=admin["id"])],
        allocations=[
            dict(
                id="load1",
                initiative_id="i1",
                person_id="p2",
                start="2026-12-01",
                end="2026-12-15",
                weekly_hours=20,
            )
        ],
    )


def test_portfolio_detects_budget_capacity_and_dependency_dates(execution):
    store, delivery, admin, project = execution
    save(
        delivery,
        project,
        admin,
        dict(initiatives=[initiative(), initiative("i2", depends_on=["i1"])], reviews=[]),
    )
    service = GovernanceService(store)
    payload = resource_plan(admin)
    payload["allocations"].append(
        dict(payload["allocations"][0], id="load2", initiative_id="i2", weekly_hours=30)
    )
    service.command(project, admin, dict(action="save", version=0, payload=payload))
    current = service.describe(project, admin)
    assert any("Бюджет превышен" in c for c in current["conflicts"])
    assert any("Перегрузка" in c for c in current["conflicts"])
    assert any("конфликтует" in c for c in current["conflicts"])
    assert current["blocked"]["i2"]["blocked"]
    with pytest.raises(ValidationError):
        service.command(
            project, admin, dict(action="approve", version=1, context=current["context"])
        )


def test_approved_portfolio_stales_when_initiatives_change(execution):
    store, delivery, admin, project = execution
    save(delivery, project, admin, dict(initiatives=[initiative()], reviews=[]))
    service = GovernanceService(store)
    service.command(project, admin, dict(action="save", version=0, payload=resource_plan(admin)))
    current = service.describe(project, admin)
    assert not current["conflicts"]
    service.command(project, admin, dict(action="approve", version=1, context=current["context"]))
    assert service.describe(project, admin)["approval_current"]
    save(delivery, project, admin, dict(initiatives=[initiative(budget=26000)], reviews=[]))
    assert not service.describe(project, admin)["approval_current"]
    with pytest.raises(ConflictError):
        service.command(
            project, admin, dict(action="approve", version=2, context=current["context"])
        )


def test_corrections_preserve_original_and_reminders_stay_until_effect(execution):
    store, delivery, admin, project = execution
    payload = dict(
        initiatives=[initiative()], reviews=[review(decisions=[decision(due="2020-01-01")])]
    )
    save(delivery, project, admin, payload)
    close(delivery, project, admin)
    original = delivery.snapshot(project, admin, "r1")
    service = GovernanceService(store)
    service.command(project, admin, dict(action="save", version=0, payload=resource_plan(admin)))
    current = service.describe(project, admin)
    assert current["overdue"] and current["reminders"]
    reference = current["reminders"][0]["reminder_id"]
    service.command(project, admin, dict(action="read", reference=reference))
    service.command(
        project,
        admin,
        dict(
            action="correct",
            review_id="r1",
            version=0,
            reason="Уточнена формулировка",
            summary="Новый итог",
            explanations={"m1": "Уточнённая причина"},
        ),
    )
    assert service.describe(project, admin)["reminders"][0]["read"]
    assert service.describe(project, admin)["overdue"]
    assert delivery.snapshot(project, admin, "r1") == original
    assert (
        service.describe(project, admin)["corrections"][0]["snapshot"]["review"]["summary"]
        == "Новый итог"
    )
    with pytest.raises(ConflictError):
        service.command(
            project,
            admin,
            dict(
                action="correct",
                review_id="r1",
                version=0,
                reason="Устаревшая версия",
                summary="Нет",
                explanations={},
            ),
        )


def test_719_links_verify_identity_deduplicate_and_recheck_access(basic, monkeypatch):
    store, admin, project = basic
    service = Shared719Service(store)
    company = service.describe(project, admin)["company_id"]
    case = str(uuid4())
    monkeypatch.setattr(
        "electromotiv_pipeline.ssp.shared719.case_info",
        lambda *a: (dict(id=case, title="Дело организации"), company),
    )
    command = dict(action="link", case_id=case, object_kind="processes", object_id="pr1")
    service.command(project, admin, command)
    service.command(project, admin, command)
    assert len(service.describe(project, admin)["items"]) == 1
    viewer = member(store, project, admin)
    with pytest.raises(PermissionError):
        service.command(project, viewer, command)
    with pytest.raises(ValidationError):
        service.command(project, admin, dict(command, object_id="foreign"))
    monkeypatch.setattr(
        "electromotiv_pipeline.ssp.shared719.case_info", lambda *a: ({}, str(uuid4()))
    )
    with pytest.raises(ConflictError):
        service.command(project, admin, command)
    assert len(Shared719Service(Store(store.path)).describe(project, admin)["items"]) == 1


@pytest.mark.parametrize(
    "resource",
    [
        AcceptanceService,
        OrganizationService,
        ImplementationService,
        GovernanceService,
        Shared719Service,
    ],
)
def test_lifecycle_resources_are_project_scoped(basic, resource):
    store, admin, project = basic
    viewer = member(store, project, admin)
    private = store.create("Чужая компания", admin["name"], admin)
    with pytest.raises(KeyError):
        resource(store).describe(private, viewer)


def test_lifecycle_migration_makes_backup_before_schema_change(basic):
    store, _, _ = basic
    with store.connect() as db:
        db.execute("DROP TABLE organization_profiles")
    backup = store.path.with_name(store.path.stem + ".before-lifecycle.sqlite3")
    Store(store.path)
    assert backup.exists()


def test_shared_profile_edits_conflict_across_projects_and_project_restore_preserves_it(basic):
    store, admin, project = basic
    second = store.create("", admin["name"], admin, organization_project=project)
    stale = store.get(second)
    current = store.get(project)
    current["state"]["company"]["name"] = "Общее новое название"
    store.save(project, current["revision"], current["state"], admin)
    stale["state"]["company"]["name"] = "Параллельная правка"
    with pytest.raises(ConflictError):
        store.save(second, stale["revision"], stale["state"], admin)
    restored = store.restore(project, 1, store.get(project)["revision"], admin)
    assert restored["state"]["company"]["name"] == "Общее новое название"
    assert store.get(second)["state"]["company"]["name"] == "Общее новое название"


def test_http_assigned_customer_can_accept_but_cannot_write_model_or_resources(basic):
    import json
    import threading
    import urllib.error
    import urllib.request
    from http.cookiejar import CookieJar
    from http.server import ThreadingHTTPServer
    from pathlib import Path

    from electromotiv_pipeline.ssp.server import handler

    store, admin, project = basic
    client_user = member(store, project, admin)
    acceptance = AcceptanceService(store)
    acceptance.command(project, admin, dict(action="create", **result_data(client_user)))
    key = acceptance.describe(project, admin)["items"][0]["id"]
    acceptance.command(project, admin, dict(action="submit", id=key, version=1))
    server = ThreadingHTTPServer(("127.0.0.1", 0), handler(store, Path("frontend/dist")))
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    client = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(CookieJar()))

    def request(path, data=None, method=None):
        req = urllib.request.Request(
            f"http://127.0.0.1:{server.server_port}/api/ssp/" + path,
            data=json.dumps(data).encode() if data is not None else None,
            headers={"Content-Type": "application/json"},
            method=method,
        )
        with client.open(req, timeout=5) as response:
            return json.load(response)

    try:
        request("login", dict(email=client_user["email"], password="TestPassword123!"))
        base = f"projects/{project}"
        accepted = request(
            base + "/acceptance", dict(action="accept", id=key, version=2, note="Принято"), "PUT"
        )
        assert accepted["items"][0]["status"] == "accepted"
        for resource in ("organization", "implementation", "shared719", "governance"):
            assert request(base + "/" + resource)
            with pytest.raises(urllib.error.HTTPError) as exc:
                request(base + "/" + resource, dict(action="save", version=0, payload={}), "PUT")
            assert exc.value.code in (400, 403)
        AccessService(store).change_member(
            project, admin, dict(email=client_user["email"], expected_role="viewer", role=None)
        )
        with pytest.raises(urllib.error.HTTPError) as exc:
            request(base + "/acceptance")
        assert exc.value.code == 404
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


def test_target_variant_imports_saved_flowchart_and_keeps_original_diagram(basic):
    store, admin, project = basic
    current = store.get(project)
    graph = dict(
        nodes=[
            dict(id="n1", position=dict(x=0, y=0), data=dict(label="Вход", kind="start")),
            dict(id="n2", position=dict(x=200, y=0), data=dict(label="Проверка", kind="decision")),
        ],
        edges=[dict(id="f1", source="n1", target="n2", label="Проверить")],
    )
    diagram = dict(
        id="source-diagram",
        name="Исходный поток",
        notation="flowchart",
        process_id="pr1",
        content=json.dumps(graph),
    )
    current["state"]["process_diagrams"].append(diagram)
    saved = store.save(project, current["revision"], current["state"], admin)
    service = ImplementationService(store)
    service.command(
        project,
        admin,
        dict(
            action="scenario",
            process_id="pr1",
            diagram_id=diagram["id"],
            name="Новый поток",
            revision=saved["revision"],
        ),
    )
    model = store.get(project)["state"]
    assert next(d for d in model["process_diagrams"] if d["id"] == diagram["id"]) == diagram
    assert len(model["process_steps"]) == 4
    assert {s["name"] for s in model["process_steps"]} == {"Вход", "Проверка"}
    assert len(model["process_flows"]) == 2
