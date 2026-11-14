from __future__ import annotations

import json

import pytest

from electromotiv_pipeline.ssp.access import AccessService
from electromotiv_pipeline.ssp.domain import ValidationError
from electromotiv_pipeline.ssp.objects import ObjectService
from electromotiv_pipeline.ssp.store import ConflictError, Store


def test_ksu_process_persists_and_uses_project_permissions(tmp_path):
    store = Store(tmp_path / "ksu.sqlite3")
    user = store.user(store.login("demo@graphflow.local", "Graphflow2026!"))
    project = store.list()[0]["id"]
    actor = AccessService(store).scope(project, user, write=True)
    row = dict(
        id="ksu-example",
        name="Учебный процесс",
        content=json.dumps(
            dict(
                title="Пример",
                model=dict(els=[dict(id="start", t="start", x=0, y=0, w=36, h=36)], flows=[]),
            )
        ),
    )
    service = ObjectService(store)
    service.save(project, "ksu_processes", row["id"], dict(version=0, item=row), actor)
    assert Store(store.path).get(project)["state"]["ksu_processes"] == [row]
    with pytest.raises(ConflictError):
        service.save(project, "ksu_processes", row["id"], dict(version=0, item=row), actor)
    with pytest.raises(PermissionError):
        service.save(
            project,
            "ksu_processes",
            row["id"],
            dict(version=1, item=row),
            dict(user, role="viewer"),
        )
    broken = dict(
        row,
        content=json.dumps(
            dict(model=dict(els=[], flows=[dict(id="f", **{"from": "missing", "to": "missing"})]))
        ),
    )
    with pytest.raises(ValidationError):
        service.save(project, "ksu_processes", row["id"], dict(version=1, item=broken), actor)
    assert Store(store.path).get(project)["state"]["ksu_processes"] == [row]
