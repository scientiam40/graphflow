import hashlib
import io
import json
import logging
from functools import wraps
from pathlib import Path
from uuid import uuid4
from zipfile import BadZipFile, ZipFile

from django.conf import settings
from django.contrib.auth import authenticate, login, logout
from django.core.exceptions import ValidationError
from django.db import transaction
from django.db.models import F, OuterRef, Subquery
from django.http import FileResponse, JsonResponse
from django.utils import timezone
from django.views.decorators.csrf import ensure_csrf_cookie
from docx import Document as WordDocument

from .models import (
    AuditEvent,
    Case,
    CaseGrant,
    Document,
    DocumentVersion,
    LoginAttempt,
    Membership,
    ProcessPlan,
    WorkItem,
)
from .work import enqueue_graph

LOGGER = logging.getLogger(__name__)


class ApiError(Exception):
    def __init__(self, message, status=400):
        self.message, self.status = message, status


def api(*methods, public=False):
    def decorate(fn):
        @wraps(fn)
        def wrapped(request, *args, **kwargs):
            if request.method not in methods:
                return JsonResponse({"error": "Метод не поддерживается."}, status=405)
            if not public and not request.user.is_authenticated:
                return JsonResponse({"error": "Войдите в систему."}, status=401)
            try:
                return fn(request, *args, **kwargs)
            except ApiError as exc:
                return JsonResponse({"error": exc.message}, status=exc.status)
            except (
                ValueError,
                TypeError,
                ValidationError,
                json.JSONDecodeError,
                UnicodeDecodeError,
            ):
                return JsonResponse({"error": "Проверьте формат переданных данных."}, status=400)

        return wrapped

    return decorate


def body(request):
    data = json.loads(request.body or b"{}")
    if not isinstance(data, dict):
        raise ApiError("Ожидается объект.")
    return data


def text(data, name, limit, required=True):
    value = data.get(name, "")
    if not isinstance(value, str):
        raise ApiError("Поле должно содержать текст: " + name)
    value = value.strip()
    if len(value) > limit or (required and not value):
        raise ApiError("Проверьте поле: " + name)
    return value


def grant_for(request, case_id, write=False, coordinator=False):
    grant = (
        CaseGrant.objects.select_related("case__organization")
        .filter(
            case_id=case_id,
            user=request.user,
            case__organization__membership__user=request.user,
        )
        .first()
    )
    if not grant:
        raise ApiError("Дело не найдено.", 404)
    if (write and grant.role == "viewer") or (coordinator and grant.role != "coordinator"):
        raise ApiError("Недостаточно прав.", 403)
    return grant


def case_data(case, role):
    return {
        "id": str(case.id),
        "title": case.title,
        "product": case.product,
        "code": case.code,
        "status": "process" if ProcessPlan.objects.filter(case=case).exists() else case.status,
        "revision": case.revision,
        "organization": case.organization.name,
        "organization_id": str(case.organization_id),
        "role": role,
        "documents_count": case.logical_documents.count(),
        "created_at": case.created_at.isoformat(),
        "updated_at": case.updated_at.isoformat(),
        "assessment": "not_performed",
    }


def doc_data(doc):
    return {
        "id": str(doc.id),
        "document_id": str(doc.document_id) if doc.document_id else None,
        "number": doc.number,
        "current": bool(doc.document_id and doc.document.current_version_id == doc.id),
        "current_version_id": str(doc.document.current_version_id)
        if doc.document_id and doc.document.current_version_id
        else None,
        "versions_count": doc.document.versions.count() if doc.document_id else 1,
        "name": doc.original_name,
        "size": doc.size,
        "sha256": doc.sha256,
        "state": doc.state,
        "created_at": doc.created_at.isoformat(),
    }


@api("GET", public=True)
def health(request):
    return JsonResponse({"status": "ok", "service": "graphflow-719", "stage": "foundation"})


