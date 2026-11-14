from django.conf import settings
from django.urls import path
from django.views.static import serve
from workspace import (
    administration,
    approvals,
    company_documents,
    document_workspace,
    graph_gateway,
    guided_documents,
    onboarding,
    process_forms,
    process_views,
    products,
    signing,
    views,
)
from workspace.admin import site

urlpatterns = [
    path("api/cases/<uuid:case_id>/signing", signing.signing),
    path("api/register", onboarding.register),
    path("api/start", onboarding.start),
    path("api/organizations/<uuid:organization_id>/profile", onboarding.company),
    path("api/organizations/<uuid:organization_id>/documents", company_documents.documents),
    path(
        "api/organizations/<uuid:organization_id>/documents/<uuid:document_id>/facts",
        company_documents.facts,
    ),
    path(
        "api/organizations/<uuid:organization_id>/documents/<uuid:document_id>/download",
        company_documents.download,
    ),
    path("api/cases/<uuid:case_id>/route", onboarding.route),
    path("api/cases/<uuid:case_id>/approvals", approvals.approvals),
    path("api/cases/<uuid:case_id>/prepare-stage", guided_documents.prepare_stage),
    path(
        "api/cases/<uuid:case_id>/company-documents/<uuid:document_id>/reuse",
        company_documents.reuse,
    ),
    path("api/cases/<uuid:case_id>/products", products.products),
    path("api/cases/<uuid:case_id>/forms", process_forms.templates),
    path(
        "api/cases/<uuid:case_id>/forms/<uuid:template_id>/workspace", document_workspace.workspace
    ),
    path("api/cases/<uuid:case_id>/forms/<uuid:template_id>/generate", process_forms.generate),
    path("api/cases/<uuid:case_id>/process", process_views.process),
    path(
        "api/cases/<uuid:case_id>/packages/<uuid:package_id>/download",
        process_views.package_download,
    ),
    path("control/", site.urls),
    path("control-static/<path:path>", serve, {"document_root": settings.STATIC_ROOT}),
    path("api/organizations/<uuid:organization_id>/members", administration.members),
    path("api/organizations/<uuid:organization_id>/invitations", administration.invitations),
    path("api/organizations/<uuid:organization_id>/history", administration.organization_history),
    path("api/invitations/accept", administration.accept_invitation),
    path("api/cases/<uuid:case_id>/participants", administration.participants),
    path("api/cases/<uuid:case_id>/processing", administration.processing),
    path("api/ready", graph_gateway.ready),
    path("api/cases/<uuid:case_id>/sync", graph_gateway.sync),
    path("api/cases/<uuid:case_id>/legacy/<path:endpoint>", graph_gateway.gateway),
    path("editor/<uuid:case_id>/", graph_gateway.editor),
    path("api/cases/<uuid:case_id>/graph", views.case_graph),
    path("api/health", views.health),
    path("api/session", views.session),
    path("api/login", views.login_view),
    path("api/logout", views.logout_view),
    path("api/cases", views.cases),
    path("api/cases/<uuid:case_id>", views.case_detail),
    path("api/cases/<uuid:case_id>/documents", views.documents),
    path("api/cases/<uuid:case_id>/inventory", views.inventory),
    path("api/cases/<uuid:case_id>/history", views.history),
    path("api/documents/<uuid:document_id>/download", views.download),
    path("api/documents/<uuid:document_id>/versions", views.versions),
]
