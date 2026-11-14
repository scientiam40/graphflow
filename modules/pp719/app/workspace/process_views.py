"""Case-scoped process commands with audit, revision checks and atomic graph outbox."""

import hashlib
import io
import json
from datetime import date
from zipfile import ZIP_DEFLATED, ZipFile

from django.db import transaction
from django.db.models import F
from django.http import FileResponse, JsonResponse
from django.utils import timezone
from django.utils.dateparse import parse_datetime
from docx import Document as WordDocument

from .models import (
    AuditEvent,
    Case,
    CaseGrant,
    DocumentVersion,
    ProcessDependency,
    ProcessEvidence,
    ProcessExternalEvent,
    ProcessFormTemplate,
    ProcessNode,
    ProcessPackage,
    ProcessPlan,
    ProcessTemplate,
)
from .process_engine import (
    evaluate,
    invalidate,
    prerequisites_satisfied,
    seed,
    serialize,
    touch_plan,
)
from .views import ApiError, api, body, grant_for, text
from .work import enqueue_graph


def node_for(case, key):
    node = ProcessNode.objects.filter(case=case, pk=key).first()
    if node is None:
        raise ApiError("Узел не найден.", 404)
    return node


def coordinator(grant):
    if grant.role != "coordinator":
        raise ApiError("Действие доступно координатору.", 403)


def editable(grant, node, user):
    if grant.role != "coordinator" and node.assignee_id != user.id:
        raise ApiError("Изменять работу может назначенный исполнитель или координатор.", 403)


def update_fields(case, node, data):
    for key, limit in [
        ("title", 240),
        ("description", 6000),
        ("completion", 3000),
        ("basis", 3000),
    ]:
        if key in data:
            setattr(node, key, text(data, key, limit, required=key == "title"))
    for key, options in [
        ("kind", ["stage", "task", "requirement", "external"]),
        ("phase", ["prepare", "external", "after"]),
        ("dependency_mode", ["all", "any"]),
    ]:
        if key in data:
            if data[key] not in options:
                raise ApiError("Неизвестное значение: " + key)
            setattr(node, key, data[key])
    if "required" in data:
        if type(data["required"]) is not bool:
            raise ApiError("Укажите обязательность.")
        node.required = data["required"]
    if "parent_id" in data:
        parent = node_for(case, data["parent_id"]) if data["parent_id"] else None
        if parent and (
            parent.kind != "stage" or parent.pk == node.pk or parent.phase != node.phase
        ):
            raise ApiError("Родитель должен быть другим этапом той же фазы.")
        node.parent = parent
    if node.parent_id and (node.parent.case_id != case.id or node.parent.phase != node.phase):
        raise ApiError("Фаза должна совпадать с родительским этапом.")
    if node.pk and node.children.exclude(phase=node.phase).exists():
        raise ApiError("Сначала приведите дочерние работы к фазе этапа.")
    if node.pk and node.children.exists() and node.kind != "stage":
        raise ApiError("Узел с дочерними работами должен оставаться этапом.")
    update_assignment(case, node, data)
    node.save()
    update_scope(case, node, data)
    try:
        evaluate(case)
    except ValueError:
        raise ApiError("Иерархия и зависимости не должны содержать циклов.", 409) from None
    validate_item_scopes(case)


def update_scope(case, node, data):
    if "item_ids" not in data:
        return
    ids = data["item_ids"]
    if not isinstance(ids, list) or any(not isinstance(k, str) for k in ids) or len(ids) > 100:
        raise ApiError("Проверьте охват позиций.")
    items = case.items.filter(pk__in=ids)
    if items.count() != len(set(ids)):
        raise ApiError("Позиция не найдена в этом деле.", 404)
    node.items.set(items)


def validate_item_scopes(case):
    nodes = {str(n.id): n for n in case.process_nodes.prefetch_related("items")}
    for node in nodes.values():
        scope = {str(i.id) for i in node.items.all()}
        parent = nodes.get(str(node.parent_id))
        while parent:
            parent_scope = {str(i.id) for i in parent.items.all()}
            if scope and parent_scope and not scope.issubset(parent_scope):
                raise ApiError("Позиции работы должны входить в охват родительского этапа.", 409)
            parent = nodes.get(str(parent.parent_id))


def update_assignment(case, node, data):
    if "assignee_id" in data:
        key = data["assignee_id"]
        if (
            key
            and not CaseGrant.objects.filter(
                case=case,
                user_id=key,
                user__is_active=True,
                user__membership__organization=case.organization,
            ).exists()
        ):
            raise ApiError("Исполнитель должен иметь действующий доступ к делу.")
        node.assignee_id = key or None
    if "due_date" in data:
        node.due_date = date.fromisoformat(data["due_date"]) if data["due_date"] else None


