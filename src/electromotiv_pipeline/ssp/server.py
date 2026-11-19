"""Run: python -m electromotiv_pipeline.ssp.server (local prototype, port 8091)."""

from __future__ import annotations

import argparse
import base64
import io
import json
import logging
import os
import time
import xml.etree.ElementTree as ET
from http.cookies import SimpleCookie
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse
from xml.sax.saxutils import escape
from zipfile import BadZipFile, ZipFile

from .access import AccessService
from .domain import ValidationError, validate
from .imports import table_file
from .objects import ObjectService
from .processes import ProcessService
from .store import ConflictError, Store, import_table

MAX_UPLOAD = 12 * 1024 * 1024
ROOT = Path(__file__).resolve().parents[3]


def extract(name, raw):
    suffix = Path(name).suffix.lower()
    if suffix in (".txt", ".csv", ".md"):
        try:
            return raw.decode("utf-8-sig"), "Текст извлечён"
        except UnicodeDecodeError:
            return raw.decode("cp1251"), "Текст извлечён (Windows-1251)"
    if suffix == ".docx":
        try:
            with ZipFile(io.BytesIO(raw)) as archive:
                info = archive.getinfo("word/document.xml")
                if info.file_size > 20 * 1024 * 1024:
                    raise ValidationError("Распакованный документ слишком большой")
                root = ET.fromstring(archive.read(info))
                ns = {"w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main"}
                return "\n".join(
                    "".join(p.itertext()) for p in root.findall(".//w:p", ns)
                ), "Текст DOCX извлечён"
        except (BadZipFile, KeyError, ET.ParseError) as exc:
            raise ValidationError("Не удалось прочитать DOCX. Проверьте файл.") from exc
    if suffix == ".pdf":
        try:
            from pypdf import PdfReader

            reader = PdfReader(io.BytesIO(raw))
            if len(reader.pages) > 300:
                raise ValidationError("PDF содержит более 300 страниц")
            text = "\n".join(page.extract_text() or "" for page in reader.pages)
            return (
                text,
                "Текст PDF извлечён"
                if text.strip()
                else ("Текст PDF недоступен. Добавьте сведения вручную."),
            )
        except ImportError:
            return (
                "",
                "Не удалось извлечь текст PDF. Оригинал сохранён. "
                "Добавьте сведения из документа вручную.",
            )
        except ValidationError:
            raise
        except Exception as exc:
            raise ValidationError("Не удалось прочитать PDF. Проверьте файл.") from exc
    raise ValidationError("Поддерживаются PDF, DOCX, TXT, MD и CSV")


