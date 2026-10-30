"""Consistent SQLite backup, including immutable document originals and audit history."""

from __future__ import annotations

import argparse
import sqlite3
from datetime import UTC, datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description="Резервная копия Граффлоу ССП")
    parser.add_argument("--database", type=Path, default=ROOT / ".runtime" / "ssp.sqlite3")
    parser.add_argument("--directory", type=Path, default=ROOT / ".runtime" / "backups")
    args = parser.parse_args()
    if not args.database.is_file():
        parser.error("База не найдена. Сначала запустите приложение.")
    args.directory.mkdir(parents=True, exist_ok=True)
    target = args.directory / ("ssp-" + datetime.now(UTC).strftime("%Y%m%dT%H%M%S%f") + ".sqlite3")
    with sqlite3.connect(args.database) as source, sqlite3.connect(target) as destination:
        source.backup(destination)
        if destination.execute("PRAGMA integrity_check").fetchone()[0] != "ok":
            raise RuntimeError("Проверка резервной копии не пройдена")
    print(target)


if __name__ == "__main__":
    main()