@api("GET", "POST")
def process(request, case_id):
    grant = grant_for(request, case_id, write=request.method == "POST")
    if request.method == "POST":
        data = body(request)
        with transaction.atomic():
            case = Case.objects.select_for_update().get(pk=case_id)
            grant = grant_for(request, case_id, write=True)
            action = text(data, "action", 40)
            plan = ProcessPlan.objects.select_for_update().filter(case=case).first()
            if action == "initialize":
                coordinator(grant)
                if plan:
                    raise ApiError("Процесс уже создан.", 409)
                plan = initialize(case, request.user, data)
            else:
                if plan is None:
                    raise ApiError("Сначала создайте процесс.", 409)
                if type(data.get("revision")) is not int or data["revision"] != plan.revision:
                    raise ApiError("Процесс изменён другим пользователем. Обновите данные.", 409)
                dispatch(request, case, grant, plan, action, data)
            plan.revision += 1
            plan.save()
            AuditEvent.objects.create(
                case=case,
                actor=request.user,
                action="process." + action,
                details={
                    "node_id": str(data.get("node_id", "")),
                    "revision": plan.revision,
                    "state": data.get("state"),
                    "fields": [key for key in data if key not in ["action", "revision"]],
                    "name": ProcessNode.objects.filter(case=case, pk=data.get("node_id"))
                    .values_list("title", flat=True)
                    .first()
                    if data.get("node_id")
                    else action,
                },
            )
            enqueue_graph(case)
    result = serialize(grant.case)
    from .products import product_data

    result["product_items"] = product_data(grant.case)["items"]
    result["participants"] = [
        {
            "id": g.user_id,
            "username": g.user.username,
            "name": g.user.get_full_name() or g.user.username,
        }
        for g in CaseGrant.objects.filter(
            case_id=case_id,
            user__is_active=True,
            user__membership__organization=grant.case.organization,
        ).select_related("user")
    ]
    result["documents"] = [
        {"id": str(v.id), "name": v.original_name, "number": v.number, "state": v.state}
        for v in DocumentVersion.objects.filter(
            case_id=case_id, state="clean", document__current_version_id=F("id")
        ).order_by("original_name")[:500]
    ]
    result["packages"] = [
        {"id": str(p.id), "sha256": p.sha256, "created_at": p.created_at.isoformat()}
        for p in ProcessPackage.objects.filter(case_id=case_id).order_by("-created_at")[:30]
    ]
    result["external_events"] = [
        {
            "id": str(e.id),
            "kind": e.kind,
            "node_id": str(e.node_id) if e.node_id else None,
            "reference": e.reference,
            "details": e.details,
            "occurred_at": e.occurred_at.isoformat(),
            "recorded_at": e.created_at.isoformat(),
            "recorded_by": e.recorded_by.username,
            "source": "user",
            "package_id": str(e.package_id) if e.package_id else None,
        }
        for e in ProcessExternalEvent.objects.filter(case_id=case_id)
        .select_related("recorded_by")
        .order_by("-created_at")[:100]
    ]
    result["templates"] = [
        {"id": str(t.id), "title": t.title, "created_at": t.created_at.isoformat()}
        for t in ProcessTemplate.objects.filter(organization=grant.case.organization).order_by(
            "-created_at"
        )[:100]
    ]
    response = JsonResponse(result)
    response["Cache-Control"] = "private, no-store"
    return response


def initialize(case, user, data):
    case.status = "process"
    case.save(update_fields=["status", "updated_at"])
    if not data.get("template_id"):
        return seed(case)
    template = ProcessTemplate.objects.filter(
        pk=data["template_id"], organization=case.organization
    ).first()
    if template is None:
        raise ApiError("Шаблон не найден.", 404)
    plan = ProcessPlan.objects.create(
        case=case, route=template.definition["route"], basis=template.definition["basis"]
    )
    mapping = {}
    rows = template.definition["nodes"]
    for row in rows:
        mapping[row["key"]] = ProcessNode.objects.create(case=case, **row["fields"])
    for row in rows:
        node = mapping[row["key"]]
        if row["parent"]:
            node.parent = mapping[row["parent"]]
            node.save()
        for prerequisite in row["prerequisites"]:
            ProcessDependency.objects.create(node=node, prerequisite=mapping[prerequisite])
    evaluate(case)
    return plan


