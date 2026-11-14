"""Build when necessary, serve and open the local strategy workspace."""

from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
import threading
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "src"))


def main():
    parser = argparse.ArgumentParser(description="Запуск Граффлоу ССП")
    parser.add_argument("--port", type=int, default=8091)
    parser.add_argument("--build", action="store_true", help="Пересобрать интерфейс")
    parser.add_argument("--no-browser", action="store_true")
    args = parser.parse_args()
    frontend = ROOT / "frontend"
    if args.build or not (frontend / "dist" / "index.html").exists():
        npm = shutil.which("npm.cmd" if os.name == "nt" else "npm")
        if not npm:
            parser.error("Установите Node.js 22+ для сборки интерфейса.")
        if not (frontend / "node_modules").exists():
            subprocess.run([npm, "ci"], cwd=frontend, check=True)
        subprocess.run([npm, "run", "build"], cwd=frontend, check=True)
    from electromotiv_pipeline.ssp.server import main as serve

    if not args.no_browser:
        threading.Timer(1.5, lambda: webbrowser.open(f"http://127.0.0.1:{args.port}")).start()
    sys.argv = [sys.argv[0], "--port", str(args.port)]
    serve()


if __name__ == "__main__":
    main()
