"""Version-bound human decisions. Internal signature queue is not a qualified e-signature."""

from django.db import transaction
from django.http import JsonResponse
from django.utils import timezone

from .models import AuditEvent, Case, CaseGrant, DocumentApproval, DocumentVersion
from .views import ApiError, api, body, grant_for, text


@api("GET", "POST")
def approvals(request, case_id):
    grant = grant_for(request, case_id)
    if request.method == "POST":
        data = body(request)
        with transaction.atomic():
            case = Case.objects.select_for_update().get(pk=case_id)
            grant = grant_for(request, case_id)
            action = text(data, "action", 30)
            if action == "request":
                if grant.role != "coordinator":
                    raise ApiError("Направляет на согласование координатор.", 403)
                version = (
                    DocumentVersion.objects.select_related("document")
                    .filter(pk=data.get("version_id"), case=case, state="clean")
                    .first()
                )
                reviewer = CaseGrant.objects.filter(
                    case=case,
                    user_id=data.get("reviewer_id"),
                    role__in=["coordinator", "contributor"],
                    user__is_active=True,
                    user__membership__organization=case.organization,
                ).first()
                if not version or version.document.current_version_id != version.id or not reviewer:
                    raise ApiError(
                        "Нужны актуальный проверенный документ и проверяющий с доступом к делу."
                    )
                approval, created = DocumentApproval.objects.get_or_create(
                    version=version, reviewer=reviewer.user, defaults={"requested_by": request.user}
                )
                if not created:
                    raise ApiError("Эта версия уже направлена данному проверяющему.", 409)
            elif action in ["approved", "returned"]:
                approval = (
                    DocumentApproval.objects.select_for_update()
                    .select_related("version__document")
                    .filter(
                        pk=data.get("approval_id"),
                        version__case=case,
                        reviewer=request.user,
                        state="pending",
                    )
                    .first()
                )
                if not approval or grant.role == "viewer":
                    raise ApiError("Согласование недоступно.", 403)
                if (
                    approval.version.state != "clean"
                    or approval.version.document.current_version_id != approval.version_id
                ):
                    raise ApiError("Версия изменилась. Согласуйте новый документ.", 409)
                approval.comment = text(data, "comment", 6000, required=action == "returned")
                approval.state, approval.decided_at = action, timezone.now()
                approval.save()
            else:
                raise ApiError("Неизвестное действие согласования.")
            AuditEvent.objects.create(
                case=case,
                actor=request.user,
                action="approval." + action,
                details={"approval_id": str(approval.id), "version_id": str(approval.version_id)},
            )
    rows = (
        DocumentApproval.objects.filter(version__case_id=case_id)
        .select_related("version", "reviewer", "version__document")
        .order_by("-created_at")
    )
    return JsonResponse(
        {
            "items": [
                {
                    "id": str(a.id),
                    "version_id": str(a.version_id),
                    "name": a.version.original_name,
                    "reviewer": a.reviewer.username,
                    "state": a.state,
                    "comment": a.comment,
                    "can_decide": a.reviewer_id == request.user.id
                    and a.state == "pending"
                    and grant.role != "viewer",
                    "current": a.version.document.current_version_id == a.version_id,
                }
                for a in rows[:200]
            ]
        }
    )