def dispatch(request, case, grant, plan, action, data):
    if action in [
        "node.create",
        "node.update",
        "dependencies.set",
        "plan.update",
        "plan.confirm",
        "template.save",
        "package.create",
        "external.record",
    ]:
        coordinator(grant)
    handlers = {
        "node.create": command_node_create,
        "node.update": command_node_update,
        "dependencies.set": command_dependencies_set,
        "transition": command_transition,
        "evidence.add": command_evidence_add,
        "evidence.accept": command_evidence_accept,
        "plan.update": command_plan_update,
        "plan.confirm": command_plan_confirm,
        "template.save": command_template_save,
        "package.create": command_package_create,
        "external.record": command_external_record,
    }
    handler = handlers.get(action)
    if handler is None:
        raise ApiError("Неизвестная операция процесса.")
    handler(request, case, grant, plan, data)


def command_node_create(request, case, grant, plan, data):
    if case.process_nodes.count() >= 300:
        raise ApiError("Лимит конструктора: 300 узлов в деле.", 409)
    node = ProcessNode(case=case, title=text(data, "title", 240))
    update_fields(case, node, data)
    plan.confirmed_at = plan.confirmed_by = None


def command_node_update(request, case, grant, plan, data):
    node = node_for(case, data.get("node_id"))
    update_fields(case, node, data)
    invalidate(case, [node.id], include_self=True)
    plan.confirmed_at = plan.confirmed_by = None


def command_dependencies_set(request, case, grant, plan, data):
    node = node_for(case, data.get("node_id"))
    ids = data.get("prerequisites")
    if not isinstance(ids, list) or len(ids) > 100 or len(set(ids)) != len(ids):
        raise ApiError("Проверьте список предпосылок.")
    prerequisites = [node_for(case, key) for key in ids]
    node.prerequisites.all().delete()
    for other in prerequisites:
        ProcessDependency.objects.create(node=node, prerequisite=other)
    try:
        evaluate(case)
    except ValueError:
        raise ApiError("Зависимости образуют цикл, включая иерархию этапов.", 409) from None
    invalidate(case, [node.id], include_self=True)
    plan.confirmed_at = plan.confirmed_by = None


def command_transition(request, case, grant, plan, data):
    transition(request, case, grant, data)


def command_evidence_add(request, case, grant, plan, data):
    node = node_for(case, data.get("node_id"))
    editable(grant, node, request.user)
    version = (
        DocumentVersion.objects.filter(case=case, pk=data.get("version_id"), state="clean")
        .select_related("document")
        .first()
    )
    if version is None or version.document.current_version_id != version.id:
        raise ApiError("Выберите актуальную проверенную версию документа.")
    if ProcessEvidence.objects.filter(node__case=case).count() >= 1000:
        raise ApiError("Лимит: 1000 связей с доказательствами в деле.", 409)
    ProcessEvidence.objects.create(
        node=node,
        version=version,
        locator=text(data, "locator", 240),
        claim=text(data, "claim", 6000),
    )
    invalidate(case, [node.id], include_self=True)


def command_evidence_accept(request, case, grant, plan, data):
    coordinator(grant)
    evidence = (
        ProcessEvidence.objects.select_related("version__document")
        .filter(pk=data.get("evidence_id"), node__case=case)
        .first()
    )
    if evidence is None:
        raise ApiError("Доказательство не найдено.", 404)
    if (
        evidence.version.state != "clean"
        or evidence.version.document.current_version_id != evidence.version_id
    ):
        raise ApiError("Версия устарела или не прошла проверку.", 409)
    evidence.accepted_by = request.user
    evidence.accepted_at = timezone.now()
    evidence.save()


def command_plan_update(request, case, grant, plan, data):
    route = text(data, "route", 40)
    if route not in ["act", "certificate", "spic", "pharma", "custom"]:
        raise ApiError("Выберите основание маршрута.")
    plan.route, plan.basis = route, text(data, "basis", 6000)
    plan.target_date = date.fromisoformat(data["target_date"]) if data.get("target_date") else None
    plan.confirmed_at = plan.confirmed_by = None
    invalidate(case, list(case.process_nodes.values_list("id", flat=True)), include_self=True)


def command_plan_confirm(request, case, grant, plan, data):
    if plan.route == "guided" and (
        not case.items.exists()
        or case.items.filter(classification_confirmed_at__isnull=True).exists()
    ):
        raise ApiError("Подтвердите классификацию продукции во вкладке «Продукция».", 409)
    if not plan.basis or not plan.target_date:
        raise ApiError("Укажите обоснование маршрута и планируемую дату подачи.")
    if not case.process_nodes.exclude(kind="stage").exists():
        raise ApiError("Добавьте работы и требования.")
    if not case.process_nodes.filter(kind="requirement").exists():
        raise ApiError("Добавьте применимые требования: общий каркас не является полной матрицей.")
    if case.process_nodes.filter(kind="requirement", basis="").exists():
        raise ApiError("Для каждого требования укажите нормативное основание.")
    plan.confirmed_by = request.user
    plan.confirmed_at = timezone.now()