@ensure_csrf_cookie
@api("GET", public=True)
def session(request):
    if not request.user.is_authenticated:
        return JsonResponse({"authenticated": False})
    return JsonResponse(
        {
            "authenticated": True,
            "user_id": request.user.pk,
            "username": getattr(request, "ssp_context", {}).get("name", request.user.username),
            "system_admin": request.user.is_active
            and request.user.is_staff
            and request.user.is_superuser,
            "organizations": [
                {
                    "id": str(m.organization_id),
                    "name": m.organization.name,
                    "can_create": m.can_create,
                    "can_manage": m.can_manage,
                }
                for m in Membership.objects.select_related("organization").filter(
                    user=request.user,
                    **(
                        {"organization_id": request.ssp_organization_id}
                        if hasattr(request, "ssp_organization_id")
                        else {}
                    ),
                )
            ],
        }
    )


@api("POST", public=True)
def login_view(request):
    data = body(request)
    username = text(data, "username", 150)
    password = data.get("password")
    if not isinstance(password, str) or not password or len(password) > 1000:
        raise ApiError("Проверьте пароль.")
    key = hashlib.sha256(
        (request.META.get("REMOTE_ADDR", "") + ":" + username).encode()
    ).hexdigest()
    now = timezone.now()
    with transaction.atomic():
        attempt, _ = LoginAttempt.objects.select_for_update().get_or_create(
            key=key,
            defaults={"window_start": now},
        )
        if (now - attempt.window_start).total_seconds() > 900:
            attempt.count, attempt.window_start = 0, now
        if attempt.count >= 10:
            raise ApiError("Слишком много попыток. Повторите через 15 минут.", 429)
        attempt.count += 1
        attempt.save()
    user = authenticate(request, username=username, password=password)
    if user is None:
        raise ApiError("Неверный логин или пароль.", 401)
    login(request, user)
    LoginAttempt.objects.filter(key=key).delete()
    return JsonResponse({"authenticated": True})


@api("POST")
def logout_view(request):
    logout(request)
    return JsonResponse({"authenticated": False})


@api("GET", "POST")
def cases(request):
    if request.method == "GET":
        grants = (
            CaseGrant.objects.select_related("case__organization")
            .filter(
                user=request.user,
                case__kind="application",
                case__organization__membership__user=request.user,
            )
            .order_by("-case__updated_at")
        )
        if hasattr(request, "ssp_organization_id"):
            grants = grants.filter(case__organization_id=request.ssp_organization_id)
        search = request.GET.get("q", "")[:240]
        if search:
            grants = grants.filter(case__title__icontains=search)
        page = max(1, int(request.GET.get("page", "1")))
        count = grants.count()
        return JsonResponse(
            {
                "items": [case_data(g.case, g.role) for g in grants[(page - 1) * 25 : page * 25]],
                "count": count,
                "page": page,
            }
        )
    data = body(request)
    if hasattr(request, "ssp_organization_id") and str(data.get("organization_id")) != str(
        request.ssp_organization_id
    ):
        raise ApiError("Выберите организацию текущего проекта.", 403)
    membership = Membership.objects.filter(
        organization_id=data.get("organization_id"),
        user=request.user,
        can_create=True,
    ).first()
    if not membership:
        raise ApiError("Нет права создавать дела в этой организации.", 403)
    with transaction.atomic():
        case = Case.objects.create(
            organization=membership.organization,
            title=text(data, "title", 240),
            product=text(data, "product", 240),
            code=text(data, "code", 40, required=False),
        )
        CaseGrant.objects.create(case=case, user=request.user, role="coordinator")
        from .products import bootstrap_item

        bootstrap_item(case)
        AuditEvent.objects.create(case=case, actor=request.user, action="case.created")
        enqueue_graph(case)
    return JsonResponse(case_data(case, "coordinator"), status=201)


