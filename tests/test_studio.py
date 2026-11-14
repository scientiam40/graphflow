from __future__ import annotations

import json

import pytest

from electromotiv_pipeline.ssp.domain import ValidationError, demo, validate
from electromotiv_pipeline.ssp.objects import ObjectService
from electromotiv_pipeline.ssp.store import Store

XML = """<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL" id="D">
<bpmn:process id="P"><bpmn:startEvent id="S"/><bpmn:task id="T" name="Заказ"/>
<bpmn:sequenceFlow id="F" sourceRef="S" targetRef="T"/></bpmn:process></bpmn:definitions>"""


def diagram(notation="bpmn", content=XML):
    return dict(
        id="diagram-1", name="Процесс заказа", notation=notation, process_id="pr1", content=content
    )


def test_studio_diagrams_round_trip_and_legacy_process_preserved(tmp_path):
    store = Store(tmp_path / "studio.sqlite3")
    user = store.user(store.login("demo@graphflow.local", "Graphflow2026!"))
    project = store.get(store.list()[0]["id"])
    before = project["state"]["processes"]
    saved = ObjectService(store).save(
        project["id"], "process_diagrams", "diagram-1", dict(version=0, item=diagram()), user
    )
    reopened = Store(store.path).get(project["id"])
    assert reopened["state"]["process_diagrams"][0]["content"] == XML
    assert reopened["state"]["processes"] == before
    assert saved["state"]["object_meta"]["diagram-1"]["version"] == 1
    with pytest.raises(PermissionError):
        ObjectService(store).save(
            project["id"],
            "process_diagrams",
            "diagram-1",
            dict(version=1, item=diagram()),
            dict(user, role="viewer"),
        )


@pytest.mark.parametrize(
    "content",
    [
        "<invalid/>",
        "broken XML",
        XML.replace('targetRef="T"', 'targetRef="missing"'),
        XML.replace('id="T"', 'id="S"'),
        "<!DOCTYPE D>" + XML,
    ],
)
def test_bpmn_rejects_invalid_and_unsafe_documents(content):
    state = demo()
    state["process_diagrams"].append(diagram(content=content))
    with pytest.raises(ValidationError):
        validate(state)


def test_notation_validation_and_process_reference():
    state = demo()
    graph = dict(
        nodes=[
            dict(
                id="N",
                type="studio",
                position=dict(x=10, y=20),
                data=dict(label="Заказ", kind="function"),
            )
        ],
        edges=[],
    )
    state["process_diagrams"].append(diagram("idef0", json.dumps(graph)))
    validate(state)
    graph["nodes"][0]["data"]["kind"] = "start"
    state["process_diagrams"][0]["content"] = json.dumps(graph)
    with pytest.raises(ValidationError, match="нотации"):
        validate(state)
    state["process_diagrams"] = [dict(diagram(), process_id="other-client-process")]
    with pytest.raises(ValidationError):
        validate(state)


def test_swot_pest_categories_scores_and_evidence_survive_restart(tmp_path):
    store = Store(tmp_path / "analysis.sqlite3")
    user = store.user(store.login("demo@graphflow.local", "Graphflow2026!"))
    project = store.get(store.list()[0]["id"])
    row = dict(
        id="factor",
        name="Зависимость от поставщика",
        analysis="swot",
        category="weaknesses",
        impact=4,
        likelihood=3,
        source="Интервью с руководителем",
        goal_id="g3",
    )
    ObjectService(store).save(
        project["id"], "analysis_factors", row["id"], dict(version=0, item=row), user
    )
    state = Store(store.path).get(project["id"])["state"]
    assert state["analysis_factors"] == [row]
    state["analysis_factors"][0]["analysis"] = "pest"
    with pytest.raises(ValidationError, match="Категория"):
        validate(state)
    state["analysis_factors"][0].update(category="economic", impact=6)
    with pytest.raises(ValidationError, match="от 1 до 5"):
        validate(state)


def test_black_box_collaboration_is_valid_bpmn():
    state = demo()
    xml = (
        '<bpmn:definitions xmlns:bpmn="http://www.omg.org/spec/BPMN/20100524/MODEL">'
        '<bpmn:collaboration id="C"><bpmn:participant id="P" name="Поставщик"/>'
        '</bpmn:collaboration></bpmn:definitions>'
    )
    state["process_diagrams"].append(diagram(content=xml))
    validate(state)