def spreadsheet(state):
    """Small OOXML export, strings remain strings (including formula-like input)."""
    sheets = [
        (
            "ССП",
            [
                "Направление ССП",
                "Цель",
                "Ответственный",
                "Срок",
                "Показатель",
                "План",
                "Факт",
                "Единица",
            ],
        ),
        (
            "Требования",
            [
                "Требование",
                "Профиль подтверждён",
                "Статус",
                "Источник",
                "Пункт",
                "Редакция",
                "Обоснование",
            ],
        ),
        (
            "План действий",
            ["Задача", "Ответственный", "Срок", "Статус", "Затраты", "Ожидаемый результат"],
        ),
    ]
    lookup = {r["id"]: r["name"] for k in ("people", "perspectives") for r in state[k]}
    tables = []
    rows = []
    for goal in state["goals"]:
        metrics = [m for m in state["metrics"] if m.get("goal_id") == goal["id"]] or [{}]
        for metric in metrics:
            actual = state.get("metric_results", {}).get(metric.get("id"), {}).get("actual")
            rows.append(
                [
                    lookup.get(goal.get("perspective_id"), ""),
                    goal["name"],
                    lookup.get(goal.get("owner_id"), ""),
                    goal.get("due", ""),
                    metric.get("name", ""),
                    metric.get("target", ""),
                    actual if actual is not None else "",
                    metric.get("unit", ""),
                ]
            )
    tables.append(rows)
    tables.append(
        [
            [
                r["name"],
                "Да" if r.get("verified") else "Нет",
                r["status"],
                r.get("source", ""),
                r.get("clause", ""),
                r.get("edition", ""),
                r.get("rationale", ""),
            ]
            for r in state["requirements"]
        ]
    )
    tables.append(
        [
            [
                a["name"],
                lookup.get(a.get("owner_id"), ""),
                a.get("due", ""),
                a["status"],
                a.get("cost", 0),
                a.get("result", ""),
            ]
            for a in state["actions"]
        ]
    )
    output = io.BytesIO()
    with ZipFile(output, "w") as archive:
        overrides = "".join(
            f'<Override PartName="/xl/worksheets/sheet{i}.xml" '
            'ContentType="application/vnd.openxmlformats-officedocument.'
            'spreadsheetml.worksheet+xml"/>'
            for i in range(1, 4)
        )
        archive.writestr(
            "[Content_Types].xml",
            '<?xml version="1.0"?>'
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="rels" '
            'ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="xml" ContentType="application/xml"/>'
            '<Override PartName="/xl/workbook.xml" '
            'ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
            + overrides
            + "</Types>",
        )
        archive.writestr(
            "_rels/.rels",
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" '
            'Type="http://schemas.openxmlformats.org/'
            'officeDocument/2006/relationships/officeDocument" '
            'Target="xl/workbook.xml"/></Relationships>',
        )
        archive.writestr(
            "xl/workbook.xml",
            '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>'
            + "".join(
                f'<sheet name="{s[0]}" sheetId="{i}" r:id="rId{i}"/>'
                for i, s in enumerate(sheets, 1)
            )
            + "</sheets></workbook>",
        )
        archive.writestr(
            "xl/_rels/workbook.xml.rels",
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            + "".join(
                f'<Relationship Id="rId{i}" '
                'Type="http://schemas.openxmlformats.org/'
                'officeDocument/2006/relationships/worksheet" '
                f'Target="worksheets/sheet{i}.xml"/>'
                for i in range(1, 4)
            )
            + "</Relationships>",
        )
        for i, ((_, headers), rows) in enumerate(zip(sheets, tables, strict=True), 1):
            xml_rows = []
            for row in [headers, *rows]:
                cells = "".join(
                    f'<c t="inlineStr"><is><t xml:space="preserve">{escape(str(v))}</t></is></c>'
                    for v in row
                )
                xml_rows.append("<row>" + cells + "</row>")
            archive.writestr(
                f"xl/worksheets/sheet{i}.xml",
                '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>'
                + "".join(xml_rows)
                + "</sheetData></worksheet>",
            )
    return output.getvalue()


