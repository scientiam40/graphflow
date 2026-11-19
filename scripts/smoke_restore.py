"""Restart an isolated restored SSP + real Django 719 pair and verify both datasets."""

from __future__ import annotations

import hashlib
import http.cookiejar
import json
import os
import secrets
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path
from uuid import uuid4

from backup_graphflow import copy_database
from restore_graphflow import checksums, restore_backup

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))

from electromotiv_pipeline.ssp.acceptance import AcceptanceService  # noqa: E402
from electromotiv_pipeline.ssp.store import Store  # noqa: E402


def port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def run_pair(folder, environment, expected_case=None):
    ssp_port, module_port = port(), port()
    env = dict(
        environment,
        GRAPHFLOW_SQLITE_PATH=str(folder / "719.sqlite3"),
        GRAPHFLOW_FILES=str(folder / "files"),
        SSP_719_URL=f"http://127.0.0.1:{module_port}",
    )
    commands = [
        [
            sys.executable,
            "modules/pp719/app/manage.py",
            "runserver",
            f"127.0.0.1:{module_port}",
            "--noreload",
        ],
        [
            sys.executable,
            "-m",
            "electromotiv_pipeline.ssp.server",
            "--port",
            str(ssp_port),
            "--database",
            str(folder / "ssp.sqlite3"),
        ],
    ]
    children = []
    client = urllib.request.build_opener(
        urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar())
    )

    def request(path, data=None):
        body = json.dumps(data).encode() if data is not None else None
        token = ""
        # The signed bridge also sets Django's CSRF cookie on session entry.
        headers = {"Content-Type": "application/json"}
        for handler in client.handlers:
            if isinstance(handler, urllib.request.HTTPCookieProcessor):
                token = next((c.value for c in handler.cookiejar if c.name == "csrftoken"), "")
        headers["X-CSRFToken"] = token
        req = urllib.request.Request(
            f"http://127.0.0.1:{ssp_port}" + path, data=body, headers=headers
        )
        with client.open(req, timeout=15) as response:
            return json.load(response)

    with (folder / "services.log").open("w", encoding="utf-8") as log:
        try:
            for command in commands:
                children.append(
                    subprocess.Popen(command, cwd=ROOT, env=env, stdout=log, stderr=log)
                )
            for _ in range(100):
                try:
                    request("/api/ssp/auth-config")
                    request("/api/ssp/login", dict(login="Админ"))
                    project = request("/api/ssp/projects")[0]["id"]
                    request("/api/ssp/projects/" + project)
                    session = request("/719/api/session")
                    assert session["authenticated"]
                    break
                except (OSError, AssertionError):
                    if any(p.poll() is not None for p in children):
                        raise RuntimeError(
                            "Restoration test service stopped; see " + str(folder)
                        ) from None
                    time.sleep(0.2)
            else:
                raise RuntimeError("Restoration test service startup timed out")
            if expected_case:
                cases = request("/719/api/cases")["items"]
                assert expected_case in {c["id"] for c in cases}
                results = request(f"/api/ssp/projects/{project}/acceptance")["items"]
                assert results[0]["status"] == "accepted"
                return expected_case
            return request(
                "/719/api/cases",
                dict(
                    organization_id=session["organizations"][0]["id"],
                    title="Восстановленное дело",
                    product="Изделие",
                ),
            )["id"]
        finally:
            for child in reversed(children):
                child.terminate()
                child.wait(timeout=15)


def main():
    root = ROOT / ".runtime" / "restore-tests" / uuid4().hex
    original = root / "original"
    original.mkdir(parents=True)
    env = dict(
        os.environ,
        PYTHONPATH=str(ROOT / "src"),
        GRAPHFLOW_SQLITE="1",
        GRAPHFLOW_DEV="1",
        GRAPHFLOW_SQLITE_PATH=str(original / "719.sqlite3"),
        GRAPHFLOW_FILES=str(original / "files"),
        GRAPHFLOW_UNIFIED="1",
        GRAPHFLOW_SECRET_KEY=secrets.token_urlsafe(48),
        SSP_719_BRIDGE_SECRET=secrets.token_urlsafe(48),
        SSP_LOCAL_ADMIN_LOGIN="1",
        SSP_SECURE_COOKIES="0",
        GRAPHFLOW_TRUST_PROXY="0",
        GRAPHFLOW_HOSTS="127.0.0.1,localhost,backend",
    )
    subprocess.run(
        [sys.executable, "modules/pp719/app/manage.py", "migrate", "--noinput"],
        cwd=ROOT,
        env=env,
        check=True,
        stdout=subprocess.DEVNULL,
    )
    store = Store(original / "ssp.sqlite3")
    store.local_admin_login()
    admin = store.user(store.login("demo@graphflow.local", "Graphflow2026!"))
    project = store.list()[0]["id"]
    service = AcceptanceService(store)
    service.command(
        project,
        admin,
        dict(
            action="create",
            name="Принятая стратегия",
            content="Результат",
            criteria="Критерии",
            reviewer_id=admin["id"],
        ),
    )
    key = service.describe(project, admin)["items"][0]["id"]
    service.command(project, admin, dict(action="submit", id=key, version=1))
    service.command(project, admin, dict(action="accept", id=key, version=2, note="Принято"))
    case = run_pair(original, env)
    (original / "files").mkdir(exist_ok=True)
    document = b"private original document fixture"
    (original / "files" / "original.txt").write_bytes(document)
    backup = root / "backup"
    backup.mkdir()
    for name in ("ssp.sqlite3", "719.sqlite3"):
        copy_database(original / name, backup / name)
    import shutil

    shutil.copytree(original / "files", backup / "files")
    (backup / "manifest.json").write_text(
        json.dumps(dict(format=2, completed=True, sha256=checksums(backup)))
    )
    restored = restore_backup(backup, root / "restored")
    assert (
        hashlib.sha256((restored / "files" / "original.txt").read_bytes()).digest()
        == hashlib.sha256(document).digest()
    )
    run_pair(restored, env, expected_case=case)
    print(
        "Restoration smoke passed: restarted SSP + 719, accepted result, "
        "case identity, file SHA256."
    )


if __name__ == "__main__":
    main()
