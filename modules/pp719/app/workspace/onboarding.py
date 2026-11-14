"""Company registration and reviewed, revision-bound route proposals."""

from datetime import date, timedelta

from django.contrib.auth import get_user_model, login
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError
from django.db import IntegrityError, transaction
from django.http import JsonResponse
from django.utils import timezone

from .models import (
    AuditEvent,
    Case,
    CaseGrant,
    CompanyProfile,
    Membership,
    Organization,
    ProcessDependency,
    ProcessNode,
    ProcessPlan,
    RouteProposal,
    WorkItem,
)
from .route_catalog import CATALOG_VERSION, propose
from .views import ApiError, api, body, case_data, grant_for, text
from .work import enqueue_graph


@api("POST", public=True)
def register(request):
    if request.user.is_authenticated:
        raise ApiError("Вы уже вошли. Используйте профиль своей компании.", 409)
    data = body(request)
    username = text(data, "username", 150)
    if not username.replace("_", "").replace("-", "").replace(".", "").isalnum():
        raise ApiError("Используйте буквы, цифры, точку, дефис или подчёркивание в логине.")
    password = text(data, "password", 1000)
    user = get_user_model()(username=username)
    try:
        validate_password(password, user)
    except ValidationError as exc:
        raise ApiError(" ".join(exc.messages)) from None
    try:
        with transaction.atomic():
            user.set_password(password)
            user.save()
            organization = Organization.objects.create(name=text(data, "company", 240))
            # Only a newly created organization is administered by its registrant.
            Membership.objects.create(
                user=user, organization=organization, can_create=True, can_manage=True
            )
            CompanyProfile.objects.create(organization=organization)
    except IntegrityError:
        raise ApiError("Этот логин уже занят.", 409) from None
    login(request, user, backend="django.contrib.auth.backends.ModelBackend")
    return JsonResponse({"authenticated": True}, status=201)


def membership_for(request, organization_id, write=False):
    membership = (
        Membership.objects.select_related("organization")
        .filter(user=request.user, organization_id=organization_id)
        .first()
    )
    if membership is None:
        raise ApiError("Компания не найдена.", 404)
    if write and not membership.can_manage:
        raise ApiError("Изменять профиль может администратор компании.", 403)
    return membership


@api("GET", "POST")
def company(request, organization_id):
    membership = membership_for(request, organization_id, request.method == "POST")
    with transaction.atomic():
        profile, _ = CompanyProfile.objects.get_or_create(organization=membership.organization)
        profile = CompanyProfile.objects.select_for_update().get(pk=profile.pk)
        if request.method == "POST":
            data = body(request)
            if type(data.get("revision")) is not int or data["revision"] != profile.revision:
                raise ApiError("Профиль изменён. Обновите страницу.", 409)
            for key, limit in [("inn", 12), ("ogrn", 15), ("address", 3000), ("contact", 240)]:
                value = text(data, key, limit, required=False)
                if (
                    key in ["inn", "ogrn"]
                    and value
                    and (
                        not value.isascii()
                        or not value.isdigit()
                        or len(value) not in ([10, 12] if key == "inn" else [13, 15])
                    )
                ):
                    raise ApiError("Проверьте реквизит: " + key)
                setattr(profile, key, value)
            profile.revision += 1
            profile.save()
        return JsonResponse(
            {
                "id": str(organization_id),
                "name": membership.organization.name,
                "revision": profile.revision,
                "can_manage": membership.can_manage,
                **{k: getattr(profile, k) for k in ["inn", "ogrn", "address", "contact"]},
            }
        )


