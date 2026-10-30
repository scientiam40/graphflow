from __future__ import annotations

import base64
import json
import sqlite3
import threading
import urllib.error
import urllib.request
from http.cookiejar import CookieJar
from http.server import ThreadingHTTPServer

import pytest

from electromotiv_pipeline.ssp.access import AccessService
from electromotiv_pipeline.ssp.domain import ValidationError
from electromotiv_pipeline.ssp.objects import ObjectService
from electromotiv_pipeline.ssp.server import handler
from electromotiv_pipeline.ssp.store import ConflictError, Store


@pytest.fixture
def setup_access(tmp_path):
    store = Store(tmp_path / "access.sqlite3")
    admin = store.user(store.login("demo@graphflow.local", "Graphflow2026!"))
    p = store.list()[0]["id"]
    for email, role in (("one@client.test", "viewer"), ("two@client.test", "admin")):
        store.add_user(dict(email=email, name=email, role=role, password="ClientPass2026!"))
    one = store.user(store.login("one@client.test", "ClientPass2026!"))
    two = store.user(store.login("two@client.test", "ClientPass2026!"))
    return store, AccessService(store), admin, p, one, two


def assign(service, p, admin, user, role, expected=None):
    service.change_member(p, admin, dict(email=user["email"], role=role, expected_role=expected))


def test_project_roles_are_explicit_and_revocable(setup_access):
    store, service, admin, p, one, two = setup_access
    assert service.list_projects(one) == service.list_projects(two) == []
    with pytest.raises(KeyError):
        service.scope(p, two)  # Global admin is not a project member.
    assign(service, p, admin, one, "analyst")
    assert service.scope(p, one)["role"] == "analyst"  # Global viewer can be consultant here.
    stale_actor = service.scope(p, one)
    state = store.get(p)
    store.save(p, state["revision"], state["state"], stale_actor)
    assign(service, p, admin, one, None, "analyst")
    latest = store.get(p)
    with pytest.raises(KeyError):
        store.save(p, latest["revision"], latest["state"], stale_actor)
    position = latest["state"]["positions"][0]
    with pytest.raises(KeyError):
        ObjectService(store).save(
            p, "positions", position["id"], dict(version=1, item=position), stale_actor
        )
    assert service.list_projects(one) == []
    audit = service.history(p, admin)
    assert audit[0]["action"] == "membership_changed"
    assert json.loads(audit[0]["before_value"]) == "analyst"
    assert json.loads(audit[0]["after_value"]) is None


def test_membership_conflicts_last_manager_and_scopes(setup_access):
    store, service, admin, p, one, two = setup_access
    with pytest.raises(ValidationError, match="хотя бы один"):
        assign(service, p, admin, admin, None, "admin")
    assign(service, p, admin, one, "viewer")
    with pytest.raises(ConflictError):
        assign(service, p, admin, one, "expert")
    with pytest.raises(PermissionError):
        service.members(p, one)
    with pytest.raises(PermissionError):
        assign(service, p, one, two, "admin")
    p2 = store.create("Другой клиент", two["name"], two, "Пилот")
    assert [r["id"] for r in service.list_projects(two)] == [p2]
    with pytest.raises(KeyError):
        service.scope(p2, admin)
    assign(service, p, admin, two, "admin")
    assign(service, p, two, admin, None, "admin")
    with pytest.raises(KeyError):
        service.scope(p, admin)
    assert len(service.members(p, two)) == 2


def test_project_card_version_and_existing_model_preserved(setup_access):
    store, service, admin, p, one, _ = setup_access
    before = store.get(p)
    info = service.describe(p, admin)
    service.update(
        p, admin, dict(name="Стратегия завода", stage="cascade", version=info["version"])
    )
    assert store.get(p) == before  # Access/card changes don't invalidate model revisions.
    assert service.describe(p, admin)["version"] == info["version"] + 1
    with pytest.raises(ConflictError):
        service.update(p, admin, dict(name="Другое", stage="strategy", version=info["version"]))
    with pytest.raises(ValidationError):
        service.update(p, admin, dict(name="", stage="unknown", version=2))
    reopened = AccessService(Store(store.path))
    assert reopened.describe(p, admin)["name"] == "Стратегия завода"
    assert reopened.list_projects(one) == []


