"""Explicitly shared company sources and human-confirmed facts with provenance."""

import hashlib
import io
import re
from pathlib import Path

from django.conf import settings
from django.db import transaction
from django.db.models import Q
from django.http import FileResponse, JsonResponse
from django.utils import timezone
from docx import Document as Word

from .form_library import store_document
from .models import (
    AuditEvent,
    Case,
    CompanyDocument,
    CompanyFact,
    CompanyProfile,
    DocumentApproval,
    GeneratedForm,
    OrganizationEvent,
    Product,
    WorkItem,
)
from .onboarding import membership_for
from .views import ApiError, api, body, grant_for, text, validate_file
from .work import enqueue_graph

FACT_LABELS = {
    "organization.inn": "ИНН",
    "organization.ogrn": "ОГРН",
    "organization.address": "Адрес компании",
    "product.name": "Наименование продукции",
    "product.models": "Модели и исполнения",
    "product.purpose": "Назначение продукции",
    "product.code": "ОКПД2",
    "product.sites": "Производственные площадки",
}


def library_case(organization):
    profile, _ = CompanyProfile.objects.get_or_create(organization=organization)
    profile = CompanyProfile.objects.select_for_update().get(pk=profile.pk)
    if not profile.library_case_id:
        profile.library_case = Case.objects.create(
            organization=organization,
            kind="company",
            title="Документы компании",
            product="Общие сведения",
        )
        profile.save(update_fields=["library_case"])
    return profile.library_case


@api("GET", "POST")
def documents(request, organization_id):
    membership = membership_for(request, organization_id)
    if request.method == "POST":
        if not (membership.can_create or membership.can_manage):
            raise ApiError("Загрузку выполняет сотрудник с правом создавать дела.", 403)
        upload = request.FILES.get("file")
        if not upload:
            raise ApiError("Выберите файл.")
        content = validate_file(upload)
        paths = []
        try:
            with transaction.atomic():
                case = library_case(membership.organization)
                product = None
                if request.POST.get("product_id"):
                    product = (
                        Product.objects.filter(
                            pk=request.POST["product_id"],
                            organization=membership.organization,
                            models__caseitem__case__grants__user=request.user,
                        )
                        .distinct()
                        .first()
                    )
                    if not product:
                        raise ApiError("Продукция недоступна.", 404)
                version = store_document(case, request.user, Path(upload.name).name, content, paths)
                CompanyDocument.objects.create(
                    organization=membership.organization, version=version, product=product
                )
                OrganizationEvent.objects.create(
                    organization=membership.organization,
                    actor=request.user,
                    action="company.document_uploaded",
                    details={"version_id": str(version.id)},
                )
        except Exception:
            for path in paths:
                path.unlink(missing_ok=True)
            raise
    rows = (
        CompanyDocument.objects.filter(organization=membership.organization)
        .select_related("version", "product")
        .order_by("-created_at")
    )
    page = max(1, int(request.GET.get("page", "1")))
    total_count = rows.count()
    query = request.GET.get("q", "")[:200]
    if query:
        rows = rows.filter(version__original_name__icontains=query)
    return JsonResponse(
        {
            "items": [document_data(d) for d in rows[(page - 1) * 25 : page * 25]],
            "count": rows.count(),
            "total_count": total_count,
            "page": page,
            "confirmed_count": CompanyFact.objects.filter(
                document__organization=membership.organization, state="confirmed"
            ).count(),
            "labels": FACT_LABELS,
            "products": list(
                Product.objects.filter(
                    organization=membership.organization,
                    models__caseitem__case__grants__user=request.user,
                )
                .distinct()
                .values("id", "name")
            ),
        }
    )


def document_data(document):
    return {
        "id": str(document.id),
        "name": document.version.original_name,
        "state": document.version.state,
        "product_id": str(document.product_id) if document.product_id else None,
        "product": document.product.name if document.product else "Общие сведения компании",
        "extraction_state": document.extraction_state,
        "note": document.extraction_note,
        "text": document.extracted_text[:120000],
        "facts": [
            {
                "id": str(f.id),
                "key": f.key,
                "value": f.value,
                "locator": f.locator,
                "state": f.state,
                "label": FACT_LABELS.get(f.key, f.key),
            }
            for f in document.facts.all()
        ],
    }


