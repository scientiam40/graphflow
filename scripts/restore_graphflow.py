"""Restore a verified local backup into a new directory, never over live data."""

from __future__ import annotations

import argparse
import hashlib
import json
import shutil
import sqlite3
from pathlib import Path

from backup_graphflow import copy_database


def checksums(root):
    root = Path(root)
    result = {}
    for path in sorted(root.rglob("*")):
        if path.is_symlink():
            raise ValueError("Символические ссылки в резервной копии не поддерживаются")
        if path.is_file() and path != root / "manifest.json":
            with path.open("rb") as stream:
                result[path.relative_to(root).as_posix()] = hashlib.file_digest(
                    stream, "sha256"
                ).hexdigest()
    return result


def restore_backup(source, destination):
    source, destination = Path(source).resolve(), Path(destination).resolve()
    if source == destination or source in destination.parents or destination in source.parents:
        raise ValueError("Восстановление должно выполняться отдельно от исходной копии")
    if destination.exists():
        raise ValueError("Папка восстановления уже существует; рабочие данные не заменены")
    manifest = json.loads((source / "manifest.json").read_text(encoding="utf-8"))
    if manifest.get("completed") is not True or manifest.get("format") != 2:
        raise ValueError("Нужна завершённая резервная копия формата 2 с контрольными суммами")
    actual = checksums(source)
    if manifest.get("sha256") != actual or not {"ssp.sqlite3", "719.sqlite3"} <= set(actual):
        raise ValueError("Контрольные суммы резервной копии не совпадают")
    destination.mkdir(parents=True)
    for name in ("ssp.sqlite3", "719.sqlite3"):
        copy_database(source / name, destination / name)
        with sqlite3.connect(destination / name) as db:
            if db.execute("PRAGMA foreign_key_check").fetchone():
                raise ValueError("Нарушены связи в восстановленной базе")
    if (source / "files").exists():
        shutil.copytree(source / "files", destination / "files")
    # SQLite backup may change header bytes, so compare logical DB content and exact file hashes.
    for name in ("ssp.sqlite3", "719.sqlite3"):
        with (
            sqlite3.connect(source / name) as original,
            sqlite3.connect(destination / name) as restored,
        ):
            if list(original.iterdump()) != list(restored.iterdump()):
                raise ValueError("Содержимое восстановленной базы не совпадает с копией")
    for name, expected in actual.items():
        if name.startswith("files/"):
            with (destination / name).open("rb") as stream:
                if hashlib.file_digest(stream, "sha256").hexdigest() != expected:
                    raise ValueError("Восстановленный файл повреждён")
    (destination / "restore-manifest.json").write_text(
        json.dumps(dict(completed=True, source=str(source), verified_files=len(actual)), indent=2),
        encoding="utf-8",
    )
    return destination


def main():
    parser = argparse.ArgumentParser(
        description="Проверенное восстановление Graphflow в новую папку"
    )
    parser.add_argument("backup", type=Path)
    parser.add_argument("destination", type=Path)
    args = parser.parse_args()
    print("Восстановлено и проверено:", restore_backup(args.backup, args.destination))


if __name__ == "__main__":
    main()
