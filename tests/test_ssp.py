from __future__ import annotations

import base64
import copy
import io
import json
import threading
import urllib.error
import urllib.request
import xml.etree.ElementTree as ET
from http.cookiejar import CookieJar
from http.server import ThreadingHTTPServer
from pathlib import Path
from zipfile import ZipFile

import pytest

from electromotiv_pipeline.ssp.domain import ValidationError, demo, enrich, validate
from electromotiv_pipeline.ssp.imports import table_file
from electromotiv_pipeline.ssp.server import extract, handler, spreadsheet
from electromotiv_pipeline.ssp.store import ConflictError, Store, import_table


@pytest.fixture
def workspace(tmp_path):
    store = Store(tmp_path / "workspace.sqlite3")
    token = store.login("demo@graphflow.local", "Graphflow2026!")
    user = store.user(token)
    project = store.get(store.list()[0]["id"])
    return store, user, project


def test_demo_and_progress():
    state = demo()
    validate(state)
    result = enrich(state)
    assert result["metric_results"]["m1"]["actual"] == 72
    assert result["metric_results"]["m1"]["progress"] == 30
    assert any(i["id"] == "owner-g4" for i in result["diagnostics"])
    state["metrics"][0].update(baseline=100, target=50, direction="down")
    assert enrich(state)["metric_results"]["m1"]["progress"] == 56


def test_atomic_conflict_and_durable_history(workspace):
    store, user, project = workspace
    state = project["state"]
    state["company"]["name"] = "Новая компания"
    saved = store.save(project["id"], 1, state, user)
    assert saved["revision"] == 2
    with pytest.raises(ConflictError):
        store.save(project["id"], 1, state, user)
    assert Store(store.path).get(project["id"])["state"]["company"]["name"] == "Новая компания"
    restored = store.restore(project["id"], 1, 2, user)
    assert restored["revision"] == 3
    assert restored["state"]["company"]["name"] != "Новая компания"
    assert len(store.history(project["id"])) == 3


def test_invalid_reference_cycle_duplicate_period_and_completion():
    state = demo()
    state["goals"][0]["owner_id"] = "missing"
    with pytest.raises(ValidationError, match="удалённую"):
        validate(state)
    state = demo()
    state["goals"][0]["parent_id"] = "g2"
    with pytest.raises(ValidationError, match="цикл"):
        validate(state)
    state = demo()
    state["observations"].append(dict(id="other", metric_id="m1", period="2026-10", value=80))
    with pytest.raises(ValidationError, match="одно измерение"):
        validate(state)
    state = demo()
    state["actions"][0]["status"] = "done"
    with pytest.raises(ValidationError, match="подтверждение"):
        validate(state)


def test_normative_decision_requires_verified_profile_and_evidence():
    state = demo()
    state["requirements"][0]["status"] = "passed"
    with pytest.raises(ValidationError, match="подтвердите"):
        validate(state)
    state["requirements"][0].update(
        verified=True, clause="1", edition="Тестовая редакция", rationale="Проверено"
    )
    with pytest.raises(ValidationError, match="доказательство"):
        validate(state)
    state["documents"].append(dict(id="doc", name="Доказательство"))
    state["requirements"][0]["evidence_ids"] = ["doc"]
    validate(state)


def test_roles_approval_and_immutable_originals(workspace):
    store, user, project = workspace
    analyst = dict(user, role="analyst")
    with pytest.raises(PermissionError):
        store.save(project["id"], 1, project["state"], analyst, approve=True)
    state = copy.deepcopy(project["state"])
    state["requirements"][0]["rationale"] = "Changed"
    with pytest.raises(PermissionError):
        store.save(project["id"], 1, state, analyst)
    approved = store.save(project["id"], 1, project["state"], user, approve=True)
    assert approved["state"]["company"]["approved_at"]
    updated = store.upload(
        project["id"],
        "структура.txt",
        "Подразделение: ОТК".encode(),
        "Подразделение: ОТК",
        "Текст извлечён",
        user,
    )
    assert not updated["state"]["company"]["approved_at"]
    assert updated["state"]["facts"][0]["name"] == "ОТК"
    document = updated["state"]["documents"][0]
    assert store.file(project["id"], document["id"])["content"] == "Подразделение: ОТК".encode()
    state = copy.deepcopy(updated["state"])
    state["documents"][0]["name"] = "изменён"
    with pytest.raises(ValidationError, match="загрузку"):
        store.save(project["id"], updated["revision"], state, user)
    with pytest.raises(PermissionError):
        store.save(project["id"], updated["revision"], updated["state"], dict(user, role="viewer"))


