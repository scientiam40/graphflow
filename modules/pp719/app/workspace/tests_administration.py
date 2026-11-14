import hashlib
from datetime import timedelta
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client, TestCase
from django.utils import timezone

from .models import (
    CaseGrant,
    DocumentVersion,
    GraphPublication,
    Invitation,
    Membership,
    Organization,
    WorkItem,
)
from .tests_platform import PlatformTests
from .work import enqueue_graph, process_one


class AdministrationTests(TestCase):
    def setUp(self):
        PlatformTests.setUp(self)
        self.member = Membership.objects.get(user=self.user, organization=self.org)
        self.member.can_manage = True
        self.member.save()
        self.base = f"/api/organizations/{self.org.id}"

    def post(self, path, data):
        return self.client.post(path, data, content_type="application/json")

    def test_organization_admin_is_tenant_scoped(self):
        second = Organization.objects.create(name="Other tenant")
        self.assertEqual(
            self.client.get(f"/api/organizations/{second.id}/members").status_code, 404
        )
        self.client.force_login(self.other)
        self.assertEqual(self.client.get(self.base + "/members").status_code, 404)
        self.assertEqual(self.client.get("/control/").status_code, 302)

    def test_last_manager_cannot_be_removed_or_demoted(self):
        self.assertEqual(
            self.post(
                self.base + "/members", {"membership_id": self.member.id, "remove": True}
            ).status_code,
            409,
        )
        self.assertEqual(
            self.post(
                self.base + "/members",
                {"membership_id": self.member.id, "can_create": True, "can_manage": False},
            ).status_code,
            409,
        )
        self.member.refresh_from_db()
        self.assertTrue(self.member.can_manage)

    def test_staff_without_superuser_cannot_use_operator_panel(self):
        self.user.is_staff = True
        self.user.save()
        self.assertEqual(self.client.get("/control/").status_code, 302)
        self.user.is_superuser = True
        self.user.save()
        self.assertEqual(self.client.get("/control/").status_code, 200)

    def test_invitation_is_one_time_and_does_not_grant_case_access(self):
        issued = self.post(self.base + "/invitations", {})
        self.assertEqual(issued.status_code, 201)
        token = issued.json()["link"].split("invite=")[1]
        invitation = Invitation.objects.get(pk=issued.json()["id"])
        self.assertEqual(invitation.token_hash, hashlib.sha256(token.encode()).hexdigest())
        self.client.force_login(self.other)
        self.assertEqual(self.post("/api/invitations/accept", {"token": token}).status_code, 200)
        self.assertEqual(self.post("/api/invitations/accept", {"token": token}).status_code, 410)
        self.assertTrue(
            Membership.objects.filter(
                user=self.other, organization=self.org, can_manage=False, can_create=False
            ).exists()
        )
        self.assertEqual(self.client.get(f"/api/cases/{self.case.id}").status_code, 404)
        self.assertFalse(get_user_model().objects.get(pk=self.other.pk).is_staff)

    def test_expired_and_revoked_invites_rejected(self):
        for expired in [True, False]:
            issued = self.post(self.base + "/invitations", {}).json()
            if expired:
                Invitation.objects.filter(pk=issued["id"]).update(
                    expires_at=timezone.now() - timedelta(seconds=1)
                )
            else:
                self.assertEqual(
                    self.post(self.base + "/invitations", {"revoke": issued["id"]}).status_code, 200
                )
            anonymous = Client()
            self.assertEqual(
                anonymous.post(
                    "/api/invitations/accept",
                    {"token": issued["link"].split("invite=")[1]},
                    content_type="application/json",
                ).status_code,
                410,
            )

    def test_invitation_registers_new_account_without_elevation(self):
        issued = self.post(self.base + "/invitations", {}).json()
        anonymous = Client()
        response = anonymous.post(
            "/api/invitations/accept",
            {
                "token": issued["link"].split("invite=")[1],
                "username": "new-colleague",
                "password": "Colleague-password-719-strong",
            },
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200)
        self.assertTrue(anonymous.get("/api/session").json()["authenticated"])
        self.assertFalse(get_user_model().objects.get(username="new-colleague").is_superuser)

    def test_participant_must_be_member_and_last_coordinator_survives(self):
        path = f"/api/cases/{self.case.id}/participants"
        self.assertEqual(
            self.post(path, {"user_id": self.other.id, "role": "viewer"}).status_code, 404
        )
        self.assertEqual(
            self.post(path, {"user_id": self.user.id, "role": "viewer"}).status_code, 409
        )
        Membership.objects.create(user=self.other, organization=self.org)
        self.assertEqual(
            self.post(path, {"user_id": self.other.id, "role": "viewer"}).status_code, 200
        )
        self.client.force_login(self.other)
        self.assertEqual(self.client.get(f"/api/cases/{self.case.id}").status_code, 200)
        self.assertEqual(
            self.post(path, {"user_id": self.other.id, "role": "coordinator"}).status_code, 403
        )

    def test_cannot_remove_sole_case_coordinator(self):
        Membership.objects.create(user=self.other, organization=self.org, can_manage=True)
        self.client.force_login(self.other)
        self.assertEqual(
            self.post(
                self.base + "/members", {"membership_id": self.member.id, "remove": True}
            ).status_code,
            409,
        )
        CaseGrant.objects.create(case=self.case, user=self.other, role="coordinator")
        self.assertEqual(
            self.post(
                self.base + "/members", {"membership_id": self.member.id, "remove": True}
            ).status_code,
            200,
        )
        self.assertFalse(CaseGrant.objects.filter(case=self.case, user=self.user).exists())

    def test_retry_is_coordinator_only_and_scoped_to_case(self):
        job = WorkItem.objects.create(case=self.case, kind="graph", state="failed", attempts=8)
        path = f"/api/cases/{self.case.id}/processing"
        self.grant.role = "viewer"
        self.grant.save()
        self.assertEqual(self.post(path, {"job_id": job.pk}).status_code, 403)
        self.grant.role = "coordinator"
        self.grant.save()
        self.assertEqual(self.post(path, {"job_id": job.pk}).status_code, 200)
        self.assertEqual(self.post(path, {"job_id": job.pk}).status_code, 409)
        job.refresh_from_db()
        self.assertEqual((job.state, job.attempts), ("pending", 0))

    def test_overlay_failure_does_not_publish_incomplete_snapshot(self):
        GraphPublication.objects.create(case=self.case, graph_id="old", work_id=0)
        enqueue_graph(self.case)
        with (
            patch("workspace.work.write_graph", return_value="new"),
            patch(
                "workspace.graph_state.carry_editor_state",
                side_effect=RuntimeError("readback_failed"),
            ),
        ):
            process_one()
        self.assertEqual(GraphPublication.objects.get(case=self.case).graph_id, "old")
        self.assertEqual(WorkItem.objects.get().state, "pending")

    def test_versions_keep_previous_clean_file_and_stable_graph_node(self):
        from .case_graph import build_case_graph

        path = f"/api/cases/{self.case.id}/documents"
        first = self.client.post(
            path, {"file": SimpleUploadedFile("one.pdf", b"%PDF-1.4 old")}
        ).json()
        with patch("workspace.work.scan_file", return_value="clean"):
            process_one()
        old_node = build_case_graph(self.case)["nodes"][-1]["id"]
        uploaded = self.client.post(
            path,
            {
                "file": SimpleUploadedFile("two.pdf", b"%PDF-1.4 new"),
                "document_id": first["document_id"],
                "expected_version": "1",
            },
        )
        self.assertEqual(uploaded.status_code, 201)
        second = uploaded.json()
        self.assertEqual(second["number"], 2)
        self.assertEqual(second["current_version_id"], first["id"])
        self.assertEqual(self.client.get(path).json()["count"], 1)
        self.assertEqual(
            self.client.get("/api/documents/" + first["document_id"] + "/versions").json()["count"],
            2,
        )
        self.assertEqual(build_case_graph(self.case)["nodes"][-1]["id"], old_node)
        self.assertEqual(
            self.client.post(
                path,
                {
                    "file": SimpleUploadedFile("stale.pdf", b"%PDF-stale"),
                    "document_id": first["document_id"],
                    "expected_version": "1",
                },
            ).status_code,
            409,
        )
        WorkItem.objects.filter(kind="graph").update(state="done")
        with patch("workspace.work.scan_file", return_value="infected"):
            process_one()
        self.assertEqual(
            DocumentVersion.objects.get(pk=first["id"]).document.current_version_id,
            DocumentVersion.objects.get(pk=first["id"]).id,
        )
        self.assertEqual(DocumentVersion.objects.get(pk=second["id"]).state, "infected")
        self.assertEqual(
            self.client.get("/api/documents/" + second["id"] + "/download").status_code, 423
        )

    def test_version_upload_cannot_attach_to_another_case(self):
        path = f"/api/cases/{self.case.id}/documents"
        foreign = self.client.post(
            path, {"file": SimpleUploadedFile("one.pdf", b"%PDF-1.4 old")}
        ).json()
        from .models import Case

        second = Case.objects.create(organization=self.org, title="Second", product="Product")
        CaseGrant.objects.create(user=self.user, case=second, role="coordinator")
        self.assertEqual(
            self.client.post(
                f"/api/cases/{second.id}/documents",
                {
                    "file": SimpleUploadedFile("two.pdf", b"%PDF-1.4 new"),
                    "document_id": foreign["document_id"],
                    "expected_version": "1",
                },
            ).status_code,
            404,
        )
