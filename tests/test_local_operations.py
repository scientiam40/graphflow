import json
import sqlite3
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from backup_graphflow import copy_database
from restore_graphflow import checksums, restore_backup
from run_graphflow import environment


def test_demo_reuses_existing_state_and_keeps_keys_between_starts(tmp_path, monkeypatch):
    import run_graphflow

    monkeypatch.setattr(run_graphflow, "ROOT", tmp_path)
    monkeypatch.setattr(run_graphflow, "RUNTIME", tmp_path / ".runtime")
    previous = tmp_path / "modules/pp719/app/local.sqlite3"
    previous.parent.mkdir(parents=True)
    previous.write_bytes(b"existing")
    first = environment()
    second = environment()
    assert first["SSP_719_BRIDGE_SECRET"] == second["SSP_719_BRIDGE_SECRET"]
    assert first["GRAPHFLOW_SQLITE_PATH"] == str(previous)
    assert first["SSP_LOCAL_ADMIN_LOGIN"] == "1"
    assert first["GRAPHFLOW_TRUST_PROXY"] == "0"
    assert previous.read_bytes() == b"existing"


def test_backup_is_readable_and_preserves_committed_records(tmp_path):
    source = tmp_path / "source.sqlite3"
    target = tmp_path / "copy.sqlite3"
    with sqlite3.connect(source) as connection:
        connection.execute("CREATE TABLE example (name TEXT)")
        connection.execute("INSERT INTO example VALUES ('Документ')")
    copy_database(source, target)
    with sqlite3.connect(target) as connection:
        assert connection.execute("SELECT name FROM example").fetchone() == ("Документ",)
    with sqlite3.connect(source) as connection:
        assert connection.execute("SELECT count(*) FROM example").fetchone() == (1,)


def test_restore_verifies_both_databases_and_originals_without_replacing_live_data(tmp_path):
    source = tmp_path / "backup"
    source.mkdir()
    for name in ("ssp.sqlite3", "719.sqlite3"):
        with sqlite3.connect(source / name) as db:
            db.execute("CREATE TABLE example(id TEXT PRIMARY KEY, value TEXT)")
            db.execute("INSERT INTO example VALUES('saved','Сохранённый результат')")
    (source / "files").mkdir()
    (source / "files" / "document.txt").write_bytes(b"original document")
    (source / "files" / "manifest.json").write_bytes(b"original user document")
    assert "files/manifest.json" in checksums(source)
    (source / "manifest.json").write_text(
        json.dumps(dict(format=2, completed=True, sha256=checksums(source)))
    )
    target = restore_backup(source, tmp_path / "restored")
    for name in ("ssp.sqlite3", "719.sqlite3"):
        with sqlite3.connect(target / name) as db:
            assert db.execute("SELECT value FROM example").fetchone()[0] == "Сохранённый результат"
    assert (target / "files" / "document.txt").read_bytes() == b"original document"
    with pytest.raises(ValueError, match="уже существует"):
        restore_backup(source, target)
    (source / "files" / "document.txt").write_bytes(b"tampered")
    with pytest.raises(ValueError, match="суммы"):
        restore_backup(source, tmp_path / "corrupted")
    assert not (tmp_path / "corrupted").exists()