def test_import_is_idempotent_and_supports_unicode():
    state = demo()
    text = "external_id;name;description\nunit-42;Отдел качества;Контроль"
    import_table(state, text, "units")
    import_table(state, text.replace("Отдел качества", "Служба качества"), "units")
    matches = [r for r in state["units"] if r.get("external_id") == "unit-42"]
    assert len(matches) == 1
    assert matches[0]["name"] == "Служба качества"


def test_changed_normative_basis_invalidates_previous_assessment(workspace):
    store, user, project = workspace
    uploaded = store.upload(
        project["id"], "evidence.txt", b"evidence", "evidence", "Текст извлечён", user
    )
    state = uploaded["state"]
    requirement = state["requirements"][0]
    requirement.update(
        verified=True,
        clause="Тестовый пункт",
        edition="Редакция 1",
        status="passed",
        rationale="Тестовое решение",
        evidence_ids=[state["documents"][0]["id"]],
    )
    saved = store.save(project["id"], uploaded["revision"], state, user)
    saved["state"]["requirements"][0]["edition"] = "Редакция 2"
    updated = store.save(project["id"], saved["revision"], saved["state"], user)
    assert updated["state"]["requirements"][0]["status"] == "unknown"
    assert "повторная оценка" in updated["state"]["requirements"][0]["rationale"]


def test_export_is_valid_ooxml_and_formula_input_stays_text():
    state = enrich(demo())
    state["goals"][0]["name"] = '=HYPERLINK("bad")'
    with ZipFile(io.BytesIO(spreadsheet(state))) as archive:
        for name in archive.namelist():
            ET.fromstring(archive.read(name))
        xml = archive.read("xl/worksheets/sheet1.xml").decode()
        assert "=HYPERLINK" in xml
        assert "<f>" not in xml


def test_document_extraction():
    raw = io.BytesIO()
    with ZipFile(raw, "w") as archive:
        archive.writestr(
            "word/document.xml",
            '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
            "<w:body><w:p><w:r><w:t>Процесс: Сборка</w:t></w:r></w:p></w:body></w:document>",
        )
    assert extract("пример.docx", raw.getvalue())[0] == "Процесс: Сборка"
    assert extract("пример.txt", "Продукт: АМ-48".encode())[0] == "Продукт: АМ-48"
    with pytest.raises(ValidationError):
        extract("broken.docx", b"bad")


def test_xlsx_xml_import_and_repository_profile(workspace):
    state = demo()
    output = io.BytesIO()
    with ZipFile(output, "w") as archive:
        archive.writestr(
            "xl/workbook.xml",
            '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
            'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
            '<sheets><sheet name="Test" r:id="rId1"/></sheets></workbook>',
        )
        archive.writestr(
            "xl/_rels/workbook.xml.rels",
            '<Relationships><Relationship Id="rId1" '
            'Target="worksheets/sheet1.xml"/></Relationships>',
        )
        archive.writestr(
            "xl/worksheets/sheet1.xml",
            '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
            '<sheetData><row><c r="A1" t="inlineStr"><is><t>name</t></is></c></row>'
            '<row><c r="A2" t="inlineStr"><is><t>ОТК</t></is></c></row>'
            "</sheetData></worksheet>",
        )
    import_table(state, table_file("test.xlsx", output.getvalue()), "units")
    assert state["units"][-1]["name"] == "ОТК"
    xml = '<rows><row external_id="xml-1" name="Снабжение"/></rows>'.encode()
    import_table(state, table_file("test.xml", xml), "units")
    assert state["units"][-1]["external_id"] == "xml-1"
    store, user, project = workspace
    content = (
        Path(__file__).resolve().parents[1] / "data/pp719/pp719_liion_battery_graphflow.xlsx"
    ).read_bytes()
    loaded = store.import_profile(project["id"], project["revision"], content, user)
    requirements = loaded["state"]["requirements"]
    assert len(requirements) == 9
    assert all(not r["verified"] for r in requirements)
    assert len(loaded["state"]["documents"]) == 1
    second = store.import_profile(project["id"], loaded["revision"], content, user)
    assert len(second["state"]["requirements"]) == 9
    assert len(second["state"]["documents"]) == 1


