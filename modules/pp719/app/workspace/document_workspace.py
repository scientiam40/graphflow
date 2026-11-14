"""Document preparation progress and append-only editing history; no legal certification."""

from django.db import transaction
from django.http import JsonResponse

from .form_library import FIELDS, LIBRARY, OPTIONAL_FIELDS
from .models import AuditEvent, Case, FormEdit, GeneratedForm, ProcessFormTemplate, RouteProposal
from .process_engine import serialize
from .views import ApiError, api, body, grant_for


def effective_values(template, defaults, contents, edits, drafts):
    latest_edit = edits[0] if edits else None
    latest_draft = drafts[0] if drafts else None
    latest = max(
        [entry for entry in [latest_edit, latest_draft] if entry],
        key=lambda entry: entry.created_at,
        default=None,
    )
    values = {
        key: contents.get(template.builtin_key, "")
        if key == "document.content"
        else defaults.get(key, "")
        for key in template.placeholders
    }
    if latest:
        values.update({key: value for key, value in latest.values.items() if key in values})
    return values


def overview(case, actor, defaults, contents):
    templates = list(case.form_templates.select_related("version").order_by("created_at"))
    edits = list(FormEdit.objects.filter(template__case=case).order_by("-created_at", "-id"))
    drafts = list(case.generated_forms.select_related("version").order_by("-created_at"))
    proposal = (
        RouteProposal.objects.filter(case=case, state="activated").order_by("-created_at").first()
    )
    specs = proposal.definition.get("stages", []) if proposal else []
    rows = []
    for template in templates:
        versions = [d for d in drafts if d.template_id == template.id]
        changes = [e for e in edits if e.template_id == template.id]
        values = effective_values(template, defaults, contents, changes, versions)
        required_fields = [key for key in template.placeholders if key not in OPTIONAL_FIELDS]
        missing = [key for key in required_fields if not values.get(key, "").strip()]
        latest = versions[0] if versions else None
        changed = bool(
            latest
            and (latest.template_sha256 != template.version.sha256 or latest.values != values)
        )
        prepared = bool(latest and latest.version.state == "clean" and not changed)
        status = (
            "prepared"
            if prepared
            else "outdated"
            if changed
            else "blocked"
            if latest and latest.version.state == "infected"
            else "scanning"
            if latest and latest.version.state != "clean"
            else "editing"
            if changes
            else "missing"
        )
        rows.append(
            {
                "id": str(template.id),
                "title": template.title,
                "builtin_key": template.builtin_key,
                "required": template.builtin_key != "response-v1",
                "stages": [s["title"] for s in specs if template.builtin_key in s.get("forms", [])],
                "status": status,
                "prepared": prepared,
                "fields_total": len(required_fields),
                "fields_filled": len(required_fields) - len(missing),
                "missing": [FIELDS.get(key, key) for key in missing],
                "versions_count": len(versions),
                "values": values,
            }
        )
    for key, (title, fields) in LIBRARY.items():
        if not any(row["builtin_key"] == key for row in rows):
            rows.append(
                {
                    "id": None,
                    "title": title,
                    "builtin_key": key,
                    "required": key != "response-v1",
                    "stages": [],
                    "status": "no_template",
                    "prepared": False,
                    "fields_total": len([f for f in fields if f not in OPTIONAL_FIELDS]),
                    "fields_filled": 0,
                    "missing": ["Рабочий шаблон ещё не добавлен"],
                    "versions_count": 0,
                    "values": {},
                }
            )
    workflow = serialize(case)
    tasks = [
        n
        for n in workflow["nodes"]
        if n["kind"] != "stage"
        and n["required"]
        and n["phase"] == "prepare"
        and n["state"] != "skipped"
    ]
    stages = [
        n
        for n in workflow["nodes"]
        if n["kind"] == "stage"
        and n["required"]
        and n["phase"] == "prepare"
        and n["state"] != "skipped"
    ]
    required = [row for row in rows if row["required"]]
    filled = sum(row["fields_filled"] for row in required)
    fields_total = sum(row["fields_total"] for row in required)
    prepared = sum(row["prepared"] for row in required)
    done = sum(n["state"] == "done" for n in tasks)
    ready = bool(workflow["summary"]["ready"] and prepared == len(required))
    percent = round(
        50 * done / max(len(tasks), 1)
        + 40 * prepared / max(len(required), 1)
        + 10 * filled / max(fields_total, 1)
    )
    materials = []
    for stage in stages:
        spec = next((s for s in specs if s["title"] == stage["title"]), {})
        evidence = {
            entry["version_id"]: entry
            for node in workflow["nodes"]
            if node["id"] == stage["id"] or node["parent_id"] == stage["id"]
            for entry in node["evidence"]
        }
        materials.append(
            {
                "id": stage["id"],
                "title": stage["title"],
                "expected": spec.get("inputs", []) or [stage["description"] or stage["title"]],
                "evidence": list(evidence.values()),
                "state": stage["state_label"],
            }
        )
    excluded = {t.version.document_id for t in templates}
    excluded.update(d.version.document_id for d in drafts)
    from .models import DocumentVersion

    template_versions = set()
    for event in case.events.filter(
        action__in=["process.form_template_created", "process.form_template_replaced"]
    ):
        for key in ["version_id", "previous_version_id"]:
            if event.details.get(key):
                template_versions.add(event.details[key])
    excluded.update(
        DocumentVersion.objects.filter(case=case, pk__in=template_versions).values_list(
            "document_id", flat=True
        )
    )
    uploaded = (
        case.documents.exclude(document_id__in=excluded).values("document_id").distinct().count()
    )
    return {
        "checklist": rows,
        "materials": materials,
        "dashboard": {
            "percent": 100 if ready else min(99, percent),
            "tasks_done": done,
            "tasks_total": len(tasks),
            "stages_done": sum(n["state"] == "done" for n in stages),
            "stages_total": len(stages),
            "documents_done": prepared,
            "documents_total": len(required),
            "uploaded": uploaded,
            "fields_filled": filled,
            "fields_total": fields_total,
            "fields_missing": fields_total - filled,
            "route_confirmed": bool(workflow["plan"] and workflow["plan"]["confirmed"]),
            "ready": ready,
        },
    }