@api("GET", "POST")
def route(request, case_id):
    grant_for(request, case_id, coordinator=request.method == "POST")
    if request.method == "POST":
        data = body(request)
        with transaction.atomic():
            case = Case.objects.select_for_update().get(pk=case_id)
            grant_for(request, case_id, coordinator=True)
            action = text(data, "action", 30)
            if action == "propose":
                if case.process_nodes.exists():
                    raise ApiError(
                        "Маршрут уже создан. Корректируйте работы в процессе заявки.", 409
                    )
                answers = {
                    k: text(data, k, limit, required=k == "purpose")
                    for k, limit in [
                        ("purpose", 3000),
                        ("code", 40),
                        ("production", 40),
                        ("confirmation", 40),
                        ("catalog", 40),
                        ("models", 240),
                    ]
                }
                for key, choices in {
                    "production": ["own", "contract", "unknown"],
                    "confirmation": ["available", "needed", "unknown"],
                    "catalog": ["yes", "no", "unknown"],
                }.items():
                    if answers[key] not in choices:
                        raise ApiError("Ответьте на вопрос: " + key)
                RouteProposal.objects.filter(case=case, state="draft").update(state="superseded")
                proposal = RouteProposal.objects.create(
                    case=case,
                    answers=answers,
                    definition=propose(answers),
                    source_revision=case.revision,
                    catalog_version=CATALOG_VERSION,
                    created_by=request.user,
                )
            else:
                proposal = (
                    RouteProposal.objects.select_for_update()
                    .filter(case=case, pk=data.get("proposal_id"), state="draft")
                    .first()
                )
                if not proposal:
                    raise ApiError("Предложение недоступно. Обновите данные.", 409)
                if (
                    data.get("revision") != proposal.revision
                    or proposal.source_revision != case.revision
                ):
                    raise ApiError(
                        "Исходные данные или предложение изменены. "
                        "Сформируйте актуальное предложение.",
                        409,
                    )
                if action == "revise":
                    update_proposal(proposal, data)
                elif action == "confirm":
                    activate(case, proposal, request.user, data)
                else:
                    raise ApiError("Неизвестное действие маршрута.")
            AuditEvent.objects.create(
                case=case,
                actor=request.user,
                action="route." + action,
                details={"proposal_id": str(proposal.id), "revision": proposal.revision},
            )
    proposal = RouteProposal.objects.filter(case_id=case_id).order_by("-created_at").first()
    return JsonResponse({"proposal": proposal_data(proposal) if proposal else None})


def proposal_data(proposal):
    return {
        "id": str(proposal.id),
        "revision": proposal.revision,
        "state": proposal.state,
        "answers": proposal.answers,
        "definition": proposal.definition,
        "catalog_version": proposal.catalog_version,
        "review_note": proposal.review_note,
        "confirmed_at": proposal.confirmed_at.isoformat() if proposal.confirmed_at else None,
    }


def update_proposal(proposal, data):
    titles = data.get("titles")
    if not isinstance(titles, dict) or set(titles) != {
        s["key"] for s in proposal.definition["stages"]
    }:
        raise ApiError("Передайте названия всех этапов.")
    for stage in proposal.definition["stages"]:
        stage["title"] = text(titles, stage["key"], 240)
    proposal.review_note = text(data, "review_note", 6000, required=False)
    proposal.revision += 1
    proposal.save()


