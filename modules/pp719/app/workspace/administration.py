"""Organization administration; platform privileges never follow organization roles."""

import hashlib
import secrets
from datetime import timedelta

from django.contrib.auth import get_user_model, login
from django.contrib.auth.password_validation import validate_password
from django.db import IntegrityError, transaction
from django.http import JsonResponse
from django.utils import timezone

from .models import (
    AuditEvent,
    Case,
    CaseGrant,
    Invitation,
    Membership,
    Organization,
    OrganizationEvent,
    WorkItem,
)
from .views import ApiError, api, body, grant_for, text


def manager(request, organization_id):
    membership = Membership.objects.filter(
        organization_id=organization_id, user=request.user, can_manage=True
    ).first()
    if membership is None:
        raise ApiError("Организация не найдена.", 404)
    return membership


def log_org(request, organization, action, details):
    OrganizationEvent.objects.create(
        organization=organization, actor=request.user, action=action, details=details
    )


@api("GET", "POST")
def members(request, organization_id):
    manager(request, organization_id)
    with transaction.atomic():
        organization = Organization.objects.select_for_update().get(pk=organization_id)
        manager(request, organization_id)
        if request.method == "POST":
            data = body(request)
            member = Membership.objects.filter(
                organization=organization, id=data.get("membership_id")
            ).first()
            if member is None:
                raise ApiError("Участник не найден.", 404)
            if data.get("remove") is True:
                if (
                    member.can_manage
                    and not Membership.objects.filter(organization=organization, can_manage=True)
                    .exclude(pk=member.pk)
                    .exists()
                ):
                    raise ApiError("Нельзя удалить последнего администратора.", 409)
                cases = list(
                    Case.objects.select_for_update()
                    .filter(organization=organization)
                    .order_by("id")
                )
                for case in cases:
                    grant = CaseGrant.objects.filter(
                        case=case, user=member.user, role="coordinator"
                    ).first()
                    if (
                        grant
                        and not CaseGrant.objects.filter(
                            case=case,
                            role="coordinator",
                            user__membership__organization=organization,
                        )
                        .exclude(user=member.user)
                        .exists()
                    ):
                        raise ApiError(
                            "Сначала назначьте другого координатора в каждом деле участника.", 409
                        )
                CaseGrant.objects.filter(case__organization=organization, user=member.user).delete()
                log_org(request, organization, "member.removed", {"username": member.user.username})
                member.delete()
            else:
                for key in ["can_create", "can_manage"]:
                    if type(data.get(key)) is not bool:
                        raise ApiError("Укажите права участника.")
                if (
                    member.can_manage
                    and not data["can_manage"]
                    and not Membership.objects.filter(organization=organization, can_manage=True)
                    .exclude(pk=member.pk)
                    .exists()
                ):
                    raise ApiError("Нельзя снять права последнего администратора.", 409)
                member.can_create, member.can_manage = data["can_create"], data["can_manage"]
                member.save()
                log_org(
                    request,
                    organization,
                    "member.updated",
                    {
                        "username": member.user.username,
                        "can_create": member.can_create,
                        "can_manage": member.can_manage,
                    },
                )
        page = max(1, int(request.GET.get("page", 1)))
        rows = (
            Membership.objects.filter(organization=organization)
            .select_related("user")
            .order_by("user__username")
        )
        return JsonResponse(
            {
                "count": rows.count(),
                "page": page,
                "items": [
                    {
                        "id": m.id,
                        "user_id": m.user_id,
                        "username": m.user.username,
                        "can_create": m.can_create,
                        "can_manage": m.can_manage,
                    }
                    for m in rows[(page - 1) * 50 : page * 50]
                ],
            }
        )


@api("GET", "POST")
def invitations(request, organization_id):
    manager(request, organization_id)
    if request.method == "POST":
        data = body(request)
        with transaction.atomic():
            organization = Organization.objects.select_for_update().get(pk=organization_id)
            manager(request, organization_id)
            if data.get("revoke"):
                invitation = Invitation.objects.filter(
                    pk=data["revoke"], organization=organization
                ).first()
                if invitation is None:
                    raise ApiError("Приглашение не найдено.", 404)
                invitation.used_at = timezone.now()
                invitation.save()
                log_org(request, organization, "invitation.revoked", {"id": str(invitation.id)})
                return JsonResponse({"revoked": True})
            if (
                Invitation.objects.filter(
                    organization=organization, used_at__isnull=True, expires_at__gt=timezone.now()
                ).count()
                >= 20
            ):
                raise ApiError("Достигнут лимит активных приглашений: 20.", 409)
            token = secrets.token_urlsafe(32)
            invitation = Invitation.objects.create(
                organization=organization,
                token_hash=hashlib.sha256(token.encode()).hexdigest(),
                expires_at=timezone.now() + timedelta(hours=72),
            )
            log_org(request, organization, "invitation.created", {"id": str(invitation.id)})
        response = JsonResponse(
            {
                "id": str(invitation.id),
                "link": "/?invite=" + token,
                "expires_at": invitation.expires_at.isoformat(),
            },
            status=201,
        )
        response["Cache-Control"] = "no-store"
        return response
    rows = Invitation.objects.filter(
        organization_id=organization_id, used_at__isnull=True, expires_at__gt=timezone.now()
    ).order_by("-expires_at")[:20]
    return JsonResponse(
        {"items": [{"id": str(i.id), "expires_at": i.expires_at.isoformat()} for i in rows]}
    )