def preview_template(template):
    from .process_forms import paragraphs, read_template

    if template.version.state != "clean":
        return ""
    try:
        return "\n".join(p.text for p in paragraphs(read_template(template.version)))[:200000]
    except ApiError:
        return "Предпросмотр недоступен. Попробуйте скачать исходный файл."


@api("GET", "POST")
def workspace(request, case_id, template_id):
    from .models import DocumentVersion
    from .process_forms import (
        PLACEHOLDER,
        content_defaults,
        draft_data,
        form_defaults,
        paragraphs,
        read_template,
    )

    grant_for(request, case_id, write=request.method == "POST")
    if request.method == "POST":
        data = body(request)
        with transaction.atomic():
            case = Case.objects.select_for_update().get(pk=case_id)
            grant_for(request, case_id, write=True)
            template = (
                ProcessFormTemplate.objects.select_related("version")
                .filter(case=case, pk=template_id)
                .first()
            )
            if not template:
                raise ApiError("Документ не найден.", 404)
            if data.get("template_version_id") != str(template.version_id):
                raise ApiError("Шаблон изменён. Обновите документ перед сохранением.", 409)
            if data.get("action") == "template.replace":
                grant_for(request, case_id, coordinator=True)
                version = DocumentVersion.objects.filter(
                    case=case, pk=data.get("version_id"), state="clean"
                ).first()
                if not version:
                    raise ApiError("Выберите проверенный DOCX из этого дела.", 404)
                word = read_template(version)
                fields = sorted(
                    {m.group(1) for p in paragraphs(word) for m in PLACEHOLDER.finditer(p.text)}
                )
                if not fields or len(fields) > 80:
                    raise ApiError("В шаблоне должно быть от 1 до 80 полей {{имя.поля}}.")
                old_version = str(template.version_id)
                template.version, template.placeholders = version, fields
                template.save(update_fields=["version", "placeholders"])
                AuditEvent.objects.create(
                    case=case,
                    actor=request.user,
                    action="process.form_template_replaced",
                    details={
                        "template_id": str(template.id),
                        "previous_version_id": old_version,
                        "version_id": str(version.id),
                    },
                )
            elif data.get("action") == "edit.save":
                previous = FormEdit.objects.filter(template=template).order_by("-number").first()
                number = previous.number if previous else 0
                if data.get("expected_edit") != number:
                    raise ApiError(
                        "Документ уже отредактирован. Обновите его, чтобы не потерять изменения.",
                        409,
                    )
                values = data.get("values")
                if (
                    not isinstance(values, dict)
                    or set(values) != set(template.placeholders)
                    or any(
                        not isinstance(value, str)
                        or len(value) > (120000 if key == "document.content" else 6000)
                        for key, value in values.items()
                    )
                ):
                    raise ApiError("Проверьте поля документа и их длину.")
                edit = FormEdit.objects.create(
                    template=template,
                    number=number + 1,
                    values=values,
                    template_sha256=template.version.sha256,
                    created_by=request.user,
                )
                AuditEvent.objects.create(
                    case=case,
                    actor=request.user,
                    action="process.form_edited",
                    details={"template_id": str(template.id), "edit_number": edit.number},
                )
            else:
                raise ApiError("Неизвестное действие.")
            case.revision += 1
            case.save(update_fields=["revision", "updated_at"])
            from .work import enqueue_graph

            enqueue_graph(case)
    case = Case.objects.select_related("organization").get(pk=case_id)
    template = (
        ProcessFormTemplate.objects.select_related("version", "created_by")
        .filter(case=case, pk=template_id)
        .first()
    )
    if not template:
        raise ApiError("Документ не найден.", 404)
    edits = list(
        FormEdit.objects.filter(template=template).select_related("created_by").order_by("-number")
    )
    drafts = list(
        GeneratedForm.objects.filter(template=template)
        .select_related("template", "version", "created_by")
        .order_by("-created_at")
    )
    unique = {}
    events = (
        AuditEvent.objects.filter(
            case=case,
            action__in=["process.form_template_created", "process.form_template_replaced"],
        )
        .select_related("actor")
        .order_by("created_at", "id")
    )
    for event in events:
        if event.details.get("template_id") != str(template.id):
            continue
        previous = event.details.get("previous_version_id")
        if previous and previous not in unique:
            unique[previous] = {
                "version_id": previous,
                "created_at": template.created_at.isoformat(),
                "author": template.created_by.username,
            }
        key = event.details["version_id"]
        unique.setdefault(
            key,
            {
                "version_id": key,
                "created_at": event.created_at.isoformat(),
                "author": event.actor.username,
            },
        )
    unique.setdefault(
        str(template.version_id),
        {
            "version_id": str(template.version_id),
            "created_at": template.created_at.isoformat(),
            "author": template.created_by.username,
        },
    )
    versions = {str(v.id): v for v in DocumentVersion.objects.filter(case=case, pk__in=unique)}
    return JsonResponse(
        {
            "revision": case.revision,
            "values": effective_values(
                template, form_defaults(case, request.user), content_defaults(case), edits, drafts
            ),
            "template_text": preview_template(template),
            "edit_number": edits[0].number if edits else 0,
            "edits": [
                {
                    "number": edit.number,
                    "values": edit.values,
                    "created_at": edit.created_at.isoformat(),
                    "author": edit.created_by.username,
                    "template_sha256": edit.template_sha256,
                }
                for edit in edits
            ],
            "drafts": [draft_data(draft) for draft in drafts],
            "templates": [
                {
                    **entry,
                    "name": versions[key].original_name,
                    "state": versions[key].state,
                    "current": key == str(template.version_id),
                    "download_url": f"/719/api/documents/{key}/download",
                }
                for key, entry in unique.items()
                if key in versions
            ],
        }
    )
