"""Authenticate 719 requests using project-scoped assertions from the SSP gateway."""

import base64
import hashlib
import hmac
import json
import time
from uuid import NAMESPACE_URL, UUID, uuid5

from django.conf import settings
from django.contrib.auth import get_user_model
from django.db import transaction
from django.http import JsonResponse

from .models import Case, CaseGrant, Document, DocumentVersion, Membership, Organization


class SspBridgeMiddleware:
    def __init__(self, get_response):
        self.get_response = get_response

    def __call__(self, request):
        if not settings.GRAPHFLOW_UNIFIED or not request.path_info.startswith(
            ("/api/", "/editor/")
        ):
            return self.get_response(request)
        if request.path_info in {"/api/ready", "/api/health"}:
            return self.get_response(request)
        try:
            context = self.context(request)
        except (ValueError, KeyError, TypeError, UnicodeError):
            return JsonResponse({"error": "Войдите в Граффлоу"}, status=401)
        if request.path_info in {
            "/api/login",
            "/api/logout",
            "/api/register",
            "/api/invitations/accept",
        }:
            return JsonResponse(
                {"error": "Используйте общий вход и доступ проекта Граффлоу"}, status=403
            )
        organization_id = UUID(context["company_id"])
        with transaction.atomic():
            organization, _ = Organization.objects.get_or_create(
                id=organization_id,
                defaults={"name": context["company"][:240]},
            )
            if organization.name != context["company"][:240]:
                organization.name = context["company"][:240]
                organization.save(update_fields=["name"])
            user, created = get_user_model().objects.get_or_create(
                username="ssp_" + context["actor"],
                defaults={"first_name": context["name"][:150]},
            )
            if created:
                user.set_unusable_password()
                user.save(update_fields=["password"])
            if user.first_name != context["name"][:150]:
                user.first_name = context["name"][:150]
                user.save(update_fields=["first_name"])
            if not user.is_active:
                return JsonResponse({"error": "Доступ отключён"}, status=403)
            role = context["role"]
            Membership.objects.update_or_create(
                user=user,
                organization=organization,
                defaults={"can_create": role != "viewer", "can_manage": role == "admin"},
            )
            case_role = {"admin": "coordinator", "viewer": "viewer"}.get(role, "contributor")
            cases = Case.objects.filter(organization=organization)
            grants = CaseGrant.objects.filter(user=user, case__organization=organization)
            grants.exclude(role=case_role).update(role=case_role)
            missing = cases.exclude(id__in=grants.values("case_id")).values_list("id", flat=True)
            CaseGrant.objects.bulk_create(
                [CaseGrant(user=user, case_id=case_id, role=case_role) for case_id in missing],
                ignore_conflicts=True,
            )
        request.user = user
        request.ssp_organization_id = organization_id
        request.ssp_context = context
        if not self.in_scope(request, organization_id):
            return JsonResponse(
                {"error": "Дело или документ не найден в текущем проекте"}, status=404
            )
        if role == "viewer" and request.method not in {"GET", "HEAD", "OPTIONS"}:
            return JsonResponse({"error": "Доступ только для просмотра"}, status=403)
        return self.get_response(request)

    @staticmethod
    def context(request):
        encoded = request.headers.get("X-Graphflow-Context", "")
        signature = request.headers.get("X-Graphflow-Signature", "")
        if len(encoded) > 12000 or not settings.SSP_719_BRIDGE_SECRET:
            raise ValueError("missing_context")
        expected = hmac.new(
            settings.SSP_719_BRIDGE_SECRET.encode(),
            encoded.encode(),
            hashlib.sha256,
        ).hexdigest()
        if not hmac.compare_digest(expected, signature):
            raise ValueError("invalid_signature")
        data = json.loads(base64.urlsafe_b64decode(encoded))
        if abs(time.time() - data["timestamp"]) > 60:
            raise ValueError("expired_context")
        path = request.path_info
        if request.META.get("QUERY_STRING"):
            path += "?" + request.META["QUERY_STRING"]
        if data["method"] != request.method or data["path"] != path:
            raise ValueError("invalid_request")
        if data["role"] not in {"admin", "analyst", "expert", "viewer"}:
            raise ValueError("invalid_role")
        for key in ("actor", "project"):
            if not isinstance(data[key], str) or not 1 <= len(data[key]) <= 64:
                raise ValueError("invalid_identity")
        for key in ("company", "name"):
            if not isinstance(data[key], str):
                raise ValueError("invalid_label")
        # Older gateways remain compatible during a rolling update.
        identity = data.get("company_id")
        if identity is not None and not isinstance(identity, str):
            raise ValueError("invalid_company_identity")
        data["company_id"] = str(
            UUID(identity) if identity is not None
            else uuid5(NAMESPACE_URL, "graphflow:ssp:" + data["project"])
        )
        return data

    @staticmethod
    def in_scope(request, organization_id):
        parts = request.path_info.strip("/").split("/")
        if len(parts) < 3:
            return True
        kind, identifier = parts[1:3] if parts[0] == "api" else ("cases", parts[1])
        if kind not in {"cases", "organizations", "documents"}:
            return True
        try:
            identifier = UUID(identifier)
        except ValueError:
            return False
        if kind == "organizations":
            return identifier == organization_id
        model = (
            Case if kind == "cases" else (Document if parts[-1] == "versions" else DocumentVersion)
        )
        field = "organization_id" if kind == "cases" else "case__organization_id"
        return model.objects.filter(pk=identifier, **{field: organization_id}).exists()