def extract(document):
    version = document.version
    if version.state != "clean":
        raise RuntimeError("source_not_clean")
    content = (settings.MEDIA_ROOT / version.storage_key).read_bytes()
    if hashlib.sha256(content).hexdigest() != version.sha256:
        raise RuntimeError("file_hash_mismatch")
    extension = Path(version.original_name).suffix.lower()
    if extension == ".docx":
        word = Word(io.BytesIO(content))
        sections = [("Абзац " + str(i + 1), p.text) for i, p in enumerate(word.paragraphs)]
        sections += [
            (f"Таблица {i + 1}, строка {j + 1}", ": ".join(c.text for c in row.cells))
            for i, table in enumerate(word.tables)
            for j, row in enumerate(table.rows)
        ]
    elif extension == ".pdf":
        from pypdf import PdfReader

        reader = PdfReader(io.BytesIO(content))
        if reader.is_encrypted or len(reader.pages) > 200:
            return [], "Нужен незашифрованный PDF не более 200 страниц."
        sections = [
            (f"Страница {i + 1}", page.extract_text()[:120000])
            for i, page in enumerate(reader.pages)
        ]
    else:
        return (
            [],
            "Автоматическое извлечение доступно для DOCX и текстовых PDF. "
            "Для XLSX внесите проверяемые значения вручную.",
        )
    return sections, ""


def extract_job(item):
    document = CompanyDocument.objects.select_related("version").get(
        version_id=item.payload["document_id"], version__case=item.case
    )
    sections, note = extract(document)
    with transaction.atomic():
        locked = WorkItem.objects.select_for_update().get(pk=item.pk)
        if locked.state != "running" or locked.lease_token != item.lease_token:
            return
        document = CompanyDocument.objects.select_for_update().get(pk=document.pk)
        if document.extraction_state != "done":
            total = 0
            lines = []
            for locator, content in sections:
                total += len(content)
                if total > 500000:
                    note = (
                        "Извлечён фрагмент до 500 000 символов. Остальное проверьте по оригиналу."
                    )
                    break
                lines.append(locator + "\n" + content)
                for line in content.splitlines():
                    for key, label in FACT_LABELS.items():
                        match = re.match(
                            r"^\s*" + re.escape(label) + r"\s*[:—]\s*(.+)$", line, re.I
                        )
                        if match and (not key.startswith("product.") or document.product_id):
                            CompanyFact.objects.get_or_create(
                                document=document,
                                key=key,
                                locator=locator,
                                defaults={"value": match[1].strip()[:6000]},
                            )
            document.extracted_text = "\n\n".join(lines)
            document.extraction_state = "done" if document.extracted_text.strip() else "manual"
            document.extraction_note = note or (
                "Проверьте предложенные значения по источнику."
                if document.extracted_text.strip()
                else "Текст не найден. Для скана требуется OCR или ручной ввод значений."
            )
            document.save()
        locked.state, locked.last_error = "done", ""
        locked.save()


@api("POST")
def facts(request, organization_id, document_id):
    membership = membership_for(request, organization_id)
    if not (membership.can_create or membership.can_manage):
        raise ApiError("Недостаточно прав для проверки сведений.", 403)
    data = body(request)
    with transaction.atomic():
        profile, _ = CompanyProfile.objects.get_or_create(organization=membership.organization)
        CompanyProfile.objects.select_for_update().get(pk=profile.pk)
        document = (
            CompanyDocument.objects.select_for_update()
            .select_related("version")
            .filter(pk=document_id, organization=membership.organization, version__state="clean")
            .first()
        )
        if not document:
            raise ApiError("Проверенный источник не найден.", 404)
        action = text(data, "action", 30)
        if action == "add":
            key = text(data, "key", 80)
            if key not in FACT_LABELS or (key.startswith("product.") and not document.product_id):
                raise ApiError("Выберите допустимое поле; для продукции укажите её при загрузке.")
            CompanyFact.objects.create(
                document=document,
                key=key,
                value=text(data, "value", 6000),
                locator=text(data, "locator", 240),
            )
        elif action in ["confirm", "reject"]:
            fact = document.facts.filter(pk=data.get("fact_id"), state="proposed").first()
            if not fact:
                raise ApiError("Сведения уже обработаны. Обновите список.", 409)
            if action == "confirm":
                old = CompanyFact.objects.filter(
                    document__organization=membership.organization,
                    document__product=document.product,
                    key=fact.key,
                    state="confirmed",
                )
                invalidate_fact_uses(
                    list(old.values_list("id", flat=True)), membership.organization
                )
                old.update(state="superseded")
            fact.state = "confirmed" if action == "confirm" else "rejected"
            fact.reviewed_by, fact.reviewed_at = request.user, timezone.now()
            fact.save()
            if action == "confirm":
                related = Case.objects.filter(
                    organization=membership.organization, kind="application"
                )
                if document.product_id:
                    related = related.filter(
                        pk__in=Case.objects.filter(items__model__product=document.product).values(
                            "pk"
                        )
                    )
                for case in related.select_for_update().order_by("id"):
                    case.revision += 1
                    case.save(update_fields=["revision", "updated_at"])
                    enqueue_graph(case)
        else:
            raise ApiError("Неизвестное действие.")
        OrganizationEvent.objects.create(
            organization=membership.organization,
            actor=request.user,
            action="company.fact_" + action,
            details={"document_id": str(document.id)},
        )
    return JsonResponse(document_data(document))


