"""Isolated loopback-only UI fixture. Never opens the user's demo database."""

from __future__ import annotations

import os
import secrets
import signal
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from contextlib import contextmanager
from http.server import ThreadingHTTPServer
from pathlib import Path
from uuid import uuid4

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from electromotiv_pipeline.ssp.consulting import FIELDS, ConsultingService  # noqa: E402
from electromotiv_pipeline.ssp.diagnosis import DiagnosisService  # noqa: E402
from electromotiv_pipeline.ssp.server import handler  # noqa: E402
from electromotiv_pipeline.ssp.store import Store  # noqa: E402


@contextmanager
def isolated_module(runtime):
    """Optional real 719 UI fixture, with a new database and bridge for each run."""
    os.environ.pop("SSP_719_BRIDGE_SECRET", None)
    if os.environ.get("GRAPHFLOW_TEST_719") != "1":
        yield
        return
    with socket.socket() as listener:
        listener.bind(("127.0.0.1", 0))
        port = listener.getsockname()[1]
    upstream = f"http://127.0.0.1:{port}"
    os.environ.update(SSP_719_URL=upstream, SSP_719_BRIDGE_SECRET=secrets.token_urlsafe(48))
    env = dict(
        os.environ,
        PYTHONPATH=str(ROOT / "src"),
        GRAPHFLOW_DEV="1",
        GRAPHFLOW_UNIFIED="1",
        GRAPHFLOW_SQLITE="1",
        GRAPHFLOW_SQLITE_PATH=str(runtime / "719.sqlite3"),
        GRAPHFLOW_FILES=str(runtime / "files"),
        GRAPHFLOW_SECRET_KEY=secrets.token_urlsafe(48),
        GRAPHFLOW_HOSTS="127.0.0.1,localhost,backend",
        GRAPHFLOW_CSRF_ORIGINS="http://127.0.0.1:8112",
        GRAPHFLOW_TRUST_PROXY="0",
    )
    manage = [sys.executable, "modules/pp719/app/manage.py"]
    with (runtime / "module719.log").open("w", encoding="utf-8") as log:
        subprocess.run(
            [*manage, "migrate", "--noinput"], cwd=ROOT, env=env,
            stdout=log, stderr=log, check=True,
        )
        child = subprocess.Popen(
            [*manage, "runserver", f"127.0.0.1:{port}", "--noreload"],
            cwd=ROOT, env=env, stdout=log, stderr=log,
        )
        try:
            for _ in range(100):
                if child.poll() is not None:
                    raise RuntimeError("Isolated 719 stopped; inspect " + str(runtime))
                try:
                    with urllib.request.urlopen(upstream + "/api/ready", timeout=1) as result:
                        if result.status == 200:
                            break
                except (OSError, urllib.error.URLError):
                    time.sleep(0.1)
            else:
                raise RuntimeError("Isolated 719 startup timed out")
            yield
        finally:
            child.terminate()
            try:
                child.wait(timeout=10)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()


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
    os.environ.pop("SSP_SECURE_COOKIES", None)
    with isolated_module(runtime):
        server = ThreadingHTTPServer(
            ("127.0.0.1", 8112), handler(store, ROOT / "frontend" / "dist")
        )
        print("Isolated UI server ready: http://127.0.0.1:8112", flush=True)
        try:
            server.serve_forever()
        finally:
            server.server_close()


def terminate(_signum, _frame):
    raise SystemExit(0)


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, terminate)
    main()
