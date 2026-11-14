"""Run the unified local demo without Docker; all state stays on this computer."""

from __future__ import annotations

import argparse
import json
import os
import secrets
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
RUNTIME = ROOT / ".runtime"
URL = "http://127.0.0.1:8100"


def ready(url):
    try:
        with urllib.request.urlopen(url, timeout=2) as response:
            return response.status == 200
    except (urllib.error.URLError, OSError):
        return False


def available(port):
    with socket.socket() as connection:
        try:
            connection.bind(("127.0.0.1", port))
        except OSError:
            return False
    return True


def environment():
    RUNTIME.mkdir(exist_ok=True)
    config = RUNTIME / "demo-secrets.json"
    if not config.exists():
        # Exclusive creation keeps concurrent launches from replacing an existing key.
        with config.open("x", encoding="utf-8") as stream:
            json.dump(
                {
                    key: secrets.token_urlsafe(48)
                    for key in (
                        "GRAPHFLOW_SECRET_KEY",
                        "SSP_719_BRIDGE_SECRET",
                        "SSP_ADMIN_PASSWORD",
                    )
                },
                stream,
            )
    env = os.environ.copy()
    env.update(json.loads(config.read_text(encoding="utf-8")))
    env.update(
        GRAPHFLOW_DEV="1",
        GRAPHFLOW_SQLITE="1",
        GRAPHFLOW_UNIFIED="1",
        GRAPHFLOW_RUN_MODE="demo",
        SSP_LOCAL_ADMIN_LOGIN="1",
        SSP_SECURE_COOKIES="0",
        SSP_719_URL="http://127.0.0.1:8001",
        GRAPHFLOW_HOSTS="localhost,127.0.0.1,backend",
        GRAPHFLOW_CSRF_ORIGINS=URL,
        GRAPHFLOW_TRUST_PROXY="0",
        GRAPHFLOW_FILES=str(RUNTIME / "demo-files"),
        GRAPHFLOW_SQLITE_PATH=str(RUNTIME / "demo-719.sqlite3"),
        SSP_GRAPH_HEALTH_URL="http://127.0.0.1:8090/health",
        PYTHONPATH=str(ROOT / "src"),
        PYTHONIOENCODING="utf-8",
    )
    # Reuse the previous local demo when upgrading; never switch databases silently.
    previous = ROOT / "modules/pp719/app/local.sqlite3"
    if (
        previous.exists()
        and previous.stat().st_size
        and not Path(env["GRAPHFLOW_SQLITE_PATH"]).exists()
    ):
        env["GRAPHFLOW_SQLITE_PATH"] = str(previous)
        env["GRAPHFLOW_FILES"] = str(ROOT / "modules/pp719/app/private-files")
    return env


def wait_ready(process, url):
    deadline = time.monotonic() + 60
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError("Сервис остановился. Подробности в .runtime/demo-*.log")
        if ready(url):
            return
        time.sleep(0.5)
    raise RuntimeError("Сервис не ответил за 60 секунд. Проверьте .runtime/demo-*.log")


def main():
    parser = argparse.ArgumentParser(description="Единый локальный Граффлоу: ССП и 719")
    parser.add_argument("--no-browser", action="store_true")
    parser.add_argument("--build", action="store_true")
    args = parser.parse_args()
    if not available(8100) or not available(8001):
        if ready(URL + "/api/ssp/auth-config") and ready("http://127.0.0.1:8001/api/ready"):
            print("Граффлоу уже запущен: " + URL)
            if not args.no_browser:
                webbrowser.open(URL)
            return
        parser.error("Порт 8100 или 8001 занят. Остановите прежний запуск перед повторным стартом.")
    if args.build or not (ROOT / "frontend/dist/index.html").exists():
        npm = "npm.cmd" if os.name == "nt" else "npm"
        if not (ROOT / "frontend/node_modules").exists():
            subprocess.run([npm, "ci"], cwd=ROOT / "frontend", check=True)
        subprocess.run([npm, "run", "build"], cwd=ROOT / "frontend", check=True)
    env = environment()
    python = sys.executable
    subprocess.run(
        [python, "modules/pp719/app/manage.py", "migrate", "--noinput"],
        cwd=ROOT,
        env=env,
        check=True,
    )
    services = [
        (
            "719",
            [python, "modules/pp719/app/manage.py", "runserver", "127.0.0.1:8001", "--noreload"],
            "http://127.0.0.1:8001/api/ready",
        ),
        (
            "ssp",
            [
                python,
                "-m",
                "electromotiv_pipeline.ssp.server",
                "--port",
                "8100",
                "--database",
                str(RUNTIME / "demo-ssp.sqlite3"),
            ],
            URL + "/api/ssp/auth-config",
        ),
    ]
    children = []
    logs = []
    try:
        for name, command, health in services:
            log = (RUNTIME / f"demo-{name}.log").open("a", encoding="utf-8")
            logs.append(log)
            child = subprocess.Popen(command, cwd=ROOT, env=env, stdout=log, stderr=log)
            children.append(child)
            wait_ready(child, health)
        log = (RUNTIME / "demo-worker.log").open("a", encoding="utf-8")
        logs.append(log)
        children.append(
            subprocess.Popen(
                [
                    python,
                    "modules/pp719/app/manage.py",
                    "run_worker",
                    "--kinds",
                    "library",
                    "extract",
                ],
                cwd=ROOT,
                env=env,
                stdout=log,
                stderr=log,
            )
        )
        print(f"Граффлоу: {URL}\nВход: Админ, без пароля.\nОстановка: Ctrl+C.", flush=True)
        print(
            "Локальное демо: графовая публикация и обработка файлов требуют полного стенда.",
            flush=True,
        )
        if not args.no_browser:
            webbrowser.open(URL)
        while all(child.poll() is None for child in children):
            time.sleep(1)
        raise RuntimeError("Один из сервисов остановился. Проверьте журнал в .runtime.")
    except KeyboardInterrupt:
        print("Остановка Граффлоу…")
    finally:
        for child in reversed(children):
            if child.poll() is None:
                child.terminate()
                try:
                    child.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.wait()
        for log in logs:
            log.close()


if __name__ == "__main__":
    try:
        main()
    except (RuntimeError, subprocess.CalledProcessError) as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(1)
