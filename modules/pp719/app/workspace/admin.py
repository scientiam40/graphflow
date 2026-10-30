"""Operator-only read access; organization management uses the scoped product API."""

from django.contrib import admin
from django.contrib.auth import get_user_model
from django.contrib.auth.admin import UserAdmin

from .models import (
    AuditEvent,
    Case,
    CaseGrant,
    Document,
    DocumentVersion,
    GraphPublication,
    Invitation,
    Membership,
    Organization,
    OrganizationEvent,
    ProcessDependency,
    ProcessEvidence,
    ProcessExternalEvent,
    ProcessFormTemplate,
    ProcessNode,
    ProcessPackage,
    ProcessPlan,
    ProcessTemplate,
    WorkItem,
)


class OperatorSite(admin.AdminSite):
    site_header = "Граффлоу 719 · Обслуживание платформы"
    site_title = "Граффлоу 719"
    index_title = "Системное администрирование"
    site_url = "/"

    def has_permission(self, request):
        return request.user.is_active and request.user.is_staff and request.user.is_superuser


site = OperatorSite(name="operator")
site.register(get_user_model(), UserAdmin)


class ReadOnly(admin.ModelAdmin):
    list_per_page = 50
    actions = None

    def has_add_permission(self, request):
        return False

    def has_change_permission(self, request, obj=None):
        return False

    def has_delete_permission(self, request, obj=None):
        return False


for model in [
    Organization,
    Membership,
    Case,
    CaseGrant,
    Document,
    DocumentVersion,
    WorkItem,
    GraphPublication,
    AuditEvent,
    OrganizationEvent,
    Invitation,
]:
    site.register(model, ReadOnly)


for model in [
    ProcessFormTemplate,
    ProcessPlan,
    ProcessNode,
    ProcessDependency,
    ProcessEvidence,
    ProcessPackage,
    ProcessExternalEvent,
    ProcessTemplate,
]:
    site.register(model, ReadOnly)
