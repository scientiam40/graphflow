"""Prepare stage projects from reviewed data; missing facts stay visible, never invented."""

import uuid

from django.contrib.auth import get_user_model
from django.db import transaction
from django.http import JsonResponse

from .form_library import FIELDS, OPTIONAL_FIELDS, install_library
from .models import Case, ProcessFormTemplate, RouteProposal, WorkItem
from .process_forms import content_defaults, form_defaults, save_generated
from .views import ApiError, api, body, grant_for


def install_job(item):
    paths = []
    try:
        with transaction.atomic():
            locked = WorkItem.objects.select_for_update().get(pk=item.pk)
            if locked.state != "running" or locked.lease_token != item.lease_token:
                return
            case = Case.objects.select_for_update().get(pk=item.case_id)
            actor = get_user_model().objects.get(pk=item.payload["actor_id"])
            install_library(case, actor, paths)
            locked.state, locked.last_error = "done", ""
            locked.save()
    except Exception:
        for path in paths:
            path.unlink(missing_ok=True)
        raise


@api("POST")
def prepare_stage(request, case_id):
    grant = grant_for(request, case_id, write=True)
    data = body(request)
    stage = grant.case.process_nodes.filter(pk=data.get("stage_id"), kind="stage").first()
    proposal = (
        RouteProposal.objects.filter(case=grant.case, state="activated")
        .order_by("-created_at")
        .first()
    )
    if not stage or not proposal:
        raise ApiError("Выберите этап согласованного маршрута.", 404)
    spec = next((s for s in proposal.definition["stages"] if s["title"] == stage.title), None)
    if spec is None:
        raise ApiError("Этап переименован. Выберите шаблоны во вкладке подготовки документов.", 409)
    created, missing = 0, []
    for key in spec["forms"]:
        case = Case.objects.get(pk=case_id)
        template = (
            ProcessFormTemplate.objects.filter(case=case, builtin_key=key)
            .select_related("version")
            .first()
        )
        if not template or template.version.state != "clean":
            missing.append("Дождитесь проверки рабочих шаблонов")
            continue
        defaults = form_defaults(case, request.user)
        content = content_defaults(case).get(key, "")
        values = {
            k: content if k == "document.content" else defaults.get(k, "")
            for k in template.placeholders
        }
        absent = [
            FIELDS.get(k, k)
            for k, value in values.items()
            if not value.strip() and k not in OPTIONAL_FIELDS
        ]
        if absent:
            missing.extend(absent)
            continue
        save_generated(
            request,
            case_id,
            template.id,
            {
                "request_id": str(uuid.uuid4()),
                "revision": case.revision,
                "values": values,
            },
        )
        created += 1
    return JsonResponse({"created": created, "missing": sorted(set(missing))})