def test_http_auth_csrf_and_persistence(workspace, tmp_path):
    store, _, project = workspace
    server = ThreadingHTTPServer(("127.0.0.1", 0), handler(store, tmp_path))
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    root = f"http://127.0.0.1:{server.server_port}/api/ssp/"
    client = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(CookieJar()))

    def request(path, data=None, method=None, origin=None):
        headers = {"Content-Type": "application/json"}
        if origin:
            headers["Origin"] = origin
        req = urllib.request.Request(
            root + path,
            json.dumps(data).encode() if data is not None else None,
            headers,
            method=method,
        )
        with client.open(req) as response:
            return json.load(response)

    try:
        with pytest.raises(urllib.error.HTTPError) as exc:
            request("projects")
        assert exc.value.code == 401
        request("login", dict(email="demo@graphflow.local", password="Graphflow2026!"))
        assert request("me")["role"] == "admin"
        with pytest.raises(urllib.error.HTTPError) as exc:
            request("projects", {"name": "evil"}, origin="https://other.example")
        assert exc.value.code == 403
        state = project["state"]
        state["company"]["name"] = "HTTP тест"
        saved = request("projects/" + project["id"], dict(revision=1, state=state), "PUT")
        assert saved["revision"] == 2
        assert request("projects/" + project["id"])["state"]["company"]["name"] == "HTTP тест"
        route = "projects/" + project["id"]
        uploaded = request(
            route + "/upload",
            {
                "name": "test.txt",
                "content": base64.b64encode("Подразделение: Служба качества".encode()).decode(),
            },
        )
        document = uploaded["state"]["documents"][0]
        state = uploaded["state"]
        state["facts"][0]["confirmed"] = True
        state["units"].append(
            dict(id="qa", name="Служба качества", source_fact_id=state["facts"][0]["id"])
        )
        req = state["requirements"][0]
        req.update(
            verified=True,
            source="https://example.test/norm",
            clause="Тестовый пункт",
            edition="Тестовая редакция",
            status="passed",
            evidence_ids=[document["id"]],
            rationale="Тестовое обоснование",
        )
        saved = request(route, dict(revision=uploaded["revision"], state=state), "PUT")
        assert saved["state"]["requirements"][0]["assessed_by"] == "Администратор"
        approved = request(route + "/approve", dict(revision=saved["revision"]))
        assert approved["state"]["company"]["approved_at"]
        with client.open(root + route + "/export.xlsx") as response:
            assert response.read(2) == b"PK"
        restored = request(route + "/restore", dict(revision=approved["revision"], version=1))
        assert restored["state"]["documents"][0]["id"] == document["id"]
        assert restored["state"]["facts"][0]["confirmed"]
        object_route = route + "/objects/positions/position-p1"
        position = dict(restored["state"]["positions"][0], description="Изменено через API")
        version = restored["state"]["object_meta"][position["id"]]["version"]
        changed = request(object_route, dict(version=version, item=position), "PUT")
        assert changed["state"]["object_meta"][position["id"]]["version"] == version + 1
        assert request(object_route + "/related")
        assert len(request(object_route + "/history")) == 2
        request(object_route + "/approve", dict(version=version + 1, decision="approved"))
        with pytest.raises(urllib.error.HTTPError) as exc:
            request(object_route, dict(version=version, item=position), "PUT")
        assert exc.value.code == 409
        latest = request(route)
        example = request(route + "/processes/new/example", dict(revision=latest["revision"]))
        assert len(example["state"]["process_steps"]) == 8
        process_id = example["state"]["processes"][-1]["id"]
        target = request(
            route + f"/processes/{process_id}/scenario", dict(revision=example["revision"])
        )
        assert len(target["state"]["process_steps"]) == 16
        request("logout", {})
        with pytest.raises(urllib.error.HTTPError) as exc:
            request("me")
        assert exc.value.code == 401
    finally:
        server.shutdown()
        server.server_close()
        thread.join()