@api("POST", public=True)
def accept_invitation(request):
    data = body(request)
    token = text(data, "token", 100)
    with transaction.atomic():
        # Serialize invitation acceptance with membership administration.
        candidate = Invitation.objects.filter(
            token_hash=hashlib.sha256(token.encode()).hexdigest()
        ).first()
        if candidate is None:
            raise ApiError("Приглашение недействительно или истекло.", 410)
        Organization.objects.select_for_update().get(pk=candidate.organization_id)
        invitation = (
            Invitation.objects.select_for_update()
            .filter(pk=candidate.pk, used_at__isnull=True, expires_at__gt=timezone.now())
            .first()
        )
        if invitation is None:
            raise ApiError("Приглашение недействительно или истекло.", 410)
        user = request.user
        if not user.is_authenticated:
            username = text(data, "username", 150)
            password = data.get("password")
            if not isinstance(password, str) or len(password) > 1000:
                raise ApiError("Укажите пароль от 12 символов.")
            user = get_user_model()(username=username)
            user.full_clean(exclude=["password"])
            validate_password(password, user=user)
            user.set_password(password)
            try:
                with transaction.atomic():
                    user.save()
            except IntegrityError:
                raise ApiError(
                    "Этот логин уже занят. Войдите в существующую учётную запись.", 409
                ) from None
        Membership.objects.get_or_create(organization=invitation.organization, user=user)
        invitation.used_at = timezone.now()
        invitation.save()
        OrganizationEvent.objects.create(
            organization=invitation.organization,
            actor=user,
            action="invitation.accepted",
            details={"id": str(invitation.id)},
        )
    if not request.user.is_authenticated:
        login(request, user)
    return JsonResponse({"accepted": True})


@api("GET", "POST")
def participants(request, case_id):
    grant = grant_for(request, case_id, coordinator=request.method == "POST")
    if request.method == "POST":
        data = body(request)
        with transaction.atomic():
            # Always lock organization before case, as membership removal does.
            Organization.objects.select_for_update().get(pk=grant.case.organization_id)
            Case.objects.select_for_update().get(pk=case_id)
            grant_for(request, case_id, coordinator=True)
            member = Membership.objects.filter(
                organization_id=grant.case.organization_id, user_id=data.get("user_id")
            ).first()
            if member is None:
                raise ApiError("Участник организации не найден.", 404)
            role = data.get("role")
            if role not in ["remove", *dict(CaseGrant.ROLES)]:
                raise ApiError("Неизвестная роль.")
            existing = CaseGrant.objects.filter(case_id=case_id, user=member.user).first()
            if (
                existing
                and existing.role == "coordinator"
                and role != "coordinator"
                and not CaseGrant.objects.filter(case_id=case_id, role="coordinator")
                .exclude(user=member.user)
                .exists()
            ):
                raise ApiError("В деле должен остаться хотя бы один координатор.", 409)
            if role == "remove":
                CaseGrant.objects.filter(case_id=case_id, user=member.user).delete()
            else:
                CaseGrant.objects.update_or_create(
                    case_id=case_id, user=member.user, defaults={"role": role}
                )
            AuditEvent.objects.create(
                case_id=case_id,
                actor=request.user,
                action="participant.updated",
                details={"username": member.user.username, "role": role},
            )
    rows = (
        CaseGrant.objects.filter(
            case_id=case_id, user__membership__organization_id=grant.case.organization_id
        )
        .select_related("user")
        .order_by("user__username")
    )
    result = {
        "items": [{"user_id": g.user_id, "username": g.user.username, "role": g.role} for g in rows]
    }
    if grant.role == "coordinator":
        result["available"] = [
            {"user_id": m.user_id, "username": m.user.username}
            for m in Membership.objects.filter(organization_id=grant.case.organization_id)
            .select_related("user")
            .order_by("user__username")[:500]
        ]
    return JsonResponse(result)


@api("GET")
def organization_history(request, organization_id):
    manager(request, organization_id)
    page = max(1, int(request.GET.get("page", 1)))
    rows = (
        OrganizationEvent.objects.filter(organization_id=organization_id)
        .select_related("actor")
        .order_by("-id")
    )
    return JsonResponse(
        {
            "count": rows.count(),
            "page": page,
            "items": [
                {
                    "id": e.id,
                    "action": e.action,
                    "actor": e.actor.username,
                    "details": e.details,
                    "created_at": e.created_at.isoformat(),
                }
                for e in rows[(page - 1) * 50 : page * 50]
            ],
        }
    )


@api("GET", "POST")
def processing(request, case_id):
    grant_for(request, case_id, coordinator=request.method == "POST")
    if request.method == "POST":
        data = body(request)
        with transaction.atomic():
            item = (
                WorkItem.objects.select_for_update()
                .filter(case_id=case_id, pk=data.get("job_id"))
                .first()
            )
            if item is None:
                raise ApiError("Задание не найдено.", 404)
            Case.objects.select_for_update().get(pk=case_id)
            grant_for(request, case_id, coordinator=True)
            if item.state != "failed":
                raise ApiError("Повтор доступен только после завершения неудачных попыток.", 409)
            item.state, item.attempts, item.available_at, item.last_error = (
                "pending",
                0,
                timezone.now(),
                "",
            )
            item.save()
            AuditEvent.objects.create(
                case_id=case_id,
                actor=request.user,
                action="processing.retried",
                details={"job_id": item.id},
            )
    page = max(1, int(request.GET.get("page", 1)))
    rows = WorkItem.objects.filter(case_id=case_id).order_by("-id")
    return JsonResponse(
        {
            "count": rows.count(),
            "page": page,
            "items": [
                {
                    "id": j.id,
                    "kind": j.kind,
                    "state": j.state,
                    "attempts": j.attempts,
                    "last_error": j.last_error,
                    "available_at": j.available_at.isoformat(),
                    "created_at": j.created_at.isoformat(),
                }
                for j in rows[(page - 1) * 25 : page * 25]
            ],
        }
    )