@api("GET", "PATCH")
def case_detail(request, case_id):
    grant = grant_for(request, case_id, coordinator=request.method == "PATCH")
    if request.method == "GET":
        return JsonResponse(case_data(grant.case, grant.role))
    data = body(request)
    revision = data.get("revision")
    if type(revision) is not int or revision < 1:
        raise ApiError("Укажите ревизию.")
    values = {
        key: text(data, key, limit, required=(key != "code"))
        for key, limit in [("title", 240), ("product", 240), ("code", 40)]
        if key in data
    }
    if not values:
        raise ApiError("Нет изменений.")
    with transaction.atomic():
        changed = Case.objects.filter(id=case_id, revision=revision).update(
            **values,
            revision=F("revision") + 1,
            updated_at=timezone.now(),
        )
        if not changed:
            raise ApiError("Дело изменено другим пользователем. Обновите данные.", 409)
        AuditEvent.objects.create(
            case=grant.case,
            actor=request.user,
            action="case.updated",
            details={"fields": list(values), "revision": revision + 1},
        )
        grant.case.refresh_from_db()
        enqueue_graph(grant.case)
    return JsonResponse(case_data(grant.case, grant.role))


def validate_file(upload):
    if upload.size == 0 or upload.size > 10 * 1024 * 1024:
        raise ApiError("Размер файла должен быть от 1 байта до 10 МБ.")
    content = upload.read()
    suffix = Path(upload.name).suffix.lower()
    if suffix == ".pdf":
        valid = content.startswith(b"%PDF-")
    elif suffix in {".docx", ".xlsx"}:
        try:
            with ZipFile(io.BytesIO(content)) as archive:
                names = archive.namelist()
                required = "word/document.xml" if suffix == ".docx" else "xl/workbook.xml"
                valid = required in names and "[Content_Types].xml" in names
                valid = (
                    valid
                    and len(names) <= 5000
                    and sum(i.file_size for i in archive.infolist()) <= 100 * 1024 * 1024
                )
        except BadZipFile:
            valid = False
    else:
        valid = False
    if not valid:
        raise ApiError("Поддерживаются PDF, DOCX и XLSX с корректной сигнатурой.")
    return content


@api("GET", "POST")
def documents(request, case_id):
    grant = grant_for(request, case_id, write=request.method == "POST")
    if request.method == "GET":
        page = max(1, int(request.GET.get("page", "1")))
        latest = (
            DocumentVersion.objects.filter(document_id=OuterRef("document_id"))
            .order_by("-number")
            .values("id")[:1]
        )
        rows = (
            grant.case.documents.filter(id=Subquery(latest))
            .select_related("document")
            .order_by("-created_at")
        )
        return JsonResponse(
            {
                "items": [doc_data(d) for d in rows[(page - 1) * 25 : page * 25]],
                "count": rows.count(),
                "page": page,
            }
        )
    upload = request.FILES.get("file")
    if upload is None:
        raise ApiError("Выберите файл.")
    content = validate_file(upload)
    key = uuid4().hex
    directory = settings.MEDIA_ROOT
    directory.mkdir(parents=True, exist_ok=True)
    destination = directory / key
    destination.write_bytes(content)
    try:
        with transaction.atomic():
            # Re-check after reading the upload: the grant may have been revoked.
            grant = grant_for(request, case_id, write=True)
            Case.objects.select_for_update().get(id=case_id)
            logical_id = request.POST.get("document_id")
            if logical_id:
                logical = Document.objects.filter(pk=logical_id, case_id=case_id).first()
                if logical is None:
                    raise ApiError("Документ не найден в этом деле.", 404)
                latest = logical.versions.order_by("-number").first()
                if request.POST.get("expected_version") != str(latest.number):
                    raise ApiError(
                        "Документ уже обновлён. Обновите список и повторите загрузку.", 409
                    )
                number = latest.number + 1
            else:
                logical = Document.objects.create(case_id=case_id)
                number = 1
            doc = DocumentVersion.objects.create(
                document=logical,
                number=number,
                case=grant.case,
                original_name=Path(upload.name).name[:240],
                storage_key=key,
                sha256=hashlib.sha256(content).hexdigest(),
                size=len(content),
                uploaded_by=request.user,
            )
            AuditEvent.objects.create(
                case=grant.case,
                actor=request.user,
                action="document.uploaded",
                details={"document_id": str(doc.id), "name": doc.original_name},
            )
            WorkItem.objects.create(
                case=grant.case, kind="scan", payload={"document_id": str(doc.id)}
            )
            enqueue_graph(grant.case)
    except Exception:
        destination.unlink(missing_ok=True)
        raise
    return JsonResponse(doc_data(doc), status=201)


