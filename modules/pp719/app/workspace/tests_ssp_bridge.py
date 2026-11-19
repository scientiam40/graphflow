import base64
import hashlib
import hmac
import json
import time
from uuid import NAMESPACE_URL, uuid5

from django.db import connection
from django.test import TestCase, override_settings
from django.test.utils import CaptureQueriesContext

from .models import Case, CaseGrant, Membership, Organization

SECRET = "test-only-internal-bridge-" + "x" * 40


@override_settings(GRAPHFLOW_UNIFIED=True, SSP_719_BRIDGE_SECRET=SECRET)
class SspBridgeTests(TestCase):
    def headers(
        self,
        path,
        method="GET",
        project="project-a",
        role="admin",
        timestamp=None,
        company="Компания ССП",
        company_id=None,
    ):
        context = dict(
            actor="ssp-actor",
            name="Админ",
            company=company,
            project=project,
            role=role,
            method=method,
            path=path,
            timestamp=timestamp or int(time.time()),
        )
        if company_id is not None:
            context["company_id"] = company_id
        encoded = base64.urlsafe_b64encode(json.dumps(context).encode()).decode()
        return {
            "HTTP_X_GRAPHFLOW_CONTEXT": encoded,
            "HTTP_X_GRAPHFLOW_SIGNATURE": hmac.new(
                SECRET.encode(),
                encoded.encode(),
                hashlib.sha256,
            ).hexdigest(),
        }

    def test_company_name_follows_current_project_without_merging_organizations(self):
        path = "/api/session"
        self.client.get(path, **self.headers(path))
        organization = Organization.objects.get()
        case = Case.objects.create(organization=organization, title="Сохраняем", product="Изделие")
        self.client.get(path, **self.headers(path, company="Новое название"))
        organization.refresh_from_db()
        self.assertEqual(organization.name, "Новое название")
        self.assertEqual(Case.objects.get(pk=case.pk).organization_id, organization.id)
        self.client.get(path, **self.headers(path, project="project-b", company="Новое название"))
        self.assertEqual(Organization.objects.count(), 2)

    def test_explicit_company_identity_preserves_existing_cases(self):
        path = "/api/session"
        self.client.get(path, **self.headers(path))
        organization = Organization.objects.get()
        case = Case.objects.create(organization=organization, title="Сохраняем", product="Изделие")
        identity = str(uuid5(NAMESPACE_URL, "graphflow:ssp:project-a"))
        response = self.client.get(path, **self.headers(path, company_id=identity))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(Organization.objects.count(), 1)
        self.assertEqual(Case.objects.get(pk=case.pk).organization_id, organization.id)
        for invalid in ("bad-uuid", 1, {}):
            response = self.client.get(path, **self.headers(path, company_id=invalid))
            self.assertEqual(response.status_code, 401)

    def test_two_projects_of_one_company_reuse_user_organization_and_cases(self):
        from django.contrib.auth import get_user_model

        path = "/api/session"
        self.client.get(path, **self.headers(path))
        organization = Organization.objects.get()
        case = Case.objects.create(organization=organization, title="Общее дело", product="Изделие")
        response = self.client.get(
            path, **self.headers(path, project="second-project", company_id=str(organization.id))
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(get_user_model().objects.count(), 1)
        self.assertEqual(Organization.objects.count(), 1)
        path = f"/api/cases/{case.id}"
        self.assertEqual(
            self.client.get(
                path,
                **self.headers(path, project="second-project", company_id=str(organization.id)),
            ).status_code,
            200,
        )
        self.assertEqual(
            self.client.get(path, **self.headers(path, project="foreign-company")).status_code, 404
        )

    def test_grant_queries_do_not_grow_with_number_of_cases_and_downgrade_all(self):
        path = "/api/session"
        self.client.get(path, **self.headers(path))
        organization = Organization.objects.get()
        with CaptureQueriesContext(connection) as small:
            self.client.get(path, **self.headers(path))
        Case.objects.bulk_create(
            [
                Case(organization=organization, title=f"Дело {i}", product="Изделие")
                for i in range(30)
            ]
        )
        with CaptureQueriesContext(connection) as many:
            response = self.client.get(path, **self.headers(path))
        self.assertEqual(response.status_code, 200)
        self.assertLessEqual(len(many), len(small) + 3)
        self.assertEqual(CaseGrant.objects.count(), 30)
        self.client.get(path, **self.headers(path, role="viewer"))
        self.assertEqual(CaseGrant.objects.filter(role="viewer").count(), 30)

    def test_requires_valid_assertion_and_expiry(self):
        self.assertEqual(self.client.get("/api/session").status_code, 401)
        self.assertEqual(
            self.client.get(
                "/api/session",
                **self.headers("/api/session", timestamp=1),
            ).status_code,
            401,
        )
        headers = self.headers("/api/session")
        headers["HTTP_X_GRAPHFLOW_SIGNATURE"] = "forged"
        self.assertEqual(self.client.get("/api/session", **headers).status_code, 401)

    def test_one_identity_and_current_project_organization(self):
        response = self.client.get("/api/session", **self.headers("/api/session"))
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["username"], "Админ")
        self.assertEqual(len(response.json()["organizations"]), 1)
        self.client.get("/api/session", **self.headers("/api/session", project="project-b"))
        response = self.client.get("/api/session", **self.headers("/api/session"))
        self.assertEqual(len(response.json()["organizations"]), 1)
        self.assertEqual(Membership.objects.count(), 2)

    def test_cross_project_case_and_creation_are_blocked(self):
        self.client.get("/api/session", **self.headers("/api/session"))
        organization = Organization.objects.get()
        case = Case.objects.create(organization=organization, title="Дело", product="Продукт")
        path = f"/api/cases/{case.id}"
        self.assertEqual(self.client.get(path, **self.headers(path)).status_code, 200)
        self.assertEqual(
            self.client.get(
                path,
                **self.headers(path, project="project-b"),
            ).status_code,
            404,
        )
        self.assertEqual(
            self.client.post(
                "/api/cases",
                {"organization_id": str(organization.id), "title": "X", "product": "Y"},
                content_type="application/json",
                **self.headers("/api/cases", "POST", project="project-b"),
            ).status_code,
            403,
        )

    def test_role_downgrade_and_assertion_cannot_be_reused_on_other_route(self):
        self.client.get("/api/session", **self.headers("/api/session"))
        case = Case.objects.create(
            organization=Organization.objects.get(), title="Дело", product="X"
        )
        path = f"/api/cases/{case.id}"
        self.client.get(path, **self.headers(path))
        self.assertEqual(CaseGrant.objects.get().role, "coordinator")
        self.client.get(path, **self.headers(path, role="viewer"))
        self.assertEqual(CaseGrant.objects.get().role, "viewer")
        self.assertEqual(
            self.client.post(
                "/api/cases",
                {},
                content_type="application/json",
                **self.headers("/api/cases", "POST", role="viewer"),
            ).status_code,
            403,
        )
        self.assertEqual(self.client.get(path, **self.headers("/api/session")).status_code, 401)