def command_template_save(request, case, grant, plan, data):
    definition = {"route": plan.route, "basis": plan.basis, "nodes": []}
    for n in case.process_nodes.all():
        fields = {
            k: getattr(n, k)
            for k in [
                "kind",
                "title",
                "description",
                "completion",
                "basis",
                "phase",
                "required",
                "dependency_mode",
            ]
        }
        definition["nodes"].append(
            {
                "key": str(n.id),
                "fields": fields,
                "parent": str(n.parent_id) if n.parent_id else None,
                "prerequisites": [
                    str(k) for k in n.prerequisites.values_list("prerequisite_id", flat=True)
                ],
            }
        )
    ProcessTemplate.objects.create(
        organization=case.organization,
        title=text(data, "title", 240),
        definition=definition,
        created_by=request.user,
    )


def command_package_create(request, case, grant, plan, data):
    from .models import DocumentApproval

    if (
        DocumentApproval.objects.filter(
            version__case=case, version__document__current_version_id=F("version_id")
        )
        .exclude(state="approved")
        .exists()
    ):
        raise ApiError("Завершите назначенные согласования актуальных документов.", 409)
    snapshot = serialize(case)
    if not snapshot["summary"]["ready"]:
        raise ApiError("Согласуйте маршрут и завершите обязательные подготовительные работы.", 409)
    versions = DocumentVersion.objects.filter(
        case=case, state="clean", document__current_version_id=F("id")
    ).exclude(id__in=ProcessFormTemplate.objects.filter(case=case).values("version_id"))
    if plan.route == "guided":
        from .models import GeneratedForm

        generated = GeneratedForm.objects.filter(version__in=versions).values("version_id")
        approved = DocumentApproval.objects.filter(state="approved").values("version_id")
        if DocumentVersion.objects.filter(pk__in=generated).exclude(pk__in=approved).exists():
            raise ApiError("Направьте проекты документов на согласование и получите решения.", 409)
    if sum(v.size for v in versions) > 100 * 1024 * 1024:
        raise ApiError("Размер комплекта превышает 100 МБ.", 413)
    snapshot["documents"] = [
        {"id": str(v.id), "name": v.original_name, "sha256": v.sha256, "number": v.number}
        for v in versions.order_by("id")
    ]
    snapshot["title"] = case.title
    snapshot["product"] = case.product
    snapshot["approvals"] = [
        {
            "version_id": str(a.version_id),
            "reviewer_id": a.reviewer_id,
            "state": a.state,
            "comment": a.comment,
        }
        for a in DocumentApproval.objects.filter(version__in=versions)
    ]
    from .products import product_data

    snapshot["product_passport"] = product_data(case)
    digest = hashlib.sha256(
        json.dumps(snapshot, sort_keys=True, ensure_ascii=False).encode()
    ).hexdigest()
    ProcessPackage.objects.create(
        case=case, snapshot=snapshot, sha256=digest, created_by=request.user
    )


def command_external_record(request, case, grant, plan, data):
    record_external(request, case, data)
    if data.get("kind") == "remark":
        plan.confirmed_at = plan.confirmed_by = None


def transition(request, case, grant, data):
    node = node_for(case, data.get("node_id"))
    editable(grant, node, request.user)
    target = data.get("state")
    if node.kind == "stage":
        raise ApiError("Готовность этапа рассчитывается по дочерним работам.")
    if target not in ["todo", "active", "review", "done", "skipped", "waiting", "refused"]:
        raise ApiError("Неизвестное состояние.")
    if target in ["done", "skipped", "refused"]:
        coordinator(grant)
        result = text(data, "result", 6000)
        if target == "done":
            _, states, _, _, evidence = evaluate(case)
            if not prerequisites_satisfied(case, node, states):
                raise ApiError("Сначала завершите необходимые предпосылки.", 409)
            if not node.completion:
                raise ApiError("Сначала задайте критерий завершения.")
            if node.kind == "requirement" and not any(
                e.accepted_at
                and e.version.document.current_version_id == e.version_id
                and e.version.state == "clean"
                for e in evidence[str(node.id)]
            ):
                raise ApiError("Требуется подтверждённое актуальное доказательство.", 409)
            if node.kind == "requirement" and not node.basis:
                raise ApiError("Требуется нормативное основание.")
            if (
                node.kind == "external"
                and not ProcessExternalEvent.objects.filter(case=case, node=node)
                .exclude(kind="remark")
                .exists()
            ):
                raise ApiError("Сначала зарегистрируйте внешнее событие и его источник.")
        node.result = result
        node.reviewed_by = request.user
        node.reviewed_at = timezone.now()
    else:
        _, states, _, _, _ = evaluate(case)
        if target != "todo" and not prerequisites_satisfied(case, node, states):
            raise ApiError("Работа заблокирована предпосылками.", 409)
        node.result = text(data, "result", 6000, required=False)
        node.reviewed_by = node.reviewed_at = None
    invalidate(case, [node.id])
    node.state, node.stale = target, False
    node.save()