@api("GET")
def download(request, document_id):
    doc = DocumentVersion.objects.filter(id=document_id).first()
    if not doc:
        raise ApiError("Документ не найден.", 404)
    grant_for(request, doc.case_id)
    if doc.state != "clean":
        raise ApiError("Файл ещё не прошёл проверку безопасности.", 423)
    target = settings.MEDIA_ROOT / doc.storage_key
    if not target.is_file():
        raise ApiError("Файл временно недоступен.", 503)
    AuditEvent.objects.create(
        case=doc.case,
        actor=request.user,
        action="document.downloaded",
        details={"document_id": str(doc.id)},
    )
    return FileResponse(
        target.open("rb"),
        as_attachment=True,
        filename=doc.original_name,
        content_type="application/octet-stream",
    )


@api("GET")
def history(request, case_id):
    grant = grant_for(request, case_id)
    page = max(1, int(request.GET.get("page", "1")))
    rows = grant.case.events.select_related("actor").order_by("-created_at", "-id")
    return JsonResponse(
        {
            "items": [
                {
                    "id": e.id,
                    "action": e.action,
                    "actor": e.actor.get_full_name() or e.actor.username,
                    "details": e.details,
                    "created_at": e.created_at.isoformat(),
                }
                for e in rows[(page - 1) * 50 : page * 50]
            ],
            "count": rows.count(),
            "page": page,
        }
    )


@api("POST")
def inventory(request, case_id):
    grant = grant_for(request, case_id, coordinator=True)
    docs = list(
        DocumentVersion.objects.filter(
            document__case=grant.case, document__current_version_id=F("id")
        ).order_by("created_at")
    )
    if grant.case.logical_documents.filter(current_version__isnull=True).exists():
        raise ApiError(
            "В деле есть документы без проверенной версии. "
            "Дождитесь проверки или загрузите исправление.",
            409,
        )
    document = WordDocument()
    document.add_heading("Опись загруженных документов", 0)
    document.add_paragraph(
        "ЧЕРНОВИК. Внутренний реестр файлов. "
        "Не является утверждённой формой ТПП или подтверждением соответствия ПП №719."
    )
    document.add_paragraph("Дело: " + grant.case.title)
    document.add_paragraph("Продукция: " + grant.case.product)
    document.add_paragraph("Организация: " + grant.case.organization.name)
    table = document.add_table(rows=1, cols=3)
    for cell, value in zip(table.rows[0].cells, ["№", "Документ", "SHA256"], strict=True):
        cell.text = value
    for index, doc in enumerate(docs, start=1):
        row = table.add_row().cells
        for cell, value in zip(row, [str(index), doc.original_name, doc.sha256], strict=True):
            cell.text = value
    stream = io.BytesIO()
    document.save(stream)
    stream.seek(0)
    AuditEvent.objects.create(
        case=grant.case,
        actor=request.user,
        action="inventory.generated",
        details={"document_ids": [str(d.id) for d in docs]},
    )
    return FileResponse(
        stream,
        as_attachment=True,
        filename="inventory-draft.docx",
        content_type="application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    )


def csrf_failure(request, reason=""):
    return JsonResponse(
        {"error": "Сессия обновилась. Обновите страницу и повторите действие."}, status=403
    )


@api("GET")
def case_graph(request, case_id):
    from .case_graph import build_case_graph

    grant = grant_for(request, case_id)
    if grant.case.documents.count() > 500:
        raise ApiError("Граф превышает лимит 500 документов.", 422)
    response = JsonResponse(build_case_graph(grant.case))
    response["Cache-Control"] = "private, no-store"
    return response


@api("GET")
def versions(request, document_id):
    logical = Document.objects.filter(pk=document_id).first()
    if logical is None:
        raise ApiError("Документ не найден.", 404)
    grant_for(request, logical.case_id)
    page = max(1, int(request.GET.get("page", 1)))
    rows = logical.versions.select_related("document").order_by("-number")
    return JsonResponse(
        {
            "count": rows.count(),
            "page": page,
            "items": [doc_data(d) for d in rows[(page - 1) * 25 : page * 25]],
        }
    )
