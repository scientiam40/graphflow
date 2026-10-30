"""Case-private DOCX templates. No executable template expressions or external fetches."""

import hashlib
import io
import json
import re
from uuid import UUID

from django.conf import settings
from django.db import transaction
from django.db.models import F
from django.http import FileResponse, JsonResponse
from django.utils import timezone
from docx import Document as WordDocument

from .form_library import FIELDS, LIBRARY, OPTIONAL_FIELDS, install_library, store_document
from .models import (
    AuditEvent,
    Case,
    DocumentVersion,
    GeneratedForm,
    ProcessFormTemplate,
    ProcessPlan,
)
from .views import ApiError, api, body, grant_for, text
from .work import enqueue_graph

PLACEHOLDER = re.compile(r"{{\s*([a-zA-Z][a-zA-Z0-9_.]{0,79})\s*}}")


def form_defaults(case, actor):
    items = list(case.items.select_related("model__product").prefetch_related("sites"))
    plan = ProcessPlan.objects.filter(case=case).first()
    defaults = {
        "case.title": case.title,
        "organization.name": case.organization.name,
        "product.name": "; ".join(dict.fromkeys(i.model.product.name for i in items))
        or case.product,
        "product.code": "; ".join(dict.fromkeys(i.code for i in items if i.code)) or case.code,
        "product.models": "; ".join(i.model.designation for i in items if i.model.designation),
        "product.purpose": "; ".join(
            dict.fromkeys(i.model.product.purpose for i in items if i.model.product.purpose)
        ),
        "product.sites": "; ".join(
            sorted({s.name + ": " + s.address for i in items for s in i.sites.all()})
        ),
        "route.basis": plan.basis if plan else "",
        "document.date": timezone.localdate().strftime("%d.%m.%Y"),
        "document.author": actor.get_full_name() or actor.username,
    }
    from .company_documents import confirmed_facts
    from .models import CompanyProfile

    profile = CompanyProfile.objects.filter(organization=case.organization).first()
    for key in ["inn", "ogrn", "address"]:
        defaults["organization." + key] = getattr(profile, key, "")
    for fact in confirmed_facts(case):
        if not defaults.get(fact.key):
            defaults[fact.key] = fact.value
    return defaults


def content_defaults(case):
    from .process_engine import serialize

    workflow = serialize(case)
    matrix = (
        "\n".join(
            n["title"]
            + "\nОснование: "
            + (n["basis"] or "Не указано")
            + "\nПодтверждения: "
            + ("; ".join(e["name"] + " / " + e["locator"] for e in n["evidence"]) or "Отсутствуют")
            + "\nОтветственный: "
            + (n["assignee"] or "Не назначен")
            + "; состояние: "
            + n["state_label"]
            for n in workflow["nodes"]
            if n["kind"] == "requirement"
        )
        or "Требования не определены. Необходимо подтвердить состав применимых требований."
    )
    inventory = (
        "\n".join(
            f"{i}. {v.original_name}; версия {v.number}; проверка файла: {v.state}"
            for i, v in enumerate(
                case.documents.select_related("document")
                .filter(document__current_version_id=F("id"))
                .order_by("created_at"),
                1,
            )
        )
        or "Подтверждающие документы отсутствуют."
    )
    return {"requirements-v1": matrix, "checklist-v1": inventory}


def draft_data(draft):
    return {
        "id": str(draft.id),
        "template_id": str(draft.template_id),
        "number": draft.version.number,
        "values": draft.values,
        "title": draft.template.title,
        "version_id": str(draft.version_id),
        "state": draft.version.state,
        "created_at": draft.created_at.isoformat(),
        "source_revision": draft.source_revision,
        "template_sha256": draft.template_sha256,
        "sha256": draft.version.sha256,
        "author": draft.created_by.username,
        "download_url": f"/719/api/documents/{draft.version_id}/download",
    }


def paragraphs(document):
    # Include headers, footers and nested tables while preserving paragraph runs.
    from docx.text.paragraph import Paragraph

    for part in [
        document.part,
        *[
            p
            for p in document.part.package.parts
            if p.partname.startswith(("/word/header", "/word/footer"))
        ],
    ]:
        element = getattr(part, "element", None)
        if element is not None:
            for p in element.iter(
                "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}p"
            ):
                yield Paragraph(p, document)


def read_template(version):
    if version.state != "clean" or not version.original_name.lower().endswith(".docx"):
        raise ApiError("Нужен проверенный DOCX-файл.")
    path = settings.MEDIA_ROOT / version.storage_key
    if not path.is_file():
        raise ApiError("Файл шаблона недоступен.", 503)
    content = path.read_bytes()
    if hashlib.sha256(content).hexdigest() != version.sha256:
        raise ApiError("Контрольная сумма шаблона не совпала.", 409)
    try:
        return WordDocument(io.BytesIO(content))
    except Exception:
        raise ApiError("Не удалось прочитать структуру DOCX.", 400) from None


