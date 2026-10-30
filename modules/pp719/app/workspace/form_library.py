"""Internal preparation forms, not prescribed application or examination forms."""

import hashlib
import io
from uuid import uuid4

from django.conf import settings
from docx import Document as Word
from docx.shared import Cm, Pt

from .models import Document, DocumentVersion, WorkItem

FIELDS = {
    "organization.inn": "ИНН",
    "organization.ogrn": "ОГРН",
    "organization.address": "Адрес компании",
    "case.title": "Наименование дела",
    "organization.name": "Наименование организации",
    "product.name": "Наименование продукции",
    "product.code": "Код продукции (если определён)",
    "product.models": "Модели и исполнения",
    "product.sites": "Производственные площадки",
    "product.purpose": "Назначение продукции",
    "route.basis": "Основание и область проверки маршрута",
    "document.date": "Дата документа",
    "document.author": "Подготовил",
    "document.content": "Содержание документа",
    "document.review": "Замечания и результат внутренней проверки",
    "document.recipient": "Получатель",
    "document.reference": "Номер и дата внешнего обращения",
}
OPTIONAL_FIELDS = {
    "product.code",
    "organization.inn",
    "organization.ogrn",
    "organization.address",
    "document.review",
}

LIBRARY = {
    "passport-v1": (
        "Паспорт продукции для подготовки заявки",
        ["product.name", "product.models", "product.purpose", "product.code", "product.sites"],
    ),
    "requirements-v1": (
        "Рабочая матрица требований и подтверждений",
        ["product.name", "route.basis", "document.content", "document.review"],
    ),
    "production-v1": (
        "Сведения о производстве и подтверждающих материалах",
        ["product.name", "product.sites", "document.content", "document.review"],
    ),
    "checklist-v1": (
        "Лист внутренней проверки комплекта",
        ["case.title", "document.content", "document.review"],
    ),
    "cover-v1": (
        "Проект сопроводительного письма",
        ["document.recipient", "product.name", "document.content"],
    ),
    "response-v1": (
        "Проект ответа на замечания",
        ["document.recipient", "document.reference", "document.content", "document.review"],
    ),
}


def make_template(key):
    title, fields = LIBRARY[key]
    document = Word()
    section = document.sections[0]
    section.page_width, section.page_height = Cm(21), Cm(29.7)
    section.top_margin = section.bottom_margin = Cm(2)
    section.left_margin, section.right_margin = Cm(3), Cm(1.5)
    style = document.styles["Normal"]
    style.font.name, style.font.size = "Times New Roman", Pt(12)
    document.add_paragraph(title.upper())
    document.add_paragraph(
        "ПРОЕКТ ДЛЯ ВНУТРЕННЕЙ ПОДГОТОВКИ. Требуется содержательная проверка и согласование."
    )
    document.add_paragraph(
        "Не является утверждённой формой ГИСП, актом экспертизы "
        "или подтверждением включения в реестр."
    )
    for field in [
        "organization.name",
        "organization.inn",
        "organization.ogrn",
        "organization.address",
        "document.date",
        *fields,
        "document.author",
    ]:
        document.add_paragraph(FIELDS[field] + ": {{" + field + "}}")
    stream = io.BytesIO()
    document.save(stream)
    return stream.getvalue()


def store_document(case, actor, name, content, paths, document=None):
    """Caller owns a transaction and removes paths on failure; every file is scanned."""
    key = uuid4().hex
    settings.MEDIA_ROOT.mkdir(parents=True, exist_ok=True)
    path = settings.MEDIA_ROOT / key
    paths.append(path)
    with path.open("xb") as output:
        output.write(content)
    logical = document or Document.objects.create(case=case)
    latest = logical.versions.order_by("-number").first()
    version = DocumentVersion.objects.create(
        case=case,
        document=logical,
        number=latest.number + 1 if latest else 1,
        original_name=name[:240],
        storage_key=key,
        sha256=hashlib.sha256(content).hexdigest(),
        size=len(content),
        uploaded_by=actor,
    )
    WorkItem.objects.create(case=case, kind="scan", payload={"document_id": str(version.id)})
    return version


def install_library(case, actor, paths):
    from .models import AuditEvent, ProcessFormTemplate

    for key, (title, _) in LIBRARY.items():
        if ProcessFormTemplate.objects.filter(case=case, builtin_key=key).exists():
            continue
        content = make_template(key)
        version = store_document(case, actor, title + " — шаблон.docx", content, paths)
        fields = [
            "organization.name",
            "organization.inn",
            "organization.ogrn",
            "organization.address",
            "document.date",
            *LIBRARY[key][1],
            "document.author",
        ]
        template = ProcessFormTemplate.objects.create(
            case=case,
            title=title,
            version=version,
            placeholders=sorted(set(fields)),
            created_by=actor,
            builtin_key=key,
        )
        AuditEvent.objects.create(
            case=case,
            actor=actor,
            action="process.form_template_created",
            details={
                "template_id": str(template.id),
                "builtin_key": key,
                "version_id": str(version.id),
            },
        )