class WorkspaceHandler(BaseHTTPRequestHandler):
    server_version = "GraphFlowSSP/0.1"

    def log_message(self, fmt, *args):
        logging.info("%s %s", self.address_string(), fmt % args)

    def respond(
        self, value, status=200, headers=None, content_type="application/json; charset=utf-8"
    ):
        if isinstance(value, dict) and "state" in value and "revision" in value and "id" in value:
            viewer = getattr(self, "project_user", None)
            if viewer:
                value = dict(value, access=AccessService(self.store).describe(value["id"], viewer))
            headers = dict(headers or {})
            headers["Set-Cookie"] = f"ssp_project={value['id']}; SameSite=Strict; Path=/" + (
                "; Secure" if os.environ.get("SSP_SECURE_COOKIES") == "1" else ""
            )
        raw = (
            value
            if isinstance(value, bytes)
            else json.dumps(value, ensure_ascii=False, allow_nan=False).encode()
        )
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(raw)))
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        for key, val in (headers or {}).items():
            self.send_header(key, val)
        self.end_headers()
        self.wfile.write(raw)

    def data(self):
        size = int(self.headers.get("Content-Length", 0))
        if not 0 < size <= MAX_UPLOAD * 1.4:
            raise ValidationError("Запрос пуст или превышает лимит 12 МБ")
        try:
            result = json.loads(self.rfile.read(size))
        except (ValueError, UnicodeError) as exc:
            raise ValidationError("Некорректный JSON") from exc
        if not isinstance(result, dict):
            raise ValidationError("Ожидается JSON-объект")
        return result

    def route(self, method):
        path = urlparse(self.path).path
        if path.startswith(("/719/api/", "/719/editor/")):
            from .module719 import proxy

            return proxy(self, method)
        if not path.startswith("/api/ssp/"):
            if method != "GET":
                raise KeyError("Маршрут не найден")
            return self.static(path)
        if method != "GET":
            origin = self.headers.get("Origin")
            if origin and urlparse(origin).netloc != self.headers.get("Host"):
                raise PermissionError("Запрос с другого сайта запрещён")
        cookies = SimpleCookie(self.headers.get("Cookie", ""))
        token = cookies["ssp_session"].value if "ssp_session" in cookies else ""
        local_admin = os.environ.get("SSP_LOCAL_ADMIN_LOGIN") == "1"
        if path == "/api/ssp/auth-config" and method == "GET":
            return self.respond({"local_admin": local_admin})
        if path == "/api/ssp/login" and method == "POST":
            data = self.data()
            session = (
                self.store.local_admin_login()
                if (local_admin and str(data.get("login", "")).strip().casefold() == "админ")
                else self.store.login(
                    str(data.get("email", "")).strip().lower(), str(data.get("password", ""))
                )
            )
            if not session:
                time.sleep(0.3)
                return self.respond({"error": "Неверный email или пароль"}, 401)
            return self.respond(
                self.store.user(session),
                headers={
                    "Set-Cookie": (
                        f"ssp_session={session}; HttpOnly; SameSite=Strict; Path=/; Max-Age=43200"
                        + ("; Secure" if os.environ.get("SSP_SECURE_COOKIES") == "1" else "")
                    )
                },
            )
        user = self.store.user(token)
        if not user:
            return self.respond({"error": "Войдите в рабочее пространство"}, 401)
        if method == "GET" and path in {"/api/ssp/system-status", "/api/ssp/me"}:
            from .health import status

            responses = {"/api/ssp/system-status": status, "/api/ssp/me": lambda: user}
            return self.respond(responses[path]())
        if path == "/api/ssp/logout" and method == "POST":
            self.store.logout(token)
            return self.respond(
                {},
                headers={
                    "Set-Cookie": "ssp_session=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0"
                },
            )
        if path == "/api/ssp/users":
            if user["role"] != "admin":
                raise PermissionError("Требуются права администратора")
            if method == "POST":
                self.store.add_user(self.data())
            return self.respond(self.store.users())
        parts = path.strip("/").split("/")[2:]
        return self.route_workspace(parts, user, method)

    def project_view(self, project_id, user):
        self.project_user = user
        return dict(
            self.store.get(project_id), access=AccessService(self.store).describe(project_id, user)
        )

    def route_workspace(self, parts, user, method):
        if parts == ["projects"]:
            if method == "POST":
                data = self.data()
                project_id = self.store.create(
                    data.get("name", ""),
                    user["name"],
                    user,
                    data.get("engagement_name", ""),
                    data.get("organization_project", ""),
                )
                return self.respond(self.project_view(project_id, user), 201)
            return self.respond(AccessService(self.store).list_projects(user))
        if len(parts) < 2 or parts[0] != "projects":
            raise KeyError("Маршрут не найден")
        project_id = parts[1]
        # Assigned client representatives may accept results with an observer membership.
        user = AccessService(self.store).scope(
            project_id,
            user,
            write=method != "GET" and not self.customer_route(parts),
        )
        if len(parts) == 3 and parts[2] in (
            "consulting",
            "acceptance",
            "organization",
            "implementation",
            "governance",
            "shared719",
        ):
            return self.route_lifecycle(parts[2], project_id, user, method)
        if len(parts) == 3 and parts[2] in ("access", "members", "access-history"):
            return self.route_access(parts[2], project_id, user, method)
        if len(parts) >= 3 and parts[2] == "diagnosis":
            return self.route_diagnosis(parts, project_id, user, method)
        if len(parts) >= 3 and parts[2] == "strategic-choice":
            return self.route_strategy(parts, project_id, user, method)
        if len(parts) >= 3 and parts[2] == "execution":
            return self.route_execution(parts, project_id, user, method)
        project = self.project_view(project_id, user)
        if len(parts) == 2:
            if method == "PUT":
                data = self.data()
                return self.respond(
                    self.store.save(
                        project_id,
                        data.get("revision"),
                        data.get("state"),
                        user,
                        data.get("summary", "Модель обновлена"),
                    )
                )
            return self.respond(project)
        if parts[2] == "objects":
            return self.route_object(parts, user, method, project_id)
        if parts[2] == "processes" and len(parts) == 5 and method == "POST":
            return self.respond(
                ProcessService(self.store).command(
                    project_id, parts[3], parts[4], self.data(), user
                )
            )
        return self.route_action(parts, user, method, project)

    @staticmethod
    def customer_route(parts):
        return len(parts) == 3 and parts[2] in ("acceptance", "governance")

    def route_lifecycle(self, resource, project_id, user, method):
        from .acceptance import AcceptanceService
        from .consulting import ConsultingService
        from .governance import GovernanceService
        from .implementation import ImplementationService
        from .organization import OrganizationService
        from .shared719 import Shared719Service

        service = {
            "consulting": ConsultingService,
            "acceptance": AcceptanceService,
            "organization": OrganizationService,
            "implementation": ImplementationService,
            "governance": GovernanceService,
            "shared719": Shared719Service,
        }[resource](self.store)
        if method not in ("GET", "PUT"):
            raise KeyError("Маршрут не найден")
        if method == "PUT":
            service.command(project_id, user, self.data())
        return self.respond(service.describe(project_id, user))

    def route_diagnosis(self, parts, project_id, user, method):
        from .diagnosis import DiagnosisService

        service = DiagnosisService(self.store)
        if len(parts) == 5 and parts[3] == "history" and method == "GET":
            return self.respond(service.history(project_id, user, int(parts[4])))
        if len(parts) != 3:
            raise KeyError("Маршрут не найден")
        if method == "PUT":
            service.command(project_id, user, self.data())
        elif method != "GET":
            raise KeyError("Маршрут не найден")
        return self.respond(service.describe(project_id, user))

    def route_strategy(self, parts, project_id, user, method):
        from .strategy import StrategyService

        service = StrategyService(self.store)
        if len(parts) == 5 and parts[3] == "history" and method == "GET":
            return self.respond(service.history(project_id, user, int(parts[4])))
        if len(parts) != 3 or method not in ("GET", "PUT"):
            raise KeyError("Маршрут не найден")
        if method == "PUT":
            service.command(project_id, user, self.data())
        return self.respond(service.describe(project_id, user))

    def route_execution(self, parts, project_id, user, method):
        from .execution import ExecutionService

        service = ExecutionService(self.store)
        if len(parts) == 5 and parts[3] == "history" and method == "GET":
            return self.respond(service.history(project_id, user, int(parts[4])))
        if len(parts) == 5 and parts[3] == "reviews" and method == "GET":
            return self.respond(service.snapshot(project_id, user, parts[4]))
        if len(parts) != 3 or method not in ("GET", "PUT"):
            raise KeyError("Маршрут не найден")
        if method == "PUT":
            service.command(project_id, user, self.data())
        return self.respond(service.describe(project_id, user))

    def route_access(self, resource, project_id, user, method):
        service = AccessService(self.store)
        if resource == "access":
            if method == "PUT":
                service.update(project_id, user, self.data())
            elif method != "GET":
                raise KeyError("Маршрут не найден")
            return self.respond(service.describe(project_id, user))
        if resource == "members":
            if method == "PUT":
                service.change_member(project_id, user, self.data())
            elif method != "GET":
                raise KeyError("Маршрут не найден")
            return self.respond(service.members(project_id, user) if method == "GET" else {})
        if method == "GET":
            return self.respond(service.history(project_id, user))
        raise KeyError("Маршрут не найден")

    def route_action(self, parts, user, method, project):
        project_id = project["id"]
        action = parts[2]
        if action == "repository-profile" and method == "POST":
            data = self.data()
            path = ROOT / "data" / "pp719" / "pp719_liion_battery_graphflow.xlsx"
            return self.respond(
                self.store.import_profile(project_id, data.get("revision"), path.read_bytes(), user)
            )
        if action == "approve" and method == "POST":
            data = self.data()
            return self.respond(
                self.store.save(
                    project_id,
                    data.get("revision"),
                    project["state"],
                    user,
                    "Модель согласована",
                    approve=True,
                )
            )
        if action == "history" and method == "GET":
            return self.respond(self.store.history(project_id))
        if action == "restore" and method == "POST":
            data = self.data()
            return self.respond(
                self.store.restore(project_id, data.get("version"), data.get("revision"), user)
            )
        if action == "upload" and method == "POST":
            data = self.data()
            name = str(data.get("name", "")).replace("\\", "/").split("/")[-1][:180]
            try:
                raw = base64.b64decode(data.get("content", ""), validate=True)
            except ValueError as exc:
                raise ValidationError("Некорректный файл") from exc
            if not name or not raw or len(raw) > MAX_UPLOAD:
                raise ValidationError("Файл пуст или превышает 12 МБ")
            text, status = extract(name, raw)
            return self.respond(self.store.upload(project_id, name, raw, text, status, user))
        if action == "files" and len(parts) == 4 and method == "GET":
            file = self.store.file(project_id, parts[3])
            return self.respond(
                file["content"],
                headers={
                    "Content-Disposition": "attachment; filename*=UTF-8''"
                    + __import__("urllib.parse", fromlist=["quote"]).quote(file["name"])
                },
                content_type="application/octet-stream",
            )
        if action == "import" and method == "POST":
            data = self.data()
            if data.get("content"):
                raw = base64.b64decode(data["content"], validate=True)
                if len(raw) > MAX_UPLOAD:
                    raise ValidationError("Размер таблицы превышает 12 МБ")
                data["text"] = table_file(data.get("name", ""), raw)
            if not str(data.get("text", "")).strip():
                raise ValidationError("Таблица пуста")
            state = import_table(project["state"], data["text"], data.get("collection"))
            validate(state)
            return self.respond(
                self.store.save(project_id, data.get("revision"), state, user, "Импорт таблицы")
            )
        if action == "export.xlsx" and method == "GET":
            return self.respond(
                spreadsheet(project["state"]),
                headers={"Content-Disposition": 'attachment; filename="graphflow-ssp.xlsx"'},
                content_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
            )
        if action == "export.json" and method == "GET":
            return self.respond(
                project,
                headers={"Content-Disposition": 'attachment; filename="graphflow-ssp.json"'},
            )
        raise KeyError("Маршрут не найден")

    def route_object(self, parts, user, method, project_id):
        if len(parts) < 5:
            raise KeyError("Укажите тип и идентификатор объекта")
        kind, item_id = parts[3:5]
        service = ObjectService(self.store)
        if len(parts) == 5 and method == "PUT":
            return self.respond(service.save(project_id, kind, item_id, self.data(), user))
        if len(parts) == 6 and parts[5] == "approve" and method == "POST":
            return self.respond(service.approve(project_id, kind, item_id, self.data(), user))
        if len(parts) == 6 and parts[5] == "history" and method == "GET":
            return self.respond(service.history(project_id, kind, item_id))
        if len(parts) == 6 and parts[5] == "related" and method == "GET":
            return self.respond(service.related(project_id, item_id))
        raise KeyError("Маршрут объекта не найден")

    def static(self, path):
        import mimetypes

        target = (self.frontend / unquote(path).lstrip("/")).resolve()
        if not target.is_relative_to(self.frontend.resolve()):
            raise PermissionError("Недопустимый путь")
        if not target.is_file():
            target = self.frontend / "index.html"
        if not target.is_file():
            return self.respond(
                {"error": "Сначала соберите интерфейс: npm run build в frontend"}, 503
            )
        return self.respond(
            target.read_bytes(),
            content_type=mimetypes.guess_type(target)[0] or "application/octet-stream",
        )

    def dispatch(self, method):
        try:
            self.route(method)
        except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
            logging.info("Client disconnected before receiving the response")
        except ConflictError as exc:
            self.respond({"error": str(exc)}, 409)
        except PermissionError as exc:
            self.respond({"error": str(exc)}, 403)
        except KeyError as exc:
            self.respond({"error": str(exc)}, 404)
        except (ValidationError, TypeError, ValueError) as exc:
            self.respond({"error": str(exc)}, 400)
        except Exception:
            logging.exception("SSP request failed")
            self.respond({"error": "Внутренняя ошибка. Данные не сохранены."}, 500)

    def do_GET(self):
        self.dispatch("GET")

    def do_POST(self):
        self.dispatch("POST")

    def do_PUT(self):
        self.dispatch("PUT")

    def do_PATCH(self):
        self.dispatch("PATCH")

    def do_DELETE(self):
        self.dispatch("DELETE")


def handler(store, frontend):
    return type(
        "BoundWorkspaceHandler", (WorkspaceHandler,), {"store": store, "frontend": frontend}
    )


def main():
    parser = argparse.ArgumentParser(description="Локальный сервер Граффлоу ССП")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8091)
    parser.add_argument("--database", default=str(ROOT / ".runtime" / "ssp.sqlite3"))
    args = parser.parse_args()
    password = os.environ.get("SSP_ADMIN_PASSWORD", "Graphflow2026!")
    if (
        args.host not in ("127.0.0.1", "localhost", "::1")
        and os.environ.get("SSP_CONTAINER") != "1"
    ):
        parser.error(
            "Этот сервер предназначен для локального прототипа. "
            "Для публикации настройте production-сервер и HTTPS."
        )
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
    server = ThreadingHTTPServer(
        (args.host, args.port), handler(Store(args.database, password), ROOT / "frontend" / "dist")
    )
    print(f"Граффлоу ССП: http://{args.host}:{args.port}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        server.server_close()


if __name__ == "__main__":
    main()
