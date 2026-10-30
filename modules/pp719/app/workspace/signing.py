"""Internal handoff of an immutable package; external signing is recorded, not emulated."""

from django.db import transaction
from django.http import JsonResponse
from django.utils import timezone

from .models import AuditEvent, Case, CaseGrant, ProcessPackage, SigningHandoff
from .views import ApiError, api, body, grant_for, text


@api("GET", "POST")
def signing(request, case_id):
    grant = grant_for(request, case_id)
    if request.method == "POST":
        data = body(request)
        with transaction.atomic():
            case = Case.objects.select_for_update().get(pk=case_id)
            grant = grant_for(request, case_id)
            action = text(data, "action", 30)
            if action == "assign":
                if grant.role != "coordinator":
                    raise ApiError("Передачу назначает координатор.", 403)
                package = ProcessPackage.objects.filter(
                    pk=data.get("package_id"), case=case
                ).first()
                signer = CaseGrant.objects.filter(
                    case=case,
                    user_id=data.get("signer_id"),
                    role__in=["coordinator", "contributor"],
                    user__membership__organization=case.organization,
                    user__is_active=True,
                ).first()
                if not package or not signer:
                    raise ApiError("Выберите зафиксированный комплект и участника дела.")
                handoff, created = SigningHandoff.objects.get_or_create(
                    package=package, signer=signer.user, defaults={"requested_by": request.user}
                )
                if not created:
                    raise ApiError("Этот комплект уже передан данному сотруднику.", 409)
            elif action == "record":
                handoff = (
                    SigningHandoff.objects.select_for_update()
                    .filter(
                        pk=data.get("handoff_id"),
                        package__case=case,
                        signer=request.user,
                        state="queued",
                    )
                    .first()
                )
                if not handoff or grant.role == "viewer":
                    raise ApiError("Задание недоступно.", 403)
                handoff.reference = text(data, "reference", 240)
                handoff.state, handoff.recorded_at = "recorded", timezone.now()
                handoff.save()
            else:
                raise ApiError("Неизвестное действие.")
            AuditEvent.objects.create(
                case=case,
                actor=request.user,
                action="signing." + action,
                details={"handoff_id": str(handoff.id), "package_id": str(handoff.package_id)},
            )
    rows = (
        SigningHandoff.objects.filter(package__case=grant.case)
        .select_related("package", "signer")
        .order_by("-created_at")
    )
    return JsonResponse(
        {
            "items": [
                {
                    "id": str(h.id),
                    "package_id": str(h.package_id),
                    "sha256": h.package.sha256,
                    "signer": h.signer.username,
                    "state": h.state,
                    "reference": h.reference,
                    "can_record": h.signer_id == request.user.id
                    and h.state == "queued"
                    and grant.role != "viewer",
                }
                for h in rows[:100]
            ]
        }
    )
