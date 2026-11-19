from __future__ import annotations

import json
import sqlite3
import threading
import urllib.error
import urllib.request
from http.cookiejar import CookieJar
from http.server import ThreadingHTTPServer
from uuid import NAMESPACE_URL, uuid5

import pytest

from electromotiv_pipeline.ssp.access import AccessService
from electromotiv_pipeline.ssp.consulting import FIELDS, ConsultingService
from electromotiv_pipeline.ssp.domain import ValidationError
from electromotiv_pipeline.ssp.server import handler
from electromotiv_pipeline.ssp.store import ConflictError, Store


@pytest.fixture
def consulting(tmp_path):
    store = Store(tmp_path / "consulting.sqlite3")
    admin = store.user(store.login("demo@graphflow.local", "Graphflow2026!"))
    project = store.list()[0]["id"]
    return store, ConsultingService(store), admin, project


def values():
    return dict(
        problem="Задержки поставок",
        outcome="90% заказов в срок",
        scope="Планирование производства",
        exclusions="Без замены ERP",
        sponsor="Директор; приёмка на стратегическом комитете",
    )


def test_identity_migrates_without_changing_719_or_model(consulting):
    store, service, admin, project = consulting
    original = store.get(project)
    expected = str(uuid5(NAMESPACE_URL, "graphflow:ssp:" + project))
    assert service.describe(project, admin)["company_id"] == expected
    with store.connect() as db:
        db.executescript(
            "DROP TABLE organization_references; DROP TABLE organization_records; "
            "DROP TABLE organization_profiles; DROP TABLE organization_events; "
            "DROP TABLE company_projects; DROP TABLE companies; "
            "DROP TABLE consulting_events; DROP TABLE consulting_charters;"
        )
    reopened = Store(store.path)
    assert reopened.get(project) == original
    assert AccessService(reopened).describe(project, admin)["company_id"] == expected
    backup = store.path.with_name("consulting.before-consulting.sqlite3")
    with sqlite3.connect(backup) as db:
        assert db.execute("SELECT count(*) FROM projects").fetchone()[0] == 1
    same_name = reopened.create(original["state"]["company"]["name"], admin["name"], admin)
    assert ConsultingService(reopened).describe(same_name, admin)["company_id"] != expected
    with Store(store.path).connect() as db:
        assert db.execute("SELECT count(*) FROM companies").fetchone()[0] == 2


def test_approval_conflicts_and_history_preserve_previous_agreement(consulting):
    store, service, admin, project = consulting
    original = store.get(project)
    with pytest.raises(ValidationError, match="все пять"):
        service.command(project, admin, dict(action="approve", version=1))
    service.command(project, admin, dict(action="save", version=1, fields=values()))
    with pytest.raises(ConflictError):
        service.command(project, admin, dict(action="approve", version=1))
    service.command(project, admin, dict(action="approve", version=2))
    approved = service.describe(project, admin)
    assert approved["approved_by"] == admin["name"]
    assert approved["approved_at"]
    with pytest.raises(ValidationError, match="уже согласована"):
        service.command(project, admin, dict(action="approve", version=3))
    # A no-op save must not revoke approval.
    service.command(project, admin, dict(action="save", version=3, fields=values()))
    assert service.describe(project, admin)["approved_at"] == approved["approved_at"]
    changed = dict(values(), outcome="95% заказов в срок")
    service.command(project, admin, dict(action="save", version=3, fields=changed))
    reopened = ConsultingService(Store(store.path)).describe(project, admin)
    assert reopened["version"] == 4
    assert reopened["approved_at"] == reopened["approved_by"] == ""
    assert json.loads(reopened["history"][1]["snapshot"])["fields"] == values()
    assert store.get(project) == original  # Charter has its own revision lifecycle.


@pytest.mark.parametrize("role", ["viewer", "analyst", "expert"])
def test_project_roles_and_revocation(consulting, role):
    store, service, admin, project = consulting
    store.add_user(
        dict(email="member@test.local", name="Участник", role="admin", password="ClientPass2026!")
    )
    member = store.user(store.login("member@test.local", "ClientPass2026!"))
    with pytest.raises(KeyError):
        service.describe(project, member)
    access = AccessService(store)
    access.change_member(project, admin, dict(email=member["email"], role=role, expected_role=None))
    assert service.describe(project, member)["role"] == role
    if role == "viewer":
        with pytest.raises(PermissionError):
            service.command(project, member, dict(action="save", version=1, fields=values()))
    else:
        service.command(project, member, dict(action="save", version=1, fields=values()))
    with pytest.raises(PermissionError):
        service.command(project, member, dict(action="approve", version=2))
    access.change_member(project, admin, dict(email=member["email"], role=None, expected_role=role))
    with pytest.raises(KeyError):
        service.command(project, member, dict(action="save", version=2, fields=values()))


