"""Offline, verified backup of both local demo databases and private originals."""

from __future__ import annotations

import argparse
import json
import shutil
import sqlite3
from contextlib import closing
from datetime import UTC, datetime

from run_graphflow import ROOT, available


def copy_database(source, target):
    if not source.is_file():
        raise RuntimeError(f"База не найдена: {source}")
    with (
        closing(sqlite3.connect(source.as_uri() + "?mode=ro", uri=True)) as original,
        closing(sqlite3.connect(target)) as backup,
    ):
        original.backup(backup)
        if backup.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            raise RuntimeError("Резервная копия не прошла проверку целостности")


def main():
    parser = argparse.ArgumentParser(description="Резервная копия локального демо Граффлоу")
    parser.parse_args()
    if not available(8100) or not available(8001):
        parser.error("Сначала остановите демо: это нужно для согласованной копии баз и файлов.")
    runtime = ROOT / ".runtime"
    module = runtime / "demo-719.sqlite3"
    files = runtime / "demo-files"
    if not module.exists():
        module = ROOT / "modules/pp719/app/local.sqlite3"
        files = ROOT / "modules/pp719/app/private-files"
    target = runtime / "backups" / datetime.now(UTC).strftime("graphflow-%Y%m%dT%H%M%S%fZ")
    target.mkdir(parents=True)
    try:
        for source, name in [
            (runtime / "demo-ssp.sqlite3", "ssp.sqlite3"),
            (module, "719.sqlite3"),
        ]:
            copy_database(source, target / name)
        if files.exists():
            shutil.copytree(files, target / "files")
        from restore_graphflow import checksums

        (target / "manifest.json").write_text(
            json.dumps(
                {
                    "format": 2,
                    "sha256": checksums(target),
                    "mode": "local-demo",
                    "completed": True,
                    "ssp_database": str(runtime / "demo-ssp.sqlite3"),
                    "module_database": str(module),
                    "files": str(files),
                },
                ensure_ascii=False,
                indent=2,
            ),
            encoding="utf-8",
        )
    except Exception:
        # Keep incomplete copies for diagnosis, but never label them as usable backups.
        print(f"Копия не завершена: {target}")
        raise
    print(f"Копия проверена: {target}")


if __name__ == "__main__":
    main()
