import base64
import hashlib
import hmac
import json
import time

from django.test import TestCase, override_settings

from .models import Case, CaseGrant, Membership, Organization

SECRET = "test-only-internal-bridge-" + "x" * 40


@override_settings(GRAPHFLOW_UNIFIED=True, SSP_719_BRIDGE_SECRET=SECRET)
class SspBridgeTests(TestCase):
    def headers(self, path, method="GET", project="project-a", role="admin", timestamp=None):
        context = dict(
            actor="ssp-actor",
            name="Админ",
            company="Компания ССП",
            project=project,
            role=role,
            method=method,
            path=path,
            timestamp=timestamp or int(time.time()),
        )
        encoded = base64.urlsafe_b64encode(json.dumps(context).encode()).decode()
        return {
            "HTTP_X_GRAPHFLOW_CONTEXT": encoded,
            "HTTP_X_GRAPHFLOW_SIGNATURE": hmac.new(
                SECRET.encode(),
                encoded.encode(),
                hashlib.sha256,
            ).hexdigest(),
        }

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
