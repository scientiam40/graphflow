"""Isolated loopback-only UI fixture. Never opens the user's demo database."""

from __future__ import annotations

import os
import secrets
import sys
from http.server import ThreadingHTTPServer
from pathlib import Path
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from electromotiv_pipeline.ssp.consulting import FIELDS, ConsultingService  # noqa: E402
from electromotiv_pipeline.ssp.diagnosis import DiagnosisService  # noqa: E402
from electromotiv_pipeline.ssp.server import handler  # noqa: E402
from electromotiv_pipeline.ssp.store import Store  # noqa: E402


def main():
    runtime = ROOT / ".runtime" / "ui-tests" / uuid4().hex
    runtime.mkdir(parents=True)
    password = secrets.token_urlsafe(48)
    store = Store(runtime / "ssp.sqlite3", password)
    user = store.user(store.login("demo@graphflow.local", password))
    project = store.list()[0]["id"]
    consulting = ConsultingService(store)
    consulting.command(
        project,
        user,
        dict(action="save", version=1, fields=dict.fromkeys(FIELDS, "Учебный UI-сценарий")),
    )
    consulting.command(project, user, dict(action="approve", version=2))
    diagnosis = DiagnosisService(store)
    payload = dict(
        sources=[],
        summary="Учебная исходная картина",
        findings=[
            dict(
                id="ui-finding",
                name="Ограничения планирования",
                kind="problem",
                description="Сроки требуют проверки",
                status="assumption",
                source_ids=[],
                reason="Проверить статистику",
                owner_id="p1",
                check_due="2027-01-01",
                object_ref="processes:pr1",
            )
        ],
    )
    diagnosis.command(project, user, dict(action="save", version=0, payload=payload))
    current = diagnosis.describe(project, user)
    diagnosis.command(project, user, dict(action="approve", version=1, context=current["context"]))
    os.environ["SSP_LOCAL_ADMIN_LOGIN"] = "1"
    # Do not inherit a bridge to a real 719 instance from the caller.
    os.environ.pop("SSP_719_BRIDGE_SECRET", None)
    os.environ.pop("SSP_SECURE_COOKIES", None)
    server = ThreadingHTTPServer(("127.0.0.1", 8112), handler(store, ROOT / "frontend" / "dist"))
    print("Isolated UI server ready: http://127.0.0.1:8112", flush=True)
    try:
        server.serve_forever()
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
