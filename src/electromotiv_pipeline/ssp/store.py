from __future__ import annotations

import copy
import hashlib
import hmac
import json
import secrets
import sqlite3
import time
from pathlib import Path

from . import repository
from .domain import ValidationError, blank, demo, enrich, now, uid, validate
from .enterprise import sync_legacy, upgrade
from .imports import repository_profile, xlsx_rows


class ConflictError(ValueError):
    pass


def password_hash(password, salt):
    return hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), 260_000).hex()


class Store:
    def __init__(self, path, password="Graphflow2026!"):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        self._backup_legacy()
        self._backup_access()
        self._backup_consulting()
        self._backup_diagnosis()
        self._backup_strategy()
        self._backup_delivery()
        self._backup_lifecycle()
        with self.connect() as db:
            db.executescript("""
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS users(id TEXT PRIMARY KEY, email TEXT UNIQUE, name TEXT,
                role TEXT, salt TEXT, password TEXT);
            CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, user_id TEXT, expires REAL);
            CREATE TABLE IF NOT EXISTS projects(id TEXT PRIMARY KEY, revision INTEGER, state TEXT);
            CREATE TABLE IF NOT EXISTS history(id INTEGER PRIMARY KEY, project_id TEXT,
                revision INTEGER, at TEXT, actor TEXT, summary TEXT, state TEXT);
            CREATE TABLE IF NOT EXISTS files(id TEXT PRIMARY KEY, project_id TEXT, name TEXT,
                content BLOB, text TEXT, extracted TEXT);
            """)
            repository.initialize(db)
            if not db.execute("SELECT 1 FROM users LIMIT 1").fetchone():
                salt = secrets.token_hex(16)
                db.execute(
                    "INSERT INTO users VALUES(?,?,?,?,?,?)",
                    (
                        uid(),
                        "demo@graphflow.local",
                        "Администратор",
                        "admin",
                        salt,
                        password_hash(password, salt),
                    ),
                )
            if not db.execute("SELECT 1 FROM projects LIMIT 1").fetchone():
                self._insert(db, demo(), "Система", "Создан учебный проект")
            from .access import initialize

            initialize(db)
            from .consulting import initialize as initialize_consulting

            initialize_consulting(db)
            from .diagnosis import initialize as initialize_diagnosis

            initialize_diagnosis(db)
            from .strategy import initialize as initialize_strategy

            initialize_strategy(db)
            from .execution import initialize as initialize_delivery

            initialize_delivery(db)
            from .acceptance import initialize as initialize_acceptance
            from .governance import initialize as initialize_governance
            from .implementation import initialize as initialize_implementation
            from .organization import initialize as initialize_organization
            from .shared719 import initialize as initialize_links

            initialize_organization(db)
            initialize_acceptance(db)
            initialize_implementation(db)
            initialize_governance(db)
            initialize_links(db)

    def _backup_lifecycle(self):
        if not self.path.is_file():
            return
        with sqlite3.connect(self.path) as source:
            if source.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='organization_profiles'"
            ).fetchone():
                return
            backup = self.path.with_name(self.path.stem + ".before-lifecycle.sqlite3")
            if not backup.exists():
                with sqlite3.connect(backup) as destination:
                    source.backup(destination)

    def _backup_delivery(self):
        if not self.path.is_file():
            return
        with sqlite3.connect(self.path) as source:
            if source.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='strategy_delivery'"
            ).fetchone():
                return
            backup = self.path.with_name(self.path.stem + ".before-delivery.sqlite3")
            if not backup.exists():
                with sqlite3.connect(backup) as destination:
                    source.backup(destination)

    def _backup_strategy(self):
        if not self.path.is_file():
            return
        with sqlite3.connect(self.path) as source:
            if source.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='strategic_choices'"
            ).fetchone():
                return
            backup = self.path.with_name(self.path.stem + ".before-strategy.sqlite3")
            if not backup.exists():
                with sqlite3.connect(backup) as destination:
                    source.backup(destination)

    def _backup_diagnosis(self):
        if not self.path.is_file():
            return
        with sqlite3.connect(self.path) as source:
            if source.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='consulting_diagnoses'"
            ).fetchone():
                return
            backup = self.path.with_name(self.path.stem + ".before-diagnosis.sqlite3")
            if not backup.exists():
                with sqlite3.connect(backup) as destination:
                    source.backup(destination)

    def _backup_consulting(self):
        if not self.path.is_file():
            return
        with sqlite3.connect(self.path) as source:
            if source.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='companies'"
            ).fetchone():
                return
            backup = self.path.with_name(self.path.stem + ".before-consulting.sqlite3")
            if not backup.exists():
                with sqlite3.connect(backup) as destination:
                    source.backup(destination)

    def connect(self):
        db = sqlite3.connect(self.path, timeout=20)
        db.row_factory = sqlite3.Row
        db.execute("PRAGMA foreign_keys=ON")
        return db

    def _backup_access(self):
        if not self.path.is_file():
            return
        with sqlite3.connect(self.path) as source:
            existing = source.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='project_workspaces'"
            ).fetchone()
            if existing:
                return
            backup = self.path.with_name(self.path.stem + ".before-project-access.sqlite3")
            if not backup.exists():
                with sqlite3.connect(backup) as destination:
                    source.backup(destination)

    def _backup_legacy(self):
        if not self.path.is_file():
            return
        with sqlite3.connect(self.path) as source:
            names = {
                r[0] for r in source.execute("SELECT name FROM sqlite_master WHERE type='table'")
            }
            if "projects" not in names or "model_schema" in names:
                return
            backup = self.path.with_name(self.path.stem + ".before-model-v2.sqlite3")
            if not backup.exists():
                with sqlite3.connect(backup) as destination:
                    source.backup(destination)

    def _insert(self, db, state, actor, summary):
        state = upgrade(state)
        validate(state)
        project_id = uid()
        raw = json.dumps(state, ensure_ascii=False)
        db.execute("INSERT INTO projects VALUES(?,?,?)", (project_id, 1, raw))
        repository.write(db, project_id, state, actor)
        db.execute(
            "INSERT INTO history(project_id,revision,at,actor,summary,state) VALUES(?,?,?,?,?,?)",
            (project_id, 1, now(), actor, summary, raw),
        )
        return project_id

    def local_admin_login(self):
        """Explicit local-mode entry; the HTTP layer must enable this mode."""
        with self.connect() as db:
            user = db.execute("SELECT id FROM users WHERE email='admin@graphflow.local'").fetchone()
            if not user:
                user_id = uid()
                salt = secrets.token_hex(16)
                db.execute(
                    "INSERT INTO users VALUES(?,?,?,?,?,?)",
                    (
                        user_id,
                        "admin@graphflow.local",
                        "Админ",
                        "admin",
                        salt,
                        password_hash(secrets.token_urlsafe(48), salt),
                    ),
                )
            else:
                user_id = user["id"]
            for project in db.execute("SELECT id FROM projects").fetchall():
                db.execute(
                    "INSERT INTO project_memberships VALUES(?,?,?) "
                    "ON CONFLICT(project_id,user_id) DO UPDATE SET role='admin'",
                    (project["id"], user_id, "admin"),
                )
            token = secrets.token_urlsafe(32)
            db.execute("DELETE FROM sessions WHERE expires < ?", (time.time(),))
            db.execute(
                "INSERT INTO sessions VALUES(?,?,?)",
                (
                    hashlib.sha256(token.encode()).hexdigest(),
                    user_id,
                    time.time() + 43200,
                ),
            )
            return token

    def login(self, email, password):
        with self.connect() as db:
            user = db.execute("SELECT * FROM users WHERE email=?", (email,)).fetchone()
            if not user or not hmac.compare_digest(
                user["password"], password_hash(password, user["salt"])
            ):
                return None
            token = secrets.token_urlsafe(32)
            db.execute("DELETE FROM sessions WHERE expires < ?", (time.time(),))
            db.execute(
                "INSERT INTO sessions VALUES(?,?,?)",
                (hashlib.sha256(token.encode()).hexdigest(), user["id"], time.time() + 43200),
            )
            return token

    def user(self, token):
        with self.connect() as db:
            row = db.execute(
                "SELECT u.id,u.email,u.name,u.role FROM users u JOIN sessions s ON "
                "s.user_id=u.id WHERE s.token=? AND s.expires>?",
                (hashlib.sha256(token.encode()).hexdigest(), time.time()),
            ).fetchone()
            return dict(row) if row else None

    def logout(self, token):
        with self.connect() as db:
            db.execute(
                "DELETE FROM sessions WHERE token=?", (hashlib.sha256(token.encode()).hexdigest(),)
            )

    def users(self):
        with self.connect() as db:
            return [dict(r) for r in db.execute("SELECT id,email,name,role FROM users")]

    def add_user(self, data):
        if (
            data.get("role") not in ("admin", "analyst", "expert", "viewer")
            or len(data.get("password", "")) < 10
            or not data.get("email")
            or not data.get("name")
        ):
            raise ValidationError("Укажите имя, email, роль и пароль от 10 символов")
        salt = secrets.token_hex(16)
        with self.connect() as db:
            try:
                db.execute(
                    "INSERT INTO users VALUES(?,?,?,?,?,?)",
                    (
                        uid(),
                        data["email"].strip().lower(),
                        data["name"],
                        data["role"],
                        salt,
                        password_hash(data["password"], salt),
                    ),
                )
            except sqlite3.IntegrityError as exc:
                raise ValidationError("Пользователь с таким email уже существует") from exc

    def list(self):
        with self.connect() as db:
            return [
                dict(
                    id=r["id"],
                    revision=r["revision"],
                    name=json.loads(r["state"])["company"]["name"],
                )
                for r in db.execute("SELECT * FROM projects")
            ]

    def create(self, name, actor, user=None, engagement_name="", organization_project=""):
        from .access import create_workspace

        if user is not None and user["role"] != "admin":
            raise PermissionError("Создавать клиентские проекты может администратор пользователей")
        if not isinstance(organization_project, str) or len(organization_project) > 64:
            raise ValidationError("Выберите проект существующей организации")
        name = str(name).strip()
        if not name and organization_project:
            name = "Организация"
        if not name or len(name) > 180:
            raise ValidationError("Укажите название компании до 180 символов")
        if len(str(engagement_name)) > 180:
            raise ValidationError("Название проекта должно быть до 180 символов")
        state = blank(name)
        state["perspectives"] = copy.deepcopy(demo()["perspectives"])
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            shared_company, shared_client = None, None
            if organization_project:
                from .access import authorize
                from .consulting import company_identity
                from .organization import profile

                if user is None:
                    raise PermissionError("Выберите учётную запись руководителя")
                authorize(db, organization_project, user, manage=True)
                shared_company = company_identity(db, organization_project)
                shared_client = db.execute(
                    "SELECT client_id FROM project_workspaces WHERE project_id=?",
                    (organization_project,),
                ).fetchone()[0]
                state["company"].update(profile(db, shared_company)["payload"])
            project_id = self._insert(db, state, actor, "Создан проект компании")
            custodian = (
                user
                or db.execute(
                    "SELECT id FROM users WHERE role='admin' ORDER BY rowid LIMIT 1"
                ).fetchone()
            )
            create_workspace(
                db,
                project_id,
                name,
                custodian["id"] if custodian else None,
                str(engagement_name).strip(),
                client_id=shared_client,
            )
            from .consulting import attach

            attach(db, project_id, company_id=shared_company)
            # Initialize only the newly created profile; avoid executescript inside this transactio
            # n.
            from .consulting import company_identity

            db.execute(
                "INSERT OR IGNORE INTO organization_profiles VALUES(?,1,?)",
                (
                    company_identity(db, project_id),
                    json.dumps(
                        {
                            k: state["company"].get(k, "")
                            for k in ("name", "industry", "description")
                        },
                        ensure_ascii=False,
                    ),
                ),
            )
            return project_id

    def get(self, project_id):
        with self.connect() as db:
            row = db.execute("SELECT * FROM projects WHERE id=?", (project_id,)).fetchone()
            if not row:
                raise KeyError("Проект не найден")
            state = enrich(repository.load(db, project_id, json.loads(row["state"])))
            from .consulting import company_identity
            from .organization import profile

            common = profile(db, company_identity(db, project_id))
            state["company"].update(common["payload"], profile_version=common["version"])
            state["object_meta"] = repository.metadata(db, project_id)
            return dict(id=project_id, revision=row["revision"], state=state)

    def save(
        self,
        project_id,
        revision,
        state,
        user,
        summary="Модель обновлена",
        approve=False,
        require_admin=False,
    ):
        state = self._clean(state)
        if user["role"] == "viewer":
            raise PermissionError("Доступ только для просмотра")
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            from .access import recheck

            user = recheck(db, project_id, user)
            if require_admin and user["role"] != "admin":
                raise PermissionError("Восстановление доступно руководителю проекта")
            row = db.execute("SELECT * FROM projects WHERE id=?", (project_id,)).fetchone()
            if not row:
                raise KeyError("Проект не найден")
            if row["revision"] != revision:
                raise ConflictError(
                    "Данные изменены другим пользователем. Обновите страницу перед сохранением."
                )
            old = repository.load(db, project_id, json.loads(row["state"]))
            self._sync_company(db, project_id, state, user)
            self._validate_change(state, old, user)
            if approve and user["role"] != "admin":
                raise PermissionError("Согласование доступно администратору")
            if approve:
                if not state["goals"]:
                    raise ValidationError("Добавьте цели перед согласованием")
                state["company"].update(approved_at=now(), approval_revision=revision + 1)
            else:
                state["company"].update(approved_at="", approval_revision=None)
            self._stamp_assessments(state, old, user)
            self._write(db, project_id, revision + 1, state, user["name"], summary)
        return self.get(project_id)

    @staticmethod
    def _sync_company(db, project_id, state, user):
        from .consulting import company_identity
        from .organization import profile

        company = company_identity(db, project_id)
        common = profile(db, company)
        card = {key: state["company"].get(key, "") for key in ("name", "industry", "description")}
        version = state["company"].pop("profile_version", None)
        if card == common["payload"]:
            return
        if version != common["version"]:
            raise ConflictError("Общий профиль организации изменился. Обновите модель проекта.")
        if user["role"] != "admin":
            raise PermissionError("Общий профиль организации изменяет руководитель проекта")
        if any(not isinstance(v, str) or len(v) > 5000 for v in card.values()):
            raise ValidationError("Некорректные сведения организации")
        db.execute(
            "UPDATE organization_profiles SET version=version+1,payload=? WHERE company_id=?",
            (json.dumps(card, ensure_ascii=False), company),
        )
        db.execute(
            "INSERT INTO organization_events(company_id,project_id,at,actor,action,snapshot) "
            "VALUES(?,?,?,?,?,?)",
            (
                company,
                project_id,
                now(),
                user["name"],
                "profile",
                json.dumps(card, ensure_ascii=False),
            ),
        )

    def _clean(self, state):
        state = upgrade(state)
        for key in ("diagnostics", "metric_results", "object_meta", "goal_results"):
            state.pop(key, None)
        return state

    def _validate_change(self, state, old, user):
        if user["role"] == "viewer":
            raise PermissionError("Доступ только для просмотра")
        sync_legacy(old, state)
        validate(state)
        if state["documents"] != old["documents"]:
            raise ValidationError("Документы изменяются через загрузку файлов")
        self._check_confirmed_facts(state, old)
        if user["role"] not in ("admin", "expert") and state["requirements"] != old["requirements"]:
            raise PermissionError("Нормативную оценку изменяет эксперт или администратор")

    def _check_confirmed_facts(self, state, old):
        facts = {fact["id"]: fact for fact in state["facts"]}
        for fact in old["facts"]:
            if fact.get("confirmed") and facts.get(fact["id"]) != fact:
                raise ValidationError("Подтверждённый факт неизменяем. Добавьте уточняющий факт.")

    def _stamp_assessments(self, state, old, user):
        previous = {r["id"]: r for r in old["requirements"]}
        for requirement in state["requirements"]:
            if requirement != previous.get(requirement["id"]):
                before = previous.get(requirement["id"], {})
                fields = ("source", "clause", "edition", "applicability", "product_id")
                if before.get("status") in ("passed", "failed", "na") and any(
                    requirement.get(key) != before.get(key) for key in fields
                ):
                    requirement["status"] = "unknown"
                    requirement["rationale"] = "Основание изменено. Требуется повторная оценка."
                requirement.update(assessed_at=now(), assessed_by=user["name"])

    def import_profile(self, project_id, revision, content, user):
        if user["role"] not in ("admin", "expert"):
            raise PermissionError("Загрузить нормативный профиль может эксперт или администратор")
        rows = xlsx_rows(content)
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            from .access import recheck

            user = recheck(db, project_id, user)
            if user["role"] not in ("admin", "expert"):
                raise PermissionError(
                    "Загрузить нормативный профиль может эксперт или руководитель проекта"
                )
            row = db.execute("SELECT * FROM projects WHERE id=?", (project_id,)).fetchone()
            if not row:
                raise KeyError("Проект не найден")
            if row["revision"] != revision:
                raise ConflictError("Модель изменилась. Обновите данные перед импортом.")
            state = repository.load(db, project_id, json.loads(row["state"]))
            existing = next((d for d in state["documents"] if d.get("repository_profile")), None)
            document_id = existing["id"] if existing else uid()
            name = "pp719_liion_battery_graphflow.xlsx"
            if not existing:
                text = "\n".join(" | ".join(r) for r in rows)
                state["documents"].append(
                    dict(
                        id=document_id,
                        name=name,
                        size=len(content),
                        version=1,
                        uploaded_at=now(),
                        extracted=(
                            "Рабочая таблица репозитория. Нормативные данные не подтверждены."
                        ),
                        excerpt=text[:8000],
                        sha256=hashlib.sha256(content).hexdigest(),
                        repository_profile=True,
                    )
                )
                db.execute(
                    "INSERT INTO files VALUES(?,?,?,?,?,?)",
                    (document_id, project_id, name, content, text, "Рабочая таблица"),
                )
            repository_profile(state, rows, document_id)
            state["company"].update(approved_at="", approval_revision=None)
            validate(state)
            self._write(
                db,
                project_id,
                revision + 1,
                state,
                user["name"],
                "Импортирован черновой профиль из рабочей таблицы репозитория",
            )
        return self.get(project_id)

    def _write(self, db, project_id, revision, state, actor, summary):
        state = self._clean(state)
        validate(state)
        repository.write(db, project_id, state, actor)
        raw = json.dumps(state, ensure_ascii=False, allow_nan=False)
        db.execute("UPDATE projects SET revision=?,state=? WHERE id=?", (revision, raw, project_id))
        db.execute(
            "INSERT INTO history(project_id,revision,at,actor,summary,state) VALUES(?,?,?,?,?,?)",
            (project_id, revision, now(), actor, summary[:200], raw),
        )

    def upload(self, project_id, name, content, text, extracted, user):
        file_id = uid()
        with self.connect() as db:
            db.execute("BEGIN IMMEDIATE")
            from .access import recheck

            user = recheck(db, project_id, user)
            row = db.execute("SELECT * FROM projects WHERE id=?", (project_id,)).fetchone()
            if not row:
                raise KeyError("Проект не найден")
            state = repository.load(db, project_id, json.loads(row["state"]))
            version = 1 + sum(d["name"] == name for d in state["documents"])
            state["documents"].append(
                dict(
                    id=file_id,
                    name=name,
                    size=len(content),
                    version=version,
                    uploaded_at=now(),
                    extracted=extracted,
                    excerpt=text[:8000],
                    sha256=hashlib.sha256(content).hexdigest(),
                )
            )
            # Deliberately conservative extraction: labelled lines, never inferred facts.
            import re

            labels = {
                "подразделение": "units",
                "процесс": "processes",
                "продукт": "products",
                "сотрудник": "people",
            }
            for line in text.splitlines():
                match = re.match(
                    r"^\s*(Подразделение|Процесс|Продукт|Сотрудник)\s*:\s*(.{2,180})$", line, re.I
                )
                if match:
                    state["facts"].append(
                        dict(
                            id=uid(),
                            name=match[2].strip(),
                            kind=labels[match[1].lower()],
                            document_id=file_id,
                            quote=line[:1000],
                            confirmed=False,
                        )
                    )
            state["company"].update(approved_at="", approval_revision=None)
            db.execute(
                "INSERT INTO files VALUES(?,?,?,?,?,?)",
                (file_id, project_id, name, content, text, extracted),
            )
            self._write(
                db,
                project_id,
                row["revision"] + 1,
                state,
                user["name"],
                f"Документ: {name}, версия {version}",
            )
        return self.get(project_id)

    def file(self, project_id, file_id):
        with self.connect() as db:
            row = db.execute(
                "SELECT * FROM files WHERE id=? AND project_id=?", (file_id, project_id)
            ).fetchone()
            if not row:
                raise KeyError("Документ не найден")
            return dict(row)

    def history(self, project_id):
        with self.connect() as db:
            return [
                dict(r)
                for r in db.execute(
                    "SELECT revision,at,actor,summary FROM history WHERE project_id=? ORDER BY "
                    "revision DESC LIMIT 200",
                    (project_id,),
                )
            ]

    def restore(self, project_id, version, revision, user):
        if user["role"] != "admin":
            raise PermissionError("Восстановление доступно администратору")
        with self.connect() as db:
            row = db.execute(
                "SELECT state FROM history WHERE project_id=? AND revision=?", (project_id, version)
            ).fetchone()
            if not row:
                raise KeyError("Версия не найдена")
            state = json.loads(row["state"])
            from .consulting import company_identity
            from .organization import profile

            company = company_identity(db, project_id)
            shared = profile(db, company)
            count = db.execute(
                "SELECT count(*) FROM company_projects WHERE company_id=?", (company,)
            ).fetchone()[0]
            if count > 1:
                # Restoring one project must not roll back another project's common company card.
                state["company"].update(shared["payload"])
            state["company"]["profile_version"] = shared["version"]
        # Uploaded originals remain immutable and available after restoration.
        current = self.get(project_id)["state"]
        state["documents"] = current["documents"]
        confirmed = {f["id"]: f for f in current["facts"] if f.get("confirmed")}
        state["facts"] = [f for f in state["facts"] if f["id"] not in confirmed]
        state["facts"].extend(confirmed.values())
        return self.save(
            project_id, revision, state, user, f"Восстановлена версия {version}", require_admin=True
        )


def import_table(state, text, collection):
    import csv
    import io

    if collection not in ("units", "people", "processes", "products"):
        raise ValidationError(
            "Поддерживается импорт подразделений, сотрудников, процессов и продуктов"
        )
    text = text.lstrip("\ufeff")
    delimiter = ";" if text.splitlines()[0].count(";") > text.splitlines()[0].count(",") else ","
    rows = list(csv.DictReader(io.StringIO(text), delimiter=delimiter))
    if not rows or len(rows) > 1000:
        raise ValidationError("Таблица пуста или содержит более 1000 строк")
    for row in rows:
        name = row.get("name") or row.get("Название") or row.get("Наименование")
        if not name:
            raise ValidationError("Нужна колонка name или Название")
        external_id = row.get("external_id") or row.get("guid") or name
        existing = next((r for r in state[collection] if r.get("external_id") == external_id), None)
        values = {
            k: str(v or "")
            for k, v in row.items()
            if k in ("description", "position", "functions", "code")
        }
        values.update(name=name.strip(), external_id=external_id)
        if existing:
            existing.update(values)
        else:
            state[collection].append(dict(id=uid(), **values))
    return state