def test_legacy_migration_backup_no_global_grants_and_no_resurrection(setup_access):
    store, _, admin, p, one, two = setup_access
    original = store.get(p)
    with store.connect() as db:
        db.executescript(
            "DROP TABLE access_events; DROP TABLE project_memberships; "
            "DROP TABLE project_workspaces; DROP TABLE client_accounts;"
        )
    migrated = Store(store.path)
    backup = store.path.with_name("access.before-project-access.sqlite3")
    assert backup.exists()
    with sqlite3.connect(backup) as db:
        assert db.execute("SELECT count(*) FROM projects").fetchone()[0] == 1
    access = AccessService(migrated)
    assert migrated.get(p) == original
    assert access.list_projects(one) == access.list_projects(two) == []
    assign(access, p, admin, one, "admin")
    assign(access, p, one, admin, None, "admin")
    assert AccessService(Store(store.path)).list_projects(admin) == []
    assert len(access.history(p, one)) == 3


def test_http_isolation_every_data_route_and_session_revocation(setup_access, tmp_path):
    store, service, admin, p, one, two = setup_access
    p2 = store.create("Второй клиент", two["name"], two)
    uploaded = store.upload(p2, "secret.txt", b"secret", "secret", "ok", two)
    file_id = uploaded["state"]["documents"][0]["id"]
    server = ThreadingHTTPServer(("127.0.0.1", 0), handler(store, tmp_path))
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    root = f"http://127.0.0.1:{server.server_port}/api/ssp/"
    client = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(CookieJar()))

    def request(path, data=None, method=None):
        req = urllib.request.Request(
            root + path,
            data=json.dumps(data).encode() if data is not None else None,
            headers={"Content-Type": "application/json"},
            method=method,
        )
        with client.open(req) as response:
            return json.load(response)

    def denied(path, data=None, method=None, code=404):
        with pytest.raises(urllib.error.HTTPError) as exc:
            request(path, data, method)
        assert exc.value.code == code

    try:
        request("login", dict(email=one["email"], password="ClientPass2026!"))
        assert request("projects") == []
        denied("projects/" + p)
        assign(service, p, admin, one, "analyst")
        assert [r["id"] for r in request("projects")] == [p]
        assert request("projects/" + p)["access"]["role"] == "analyst"
        # No read or write endpoint may bypass project scope, including guessed IDs.
        for suffix in (
            "",
            "/history",
            "/export.json",
            "/export.xlsx",
            "/files/" + file_id,
            "/objects/positions/position-p1/history",
            "/objects/positions/position-p1/related",
            "/access",
            "/members",
            "/access-history",
        ):
            denied("projects/" + p2 + suffix)
        for suffix, method in (
            ("", "PUT"),
            ("/upload", "POST"),
            ("/import", "POST"),
            ("/approve", "POST"),
            ("/restore", "POST"),
            ("/repository-profile", "POST"),
            ("/members", "PUT"),
            ("/processes/new/example", "POST"),
            ("/objects/positions/position-p1", "PUT"),
            ("/objects/positions/position-p1/approve", "POST"),
        ):
            denied("projects/" + p2 + suffix, {}, method)
        denied("users", code=403)
        denied("projects/" + p + "/members", code=403)
        denied(
            "projects/" + p + "/members",
            dict(email=one["email"], role="admin", expected_role="analyst"),
            "PUT",
            code=403,
        )
        denied("projects", {"name": "Чужое"}, code=403)
        state = request("projects/" + p)
        changed = request(
            "projects/" + p, dict(state=state["state"], revision=state["revision"]), "PUT"
        )
        assert changed["access"]["role"] == "analyst"
        assign(service, p, admin, one, "viewer", "analyst")
        denied(
            "projects/" + p + "/upload",
            dict(name="x.txt", content=base64.b64encode(b"x").decode()),
            code=403,
        )
        assign(service, p, admin, one, None, "viewer")
        assert request("projects") == []
        denied("projects/" + p)
        denied("projects/" + p + "/export.json")
        assert request("me")["id"] == one["id"]  # Existing session retained but data closed.
    finally:
        server.shutdown()
        server.server_close()
        thread.join()


def test_downgrade_is_checked_inside_approval_and_restore_transactions(setup_access):
    store, service, admin, p, one, _ = setup_access
    assign(service, p, admin, one, "admin")
    stale = service.scope(p, one)
    assign(service, p, admin, one, "analyst", "admin")
    project = store.get(p)
    with pytest.raises(PermissionError):
        store.restore(p, 1, project["revision"], stale)
    position = project["state"]["positions"][0]
    with pytest.raises(PermissionError):
        ObjectService(store).approve(
            p, "positions", position["id"], dict(version=1, decision="approved"), stale
        )
    assert store.get(p)["revision"] == project["revision"]