@api("GET", "POST")
def templates(request, case_id):
    grant = grant_for(request, case_id, coordinator=request.method == "POST")
    if request.method == "POST":
        data = body(request)
        if data.get("action") == "library.install":
            paths = []
            try:
                with transaction.atomic():
                    case = Case.objects.select_for_update().get(pk=case_id)
                    grant_for(request, case_id, coordinator=True)
                    existing = ProcessFormTemplate.objects.filter(case=case)
                    missing = set(LIBRARY) - set(existing.values_list("builtin_key", flat=True))
                    if existing.count() + len(missing) > 50:
                        raise ApiError("Недостаточно места для библиотеки шаблонов.", 409)
                    install_library(case, request.user, paths)
                    enqueue_graph(case)
            except Exception:
                for path in paths:
                    path.unlink(missing_ok=True)
                raise
            return JsonResponse({"installed": True})
        with transaction.atomic():
            Case.objects.select_for_update().get(pk=case_id)
            grant_for(request, case_id, coordinator=True)
            version = DocumentVersion.objects.filter(
                case_id=case_id, pk=data.get("version_id"), state="clean"
            ).first()
            if version is None:
                raise ApiError("Шаблон не найден в деле.", 404)
            document = read_template(version)
            variables = sorted(
                {
                    match.group(1)
                    for p in paragraphs(document)
                    for match in PLACEHOLDER.finditer(p.text)
                }
            )
            if not variables or len(variables) > 80:
                raise ApiError(
                    "Добавьте от 1 до 80 полей вида {{product.name}} в текст или таблицы DOCX."
                )
            title = text(data, "title", 240)
            existing = ProcessFormTemplate.objects.filter(
                case_id=case_id, title=title, version=version
            ).first()
            if not existing:
                if ProcessFormTemplate.objects.filter(case_id=case_id).count() >= 50:
                    raise ApiError("Лимит: 50 шаблонов в деле.", 409)
                template = ProcessFormTemplate.objects.create(
                    case_id=case_id,
                    title=title,
                    version=version,
                    placeholders=variables,
                    created_by=request.user,
                )
                AuditEvent.objects.create(
                    case_id=case_id,
                    actor=request.user,
                    action="process.form_template_created",
                    details={"template_id": str(template.id), "version_id": str(version.id)},
                )
    from .document_workspace import overview

    defaults = form_defaults(grant.case, request.user)
    contents = content_defaults(grant.case)
    return JsonResponse(
        {
            **overview(grant.case, request.user, defaults, contents),
            "defaults": defaults,
            "content_defaults": contents,
            "revision": grant.case.revision,
            "field_labels": FIELDS,
            "optional_fields": sorted(OPTIONAL_FIELDS),
            "drafts": [
                draft_data(d)
                for d in GeneratedForm.objects.filter(case_id=case_id)
                .select_related("template", "version", "created_by")
                .order_by("-created_at")[:50]
            ],
            "items": [
                {
                    "id": str(t.id),
                    "title": t.title,
                    "placeholders": t.placeholders,
                    "version_id": str(t.version_id),
                    "state": t.version.state,
                    "builtin_key": t.builtin_key,
                }
                for t in ProcessFormTemplate.objects.filter(case_id=case_id)
                .select_related("version")
                .order_by("created_at")
            ],
        }
    )


def replace(paragraph, values):
    matches = list(PLACEHOLDER.finditer(paragraph.text))
    for match in reversed(matches):
        start, end = match.span()
        offset = 0
        locations = []
        for run in paragraph.runs:
            locations.append((run, offset, offset + len(run.text)))
            offset += len(run.text)
        first = True
        for run, left, right in locations:
            if right <= start or left >= end:
                continue
            before = run.text[: max(0, start - left)]
            after = run.text[max(0, end - left) :] if end < right else ""
            run.text = before + (values[match.group(1)] if first else "") + after
            first = False