@pytest.mark.parametrize(
    "fields", [[], {}, dict.fromkeys(FIELDS, 1), dict(values(), scope="x" * 5001)]
)
def test_invalid_charters_do_not_write_partial_changes(consulting, fields):
    _, service, admin, project = consulting
    with pytest.raises(ValidationError):
        service.command(project, admin, dict(action="save", version=1, fields=fields))
    assert service.describe(project, admin)["version"] == 1
    assert service.describe(project, admin)["history"] == []


def test_http_charter_roundtrip_and_cross_project_isolation(consulting, tmp_path):
    store, _, admin, project = consulting
    store.add_user(
        dict(
            email="other@test.local", name="Другой клиент", role="admin", password="ClientPass2026!"
        )
    )
    other = store.user(store.login("other@test.local", "ClientPass2026!"))
    private = store.create("Другая компания", other["name"], other)
    server = ThreadingHTTPServer(("127.0.0.1", 0), handler(store, tmp_path))
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    client = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(CookieJar()))
    root = f"http://127.0.0.1:{server.server_port}/api/ssp/"

    def request(path, data=None, method=None):
        req = urllib.request.Request(
            root + path,
            method=method,
            data=json.dumps(data).encode() if data else None,
            headers={"Content-Type": "application/json"},
        )
        with client.open(req) as response:
            return json.load(response)

    try:
        request("login", dict(email=admin["email"], password="Graphflow2026!"))
        path = f"projects/{project}/consulting"
        assert request(path)["version"] == 1
        assert request(path, dict(action="save", version=1, fields=values()), "PUT")["version"] == 2
        assert request(path, dict(action="approve", version=2), "PUT")["approved_at"]
        diagnosis = f"projects/{project}/diagnosis"
        assert request(diagnosis)["version"] == 0
        result = request(
            diagnosis,
            dict(
                action="save",
                version=0,
                payload=dict(sources=[], findings=[], summary="Начата диагностика"),
            ),
            "PUT",
        )
        assert result["version"] == 1
        assert not result["approval_current"]
        history = request(diagnosis + "/history/1")
        assert history["snapshot"]["payload"]["summary"] == "Начата диагностика"
        strategy = f"projects/{project}/strategic-choice"
        assert request(strategy)["version"] == 0
        draft = dict(
            criteria=[],
            options=[],
            selected_id="",
            reason="Начат анализ",
            finding_ids=[],
            goal_ids=[],
        )
        assert (
            request(strategy, dict(action="save", version=0, payload=draft), "PUT")["version"] == 1
        )
        assert request(strategy + "/history/1")["payload"] == draft
        execution = f"projects/{project}/execution"
        assert request(execution)["version"] == 0
        plan = dict(
            initiatives=[
                dict(
                    id="draft-initiative",
                    name="Начат план",
                    goal_ids=[],
                    action_ids=[],
                    owner_id="",
                    due="",
                    budget=0,
                    resources="",
                    result="",
                    depends_on=[],
                )
            ],
            reviews=[],
        )
        assert (
            request(execution, dict(action="save", version=0, payload=plan), "PUT")["version"] == 1
        )
        assert request(execution + "/history/1") == plan
        with pytest.raises(urllib.error.HTTPError) as exc:
            request(f"projects/{private}/execution/history/1")
        assert exc.value.code == 404
        with pytest.raises(urllib.error.HTTPError) as exc:
            request(f"projects/{private}/strategic-choice/history/1")
        assert exc.value.code == 404
        with pytest.raises(urllib.error.HTTPError) as exc:
            request(f"projects/{private}/diagnosis")
        assert exc.value.code == 404
        with pytest.raises(urllib.error.HTTPError) as exc:
            request(f"projects/{private}/diagnosis/history/1")
        assert exc.value.code == 404
        with pytest.raises(urllib.error.HTTPError) as exc:
            request(f"projects/{private}/consulting")
        assert exc.value.code == 404
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)
