"""Case-scoped allowlist. Never forward browser credentials or arbitrary paths."""

import base64
import json
import os
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

from django.conf import settings
from django.db import connection, transaction
from django.http import HttpResponse, JsonResponse
from django.views.decorators.csrf import ensure_csrf_cookie

from .models import AuditEvent, Case, GraphPublication, WorkItem
from .views import ApiError, api, grant_for
from .work import enqueue_graph


@api("GET", public=True)
def ready(request):
    try:
        with connection.cursor() as cursor:
            cursor.execute("SELECT 1")
    except Exception:
        return JsonResponse({"ready": False}, status=503)
    return JsonResponse({"ready": True})


@api("GET", "POST")
def sync(request, case_id):
    grant = grant_for(request, case_id, coordinator=request.method == "POST")
    if request.method == "POST":
        with transaction.atomic():
            case = Case.objects.select_for_update().get(pk=case_id)
            if (
                WorkItem.objects.filter(
                    case=case, kind="graph", state__in=["pending", "running"]
                ).count()
                >= 5
            ):
                raise ApiError("Синхронизация уже запланирована.", 409)
            enqueue_graph(case)
            AuditEvent.objects.create(case=case, actor=request.user, action="graph.enqueued")
    publication = GraphPublication.objects.filter(case_id=case_id).first()
    last = WorkItem.objects.filter(case_id=case_id, kind="graph").order_by("-id").first()
    return JsonResponse(
        {
            "published": publication is not None,
            "state": last.state if last else "not_scheduled",
            "published_at": publication.published_at.isoformat() if publication else None,
            "process_revision": getattr(
                getattr(grant.case, "process_plan", None), "revision", None
            ),
            "case_revision": grant.case.revision,
            "editor_url": f"/719/editor/{case_id}/" if publication else None,
        }
    )


@ensure_csrf_cookie
@api("GET")
def editor(request, case_id):
    grant_for(request, case_id)
    if not GraphPublication.objects.filter(case_id=case_id).exists():
        raise ApiError("Дождитесь синхронизации графа.", 409)
    path = Path(settings.GRAPHFLOW_EDITOR_INDEX)
    if not path.is_file():
        raise ApiError("Редактор ещё не собран на этом стенде.", 503)
    response = HttpResponse(path.read_bytes(), content_type="text/html; charset=utf-8")
    response["Cache-Control"] = "private, no-store"
    response["X-Frame-Options"] = "SAMEORIGIN"
    return response


def upstream(path, method, data=None):
    token = base64.b64encode(
        (
            os.environ.get("WORKSPACE_GRAPH_API_USER", "")
            + ":"
            + os.environ.get("WORKSPACE_GRAPH_API_PASSWORD", "")
        ).encode()
    ).decode()
    url = os.environ.get("WORKSPACE_GRAPH_API_URL", "http://127.0.0.1:8090").rstrip("/")
    req = urllib.request.Request(
        url + path,
        data=data,
        method=method,
        headers={"Authorization": "Basic " + token, "Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as response:
            result = json.loads(response.read(8 * 1024 * 1024))
    except urllib.error.HTTPError as exc:
        raise ApiError(
            "Графовый сервис отклонил изменение.", 409 if exc.code == 409 else 502
        ) from None
    except (OSError, ValueError):
        raise ApiError("Графовый сервис временно недоступен.", 503) from None
    return result


def scoped_path(request, endpoint, publication):
    graph_id = "graph:" + publication.graph_id
    notation = request.GET.get("notation", "flow")
    if notation not in {"flow", "use_case", "component", "class"}:
        raise ApiError("Неизвестная нотация.")
    if endpoint in {"api/graph/latest-run", "api/graph/run/case"}:
        return (
            "/api/graph/custom/"
            + urllib.parse.quote(publication.graph_id, safe="")
            + "?"
            + urllib.parse.urlencode({"notation": notation})
        )
    if endpoint not in {
        "api/graph/groups",
        "api/graph/views",
        "api/graph/annotations",
        "api/graph/annotations/batch",
    }:
        raise ApiError("Операция редактора пока недоступна в кабинете.", 403)
    if request.method == "GET":
        if request.GET.get("graph_id") != graph_id:
            raise ApiError("Недостаточно прав.", 403)
    else:
        data = json.loads(request.body or b"{}")
        if not isinstance(data, dict):
            raise ApiError("Ожидается объект.")
        items = data.get("items", []) if endpoint.endswith("/batch") else [data]
        if not isinstance(items, list) or not items or len(items) > 500:
            raise ApiError("Некорректный набор изменений.")
        if any(not isinstance(item, dict) or item.get("graph_id") != graph_id for item in items):
            raise ApiError("Граф обновился. Откройте редактор заново.", 409)
    query = urllib.parse.urlencode({"graph_id": graph_id, "notation": notation})
    return "/" + endpoint + "?" + query


@api("GET", "POST")
def gateway(request, case_id, endpoint):
    grant_for(request, case_id, write=request.method == "POST")
    with transaction.atomic():
        Case.objects.select_for_update().get(pk=case_id)
        publication = GraphPublication.objects.filter(case_id=case_id).first()
        if publication is None:
            raise ApiError("Граф ещё не синхронизирован.", 409)
        if endpoint == "api/search-runs" and request.method == "GET":
            return JsonResponse(
                {
                    "runs": [
                        {
                            "run_id": "case",
                            "query": "Граф дела",
                            "model": "workspace719",
                            "finished_at": publication.published_at.isoformat(),
                            "ranked_count": 0,
                        }
                    ]
                }
            )
        if endpoint == "api/graph/templates" and request.method == "GET":
            return JsonResponse({"templates": []})
        if endpoint == "api/graph/node-occurrences" and request.method == "GET":
            return JsonResponse({"occurrences": []})
        path = scoped_path(request, endpoint, publication)
        if request.method == "POST" and "annotations" in endpoint:
            from .models import ProcessNode

            payload = json.loads(request.body or b"{}")
            changes = payload.get("items", []) if endpoint.endswith("/batch") else [payload]
            protected = {"label", "properties", "createdAt", "endedAt"}
            for change in changes:
                element_id = str(change.get("element_id", ""))
                if (
                    element_id.startswith("process-")
                    and ProcessNode.objects.filter(case_id=case_id, pk=element_id[8:]).exists()
                    and protected.intersection(change.get("payload", {}))
                ):
                    raise ApiError(
                        "Изменяйте рабочие сведения в карточке процесса. В редакторе можно "
                        "менять расположение и оформление.",
                        403,
                    )
        result = upstream(path, request.method, request.body if request.method == "POST" else None)
        if request.method == "POST":
            AuditEvent.objects.create(
                case_id=case_id,
                actor=request.user,
                action="graph.edited",
                details={"endpoint": endpoint},
            )
    response = JsonResponse(result, safe=isinstance(result, dict))
    response["Cache-Control"] = "private, no-store"
    return response