@api("POST")
def generate(request, case_id, template_id):
    grant = grant_for(request, case_id, write=True)
    data = body(request)
    if data.get("save") is True:
        return save_generated(request, case_id, template_id, data)
    template = (
        ProcessFormTemplate.objects.select_related("version")
        .filter(case_id=case_id, pk=template_id)
        .first()
    )
    if template is None:
        raise ApiError("Шаблон не найден.", 404)
    values = data.get("values")
    if not isinstance(values, dict) or set(values) != set(template.placeholders):
        raise ApiError("Заполните все поля выбранного шаблона.")
    if any(
        not isinstance(v, str) or len(v) > 6000 or (not v.strip() and k not in OPTIONAL_FIELDS)
        for k, v in values.items()
    ):
        raise ApiError("Каждое поле должно содержать от 1 до 6000 символов.")
    document = read_template(template.version)
    parts = list(paragraphs(document))
    expanded = sum(
        len(p.text) + sum(len(values[m.group(1)]) for m in PLACEHOLDER.finditer(p.text))
        for p in parts
    )
    if expanded > 2_000_000:
        raise ApiError("Слишком большой результат подстановки.", 413)
    for paragraph in parts:
        replace(paragraph, values)
    if any(PLACEHOLDER.search(p.text) for p in parts):
        raise ApiError(
            "В шаблоне есть неподдерживаемое расположение полей. "
            "Используйте обычный текст и таблицы."
        )
    stream = io.BytesIO()
    document.save(stream)
    stream.seek(0)
    AuditEvent.objects.create(
        case=grant.case,
        actor=request.user,
        action="process.form_generated",
        details={
            "template_id": str(template.id),
            "source_version_id": str(template.version_id),
            "values": values,
            "document_sha256": hashlib.sha256(stream.getvalue()).hexdigest(),
            "values_sha256": hashlib.sha256(
                json.dumps(values, sort_keys=True, ensure_ascii=False).encode()
            ).hexdigest(),
        },
    )
    return FileResponse(
        stream, as_attachment=True, filename="form-draft-" + str(template.id) + ".docx"
    )


def save_generated(request, case_id, template_id, data):
    from .company_documents import fact_snapshot

    paths = []
    try:
        request_id = UUID(str(data.get("request_id", "")))
        with transaction.atomic():
            case = Case.objects.select_for_update().select_related("organization").get(pk=case_id)
            grant_for(request, case_id, write=True)
            existing = (
                GeneratedForm.objects.filter(case=case, request_id=request_id)
                .select_related("template", "version", "created_by")
                .first()
            )
            if existing:
                if str(existing.template_id) != str(template_id) or existing.values != data.get(
                    "values"
                ):
                    raise ApiError(
                        "Идентификатор запроса уже использован для другого документа.", 409
                    )
                return JsonResponse(draft_data(existing))
            if data.get("revision") != case.revision:
                raise ApiError(
                    "Сведения дела изменились. Обновите поля документа и повторите формирование.",
                    409,
                )
            template = (
                ProcessFormTemplate.objects.select_related("version")
                .filter(case=case, pk=template_id)
                .first()
            )
            if template is None:
                raise ApiError("Шаблон не найден.", 404)
            if data.get("template_version_id") and data["template_version_id"] != str(
                template.version_id
            ):
                raise ApiError("Шаблон изменён. Откройте актуальную редакцию документа.", 409)
            values = data.get("values")
            if not isinstance(values, dict) or set(values) != set(template.placeholders):
                raise ApiError("Заполните все поля выбранного шаблона.")
            if any(
                not isinstance(v, str)
                or (not v.strip() and k not in OPTIONAL_FIELDS)
                or len(v) > (120000 if k == "document.content" else 6000)
                for k, v in values.items()
            ):
                raise ApiError("Проверьте заполнение и длину полей документа.")
            document = read_template(template.version)
            parts = list(paragraphs(document))
            expanded = sum(
                len(p.text) + sum(len(values[m.group(1)]) for m in PLACEHOLDER.finditer(p.text))
                for p in parts
            )
            if expanded > 2_000_000:
                raise ApiError("Слишком большой результат подстановки.", 413)
            for paragraph in parts:
                replace(paragraph, values)
            if any(PLACEHOLDER.search(p.text) for p in parts):
                raise ApiError("Проверьте расположение полей шаблона.")
            stream = io.BytesIO()
            document.save(stream)
            previous = (
                GeneratedForm.objects.filter(case=case, template=template)
                .select_related("version__document")
                .order_by("-created_at")
                .first()
            )
            version = store_document(
                case,
                request.user,
                template.title + " — проект.docx",
                stream.getvalue(),
                paths,
                document=previous.version.document if previous else None,
            )
            draft = GeneratedForm.objects.create(
                case=case,
                template=template,
                version=version,
                request_id=request_id,
                values=values,
                source_revision=case.revision,
                source_snapshot={
                    "defaults": form_defaults(case, request.user),
                    "content": content_defaults(case),
                    "company_facts": fact_snapshot(case),
                },
                template_sha256=template.version.sha256,
                created_by=request.user,
            )
            AuditEvent.objects.create(
                case=case,
                actor=request.user,
                action="process.form_saved",
                details={
                    "draft_id": str(draft.id),
                    "template_id": str(template.id),
                    "source_version_id": str(template.version_id),
                    "version_id": str(version.id),
                    "source_revision": case.revision,
                    "document_sha256": version.sha256,
                },
            )
            case.revision += 1
            case.save(update_fields=["revision", "updated_at"])
            enqueue_graph(case)
            return JsonResponse(draft_data(draft), status=201)
    except Exception:
        for path in paths:
            path.unlink(missing_ok=True)
        raise