def record_external(request, case, data):
    kind = text(data, "kind", 24)
    if kind not in ["submitted", "status", "remark", "registry", "refused", "amended"]:
        raise ApiError("Выберите тип события.")
    node = node_for(case, data["node_id"]) if data.get("node_id") else None
    package = (
        ProcessPackage.objects.filter(case=case, pk=data.get("package_id")).first()
        if data.get("package_id")
        else None
    )
    if data.get("package_id") and package is None:
        raise ApiError("Комплект не найден.", 404)
    if kind in ["submitted", "amended"] and package is None:
        raise ApiError("Для отправки выберите зафиксированную версию комплекта.")
    occurred = parse_datetime(data.get("occurred_at", ""))
    if occurred is None or timezone.is_naive(occurred) or occurred > timezone.now():
        raise ApiError("Укажите дату события с часовым поясом, не позднее текущего времени.")
    event = ProcessExternalEvent.objects.create(
        case=case,
        node=node,
        package=package,
        kind=kind,
        reference=text(data, "reference", 240),
        details=text(data, "details", 6000),
        occurred_at=occurred,
        recorded_by=request.user,
    )
    if kind == "remark":
        if case.process_nodes.count() >= 300:
            raise ApiError("Лимит конструктора: 300 узлов в деле.", 409)
        task = ProcessNode.objects.create(
            case=case,
            kind="task",
            title="Устранить замечание: " + event.reference[:180],
            description=event.details,
            completion="Подготовлен и проверен ответ на замечание.",
            phase=node.phase if node else "external",
            parent=node.parent if node else None,
        )
        if node:
            invalidate(case, [node.id], include_self=True)
            ProcessDependency.objects.create(node=node, prerequisite=task)
        touch_plan(case)


@api("GET")
def package_download(request, case_id, package_id):
    grant_for(request, case_id)
    package = ProcessPackage.objects.filter(case_id=case_id, pk=package_id).first()
    if package is None:
        raise ApiError("Комплект не найден.", 404)
    stream = io.BytesIO()
    snapshot = package.snapshot
    with ZipFile(stream, "w", ZIP_DEFLATED) as archive:
        archive.writestr("manifest.json", json.dumps(snapshot, sort_keys=True, ensure_ascii=False))
        archive.writestr("manifest.sha256", package.sha256)
        doc = WordDocument()
        doc.add_heading("Паспорт подготовленного комплекта", 0)
        doc.add_paragraph("ВНУТРЕННИЙ ЧЕРНОВИК. Не подтверждает подачу или принятие заявки в ГИСП.")
        doc.add_paragraph(snapshot["title"])
        doc.add_paragraph(snapshot["product"])
        for row in snapshot["nodes"]:
            doc.add_paragraph(row["title"] + " — " + row["state_label"])
        word = io.BytesIO()
        doc.save(word)
        archive.writestr("package-passport-draft.docx", word.getvalue())
        for row in snapshot["documents"]:
            version = DocumentVersion.objects.filter(
                case_id=case_id, pk=row["id"], state="clean"
            ).first()
            if version is None:
                raise ApiError("Одна из версий недоступна.", 409)
            from django.conf import settings

            target = settings.MEDIA_ROOT / version.storage_key
            if not target.is_file():
                raise ApiError("Файл комплекта временно недоступен.", 503)
            content = target.read_bytes()
            if hashlib.sha256(content).hexdigest() != row["sha256"]:
                raise ApiError("Контрольная сумма файла не совпала.", 409)
            safe_name = version.original_name.replace("\\", "/").split("/")[-1]
            archive.writestr(str(version.id) + "-" + safe_name, content)
    stream.seek(0)
    AuditEvent.objects.create(
        case_id=case_id,
        actor=request.user,
        action="process.package_downloaded",
        details={"package_id": str(package.id)},
    )
    return FileResponse(stream, as_attachment=True, filename="package-" + str(package.id) + ".zip")