def activate(case, proposal, user, data, reviewed=True):
    if case.process_nodes.exists() or ProcessPlan.objects.filter(case=case).exists():
        raise ApiError("Процесс уже существует. Повторное создание остановлено.", 409)
    review_note = text(data, "review_note", 6000)
    target = date.fromisoformat(text(data, "target_date", 10))
    if target < timezone.localdate():
        raise ApiError("Дата подачи должна быть не раньше сегодняшнего дня.")
    pack = proposal.definition.get("requirement_pack")
    if pack:
        from .normative_catalog import select_pack

        current = select_pack(proposal.answers.get("code"), target)
        if not current or current["id"] != pack["id"]:
            raise ApiError(
                "На дату подачи требуется другая редакция требований. Пересмотрите предложение.",
                409,
            )
    plan = ProcessPlan.objects.create(
        case=case, route="guided", basis=review_note, target_date=target
    )
    # Approving a blueprint does not certify the still unspecified sector requirements.
    stages = {}
    for stage in proposal.definition["stages"]:
        parent = ProcessNode.objects.create(
            case=case,
            kind="stage",
            title=stage["title"],
            phase=stage["phase"],
            description=stage["description"],
        )
        stages[stage["key"]] = parent
        inputs = "\n".join("• " + value for value in stage["inputs"])
        ProcessNode.objects.create(
            case=case,
            parent=parent,
            kind="requirement"
            if stage["key"] == "requirements"
            else "external"
            if stage["phase"] != "prepare"
            else "task",
            phase=stage["phase"],
            title=stage["title"][:210] + ": подготовить результат",
            assignee=user,
            description=stage["description"] + "\nОжидаемые сведения:\n" + inputs,
            completion="Ответственный проверил сведения, доказательства и проекты этого этапа.",
            basis=review_note
            if stage["key"] == "requirements"
            else "Работа по согласованному плану подготовки.",
            due_date=min(target, timezone.localdate() + timedelta(days=stage["days"])),
        )
    for stage in proposal.definition["stages"]:
        node = stages[stage["key"]].children.get()
        for key in stage["depends_on"]:
            ProcessDependency.objects.create(node=node, prerequisite=stages[key])
    if pack:
        for rule in pack["requirements"]:
            requirement = ProcessNode.objects.create(
                case=case,
                parent=stages["production"],
                kind="requirement",
                phase="prepare",
                title=rule["title"],
                basis=rule["basis"] + "\n" + pack["source_url"],
                completion=rule["completion"],
                assignee=user,
                due_date=target,
                description="Подтверждающие материалы: " + "; ".join(rule["documents"]),
            )
            ProcessDependency.objects.create(node=requirement, prerequisite=stages["requirements"])
    item = case.items.select_related("model__product").first()
    if item:
        item.code = proposal.answers["code"]
        item.save()
        item.model.designation = proposal.answers["models"]
        item.model.save()
        item.model.product.purpose = proposal.answers["purpose"]
        item.model.product.save()
        for node in case.process_nodes.exclude(kind="stage"):
            node.items.add(item)
    proposal.state, proposal.confirmed_by = "activated", user if reviewed else None
    proposal.confirmed_at = timezone.now() if reviewed else None
    proposal.review_note = review_note
    proposal.revision += 1
    proposal.save()
    case.revision += 1
    case.save(update_fields=["revision", "updated_at"])
    WorkItem.objects.create(case=case, kind="library", payload={"actor_id": user.id})
    enqueue_graph(case)
    return plan


@api("POST")
def start(request):
    """Create an isolated product case; proposing/confirming the route is a separate step."""
    data = body(request)
    membership = membership_for(request, data.get("organization_id"))
    if not membership.can_create:
        raise ApiError("Нет права создавать продукцию в этой компании.", 403)
    with transaction.atomic():
        name = text(data, "product", 240)
        case = Case.objects.create(
            organization=membership.organization, title=name[:225] + " — ПП №719", product=name
        )
        CaseGrant.objects.create(case=case, user=request.user, role="coordinator")
        from .products import bootstrap_item

        bootstrap_item(case)
        if data.get("simple") is True:
            product_type = text(data, "product_type", 40)
            if product_type not in ["equipment", "component", "material", "other"]:
                raise ApiError("Выберите тип продукции.")
            answers = {
                "purpose": "",
                "code": "",
                "models": "",
                "production": "unknown",
                "confirmation": "unknown",
                "catalog": "unknown",
                "product_type": product_type,
            }
            proposal = RouteProposal.objects.create(
                case=case,
                answers=answers,
                definition=propose(answers),
                source_revision=case.revision,
                catalog_version=CATALOG_VERSION,
                created_by=request.user,
            )
            activate(
                case,
                proposal,
                request.user,
                {
                    "review_note": "Автоматически создан общий процесс. "
                    "Классификация и применимые требования требуют проверки.",
                    "target_date": (timezone.localdate() + timedelta(days=90)).isoformat(),
                },
                reviewed=False,
            )
            ProcessPlan.objects.filter(case=case).update(target_date=None)
            case.process_nodes.update(due_date=None)
            enqueue_graph(case)
        AuditEvent.objects.create(case=case, actor=request.user, action="case.created")
        enqueue_graph(case)
    return JsonResponse(case_data(case, "coordinator"), status=201)
