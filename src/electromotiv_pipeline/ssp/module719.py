"""Project-scoped gateway: the browser uses the existing SSP session."""

import base64
import hashlib
import hmac
import json
import os
import time
import urllib.error
import urllib.request
from http.cookies import SimpleCookie
from urllib.parse import urlparse

from .access import AccessService
from .domain import ValidationError


def proxy(handler, method):
    secret = os.environ.get("SSP_719_BRIDGE_SECRET", "")
    if len(secret) < 32:
        return handler.respond({"error": "Модуль 719 не подключён"}, 503)
    cookies = SimpleCookie(handler.headers.get("Cookie", ""))
    token = cookies["ssp_session"].value if "ssp_session" in cookies else ""
    user = handler.store.user(token)
    if not user:
        return handler.respond({"error": "Войдите в Граффлоу"}, 401)
    project_id = handler.headers.get("X-Graphflow-Project") or (
        cookies["ssp_project"].value if "ssp_project" in cookies else ""
    )
    scoped = AccessService(handler.store).scope(project_id, user, write=method != "GET")
    path = handler.path.removeprefix("/719")
    if not urlparse(path).path.startswith(("/api/", "/editor/")):
        raise KeyError("Маршрут модуля не найден")
    origin = handler.headers.get("Origin")
    if method != "GET" and origin and urlparse(origin).netloc != handler.headers.get("Host"):
        raise PermissionError("Запрос с другого сайта запрещён")
    size = int(handler.headers.get("Content-Length", 0))
    if size < 0 or size > 12 * 1024 * 1024:
        raise ValidationError("Размер запроса превышает 12 МБ")
    project = handler.store.get(project_id)
    identity = AccessService(handler.store).describe(project_id, user)["company_id"]
    context = dict(
        actor=user["id"],
        name=user["name"],
        project=project_id,
        company_id=identity,
        company=project["state"]["company"]["name"],
        role=scoped["role"],
        method=method,
        path=path,
        timestamp=int(time.time()),
    )
    encoded = base64.urlsafe_b64encode(json.dumps(context).encode()).decode()
    signature = hmac.new(secret.encode(), encoded.encode(), hashlib.sha256).hexdigest()
    headers = {
        "X-Graphflow-Context": encoded,
        "X-Graphflow-Signature": signature,
        "Content-Type": handler.headers.get("Content-Type", "application/json"),
        "Cookie": handler.headers.get("Cookie", ""),
        "X-CSRFToken": handler.headers.get("X-CSRFToken", ""),
        "Host": "backend",
        "X-Forwarded-Proto": "https" if os.environ.get("SSP_SECURE_COOKIES") == "1" else "http",
    }
    for key in ("Origin", "Referer"):
        if handler.headers.get(key):
            headers[key] = handler.headers[key]
    upstream = os.environ.get("SSP_719_URL", "http://127.0.0.1:8000").rstrip("/")
    request = urllib.request.Request(
        upstream + path,
        method=method,
        data=handler.rfile.read(size) if size else None,
        headers=headers,
    )
    try:
        response = urllib.request.urlopen(request, timeout=120)
    except urllib.error.HTTPError as exc:
        response = exc
    except OSError:
        return handler.respond({"error": "Модуль 719 временно недоступен"}, 503)
    with response:
        forwarded = {
            key: response.headers[key]
            for key in ("Set-Cookie", "Content-Disposition")
            if response.headers.get(key)
        }
        return handler.respond(
            response.read(64 * 1024 * 1024),
            response.status,
            forwarded,
            response.headers.get("Content-Type", "application/json"),
        )