def invalidate_fact_uses(ids, organization):
    from .process_engine import invalidate_document, touch_plan

    keys = {str(key) for key in ids}
    if not keys:
        return
    for draft in GeneratedForm.objects.filter(case__organization=organization).select_related(
        "case"
    ):
        used = {f["id"] for f in draft.source_snapshot.get("company_facts", [])}
        if used & keys:
            invalidate_document(draft.case, draft.version.document_id)
            DocumentApproval.objects.filter(version=draft.version).update(state="stale")
            touch_plan(draft.case)
            enqueue_graph(draft.case)


def confirmed_facts(case):
    products = case.items.values_list("model__product_id", flat=True)
    return (
        CompanyFact.objects.filter(
            document__organization=case.organization,
            document__version__state="clean",
            state="confirmed",
        )
        .filter(Q(document__product__isnull=True) | Q(document__product_id__in=products))
        .select_related("document__version")
    )


def fact_snapshot(case):
    return [
        {
            "id": str(f.id),
            "key": f.key,
            "value": f.value,
            "locator": f.locator,
            "source_sha256": f.document.version.sha256,
        }
        for f in confirmed_facts(case)
    ]


@api("GET")
def download(request, organization_id, document_id):
    membership_for(request, organization_id)
    document = (
        CompanyDocument.objects.select_related("version")
        .filter(pk=document_id, organization_id=organization_id)
        .first()
    )
    if not document or document.version.state != "clean":
        raise ApiError("Проверенный файл недоступен.", 404)
    version = document.version
    path = settings.MEDIA_ROOT / version.storage_key
    if not path.is_file() or hashlib.sha256(path.read_bytes()).hexdigest() != version.sha256:
        raise ApiError("Источник временно недоступен.", 503)
    return FileResponse(path.open("rb"), as_attachment=True, filename=version.original_name)


@api("POST")
def reuse(request, case_id, document_id):
    grant = grant_for(request, case_id, coordinator=True)
    source = (
        CompanyDocument.objects.select_related("version")
        .filter(pk=document_id, organization=grant.case.organization, version__state="clean")
        .first()
    )
    if not source:
        raise ApiError("Источник недоступен в этой компании.", 404)
    content = (settings.MEDIA_ROOT / source.version.storage_key).read_bytes()
    if hashlib.sha256(content).hexdigest() != source.version.sha256:
        raise ApiError("Не совпала контрольная сумма источника.", 409)
    paths = []
    try:
        with transaction.atomic():
            case = Case.objects.select_for_update().get(pk=case_id)
            grant_for(request, case_id, coordinator=True)
            existing = case.documents.filter(sha256=source.version.sha256).first()
            if existing:
                return JsonResponse({"version_id": str(existing.id), "already_added": True})
            version = store_document(
                case, request.user, source.version.original_name, content, paths
            )
            case.revision += 1
            case.save(update_fields=["revision", "updated_at"])
            AuditEvent.objects.create(
                case=case,
                actor=request.user,
                action="company.document_reused",
                details={"source_id": str(source.id), "version_id": str(version.id)},
            )
            enqueue_graph(case)
    except Exception:
        for path in paths:
            path.unlink(missing_ok=True)
        raise
    return JsonResponse({"version_id": str(version.id)}, status=201)
