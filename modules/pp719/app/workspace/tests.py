import io
import tempfile
from pathlib import Path

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client, TestCase, override_settings
from docx import Document

from .models import AuditEvent, Case, CaseGrant, DocumentVersion, Membership, Organization


class WorkspaceTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user("owner", password="Strong-test-pass-719")
        self.other = get_user_model().objects.create_user("other", password="Strong-test-pass-719")
        self.organization = Organization.objects.create(name="Первый клиент")
        self.second = Organization.objects.create(name="Другой клиент")
        Membership.objects.create(user=self.user, organization=self.organization, can_create=True)
        Membership.objects.create(user=self.other, organization=self.second, can_create=True)
        self.case = Case.objects.create(
            organization=self.organization, title="Первое дело", product="Изделие"
        )
        CaseGrant.objects.create(user=self.user, case=self.case, role="coordinator")
        self.client.force_login(self.user)
        temp_root = Path(__file__).resolve().parents[2] / ".runtime" / "tests"
        temp_root.mkdir(parents=True, exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(dir=temp_root)
        self.files = override_settings(MEDIA_ROOT=Path(self.temp.name))
        self.files.enable()
        self.addCleanup(self.temp.cleanup)
        self.addCleanup(self.files.disable)

    def test_anonymous_cannot_read_cases(self):
        self.assertEqual(Client().get("/api/cases").status_code, 401)

    def test_tenant_cannot_discover_case(self):
        self.client.force_login(self.other)
        self.assertEqual(self.client.get("/api/cases").json()["count"], 0)
        for suffix in ["", "/documents", "/history"]:
            self.assertEqual(
                self.client.get(f"/api/cases/{self.case.id}" + suffix).status_code, 404
            )

    def test_membership_without_case_grant_has_no_access(self):
        Membership.objects.create(user=self.other, organization=self.organization)
        self.client.force_login(self.other)
        self.assertEqual(self.client.get(f"/api/cases/{self.case.id}").status_code, 404)

    def test_create_grants_creator_and_records_audit(self):
        response = self.client.post(
            "/api/cases",
            {"organization_id": str(self.organization.id), "title": "Новое", "product": "Изделие"},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 201)
        self.assertTrue(
            CaseGrant.objects.filter(case_id=response.json()["id"], user=self.user).exists()
        )
        self.assertTrue(
            AuditEvent.objects.filter(case_id=response.json()["id"], action="case.created").exists()
        )

    def test_cannot_create_for_other_organization(self):
        response = self.client.post(
            "/api/cases",
            {"organization_id": str(self.second.id), "title": "x", "product": "x"},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 403)

    def test_stale_revision_rejected_without_overwrite(self):
        url = f"/api/cases/{self.case.id}"
        first = self.client.patch(
            url, {"revision": 1, "title": "Новое имя"}, content_type="application/json"
        )
        stale = self.client.patch(
            url, {"revision": 1, "title": "Старое имя"}, content_type="application/json"
        )
        self.assertEqual(first.status_code, 200)
        self.assertEqual(stale.status_code, 409)
        self.case.refresh_from_db()
        self.assertEqual(self.case.title, "Новое имя")
        self.assertEqual(self.case.revision, 2)

    def test_viewer_cannot_change_upload_or_generate(self):
        grant = CaseGrant.objects.get(case=self.case, user=self.user)
        grant.role = "viewer"
        grant.save()
        self.assertEqual(
            self.client.patch(
                f"/api/cases/{self.case.id}",
                {"revision": 1, "title": "x"},
                content_type="application/json",
            ).status_code,
            403,
        )
        self.assertEqual(
            self.client.post(
                f"/api/cases/{self.case.id}/documents",
                {"file": SimpleUploadedFile("x.pdf", b"%PDF-1.4 test")},
            ).status_code,
            403,
        )
        self.assertEqual(self.client.post(f"/api/cases/{self.case.id}/inventory").status_code, 403)

    def upload(self):
        return self.client.post(
            f"/api/cases/{self.case.id}/documents",
            {"file": SimpleUploadedFile("source.pdf", b"%PDF-1.4 test")},
        )

    def test_upload_is_private_and_not_assessed(self):
        response = self.upload()
        self.assertEqual(response.status_code, 201)
        self.assertEqual(response.json()["state"], "quarantine")
        self.assertEqual(
            self.client.get(f"/api/cases/{self.case.id}").json()["assessment"], "not_performed"
        )
        doc = DocumentVersion.objects.get(id=response.json()["id"])
        self.assertTrue((Path(self.temp.name) / doc.storage_key).exists())
        self.client.force_login(self.other)
        self.assertEqual(self.client.get(f"/api/documents/{doc.id}/download").status_code, 404)

    def test_invalid_file_rejected_without_storage(self):
        response = self.client.post(
            f"/api/cases/{self.case.id}/documents",
            {"file": SimpleUploadedFile("pretend.pdf", b"not a pdf")},
        )
        self.assertEqual(response.status_code, 400)
        self.assertFalse(DocumentVersion.objects.exists())
        self.assertEqual(list(Path(self.temp.name).iterdir()), [])

    def test_revoked_membership_blocks_existing_case_grant(self):
        response = self.upload()
        Membership.objects.filter(user=self.user).delete()
        self.assertEqual(
            self.client.get(f"/api/documents/{response.json()['id']}/download").status_code, 404
        )

    def test_inventory_is_valid_draft_with_file_fingerprint(self):
        uploaded = self.upload().json()
        version = DocumentVersion.objects.get(pk=uploaded["id"])
        version.state = "clean"
        version.save()
        version.document.current_version = version
        version.document.save()
        response = self.client.post(f"/api/cases/{self.case.id}/inventory")
        self.assertEqual(response.status_code, 200)
        doc = Document(io.BytesIO(b"".join(response.streaming_content)))
        self.assertIn("ЧЕРНОВИК", " ".join(p.text for p in doc.paragraphs))
        self.assertIn(
            uploaded["sha256"],
            " ".join(cell.text for row in doc.tables[0].rows for cell in row.cells),
        )
        self.assertTrue(
            AuditEvent.objects.filter(case=self.case, action="inventory.generated").exists()
        )

    def test_csrf_required_for_login_and_writes(self):
        secure = Client(enforce_csrf_checks=True)
        self.assertEqual(
            secure.post(
                "/api/login",
                {"username": "owner", "password": "x"},
                content_type="application/json",
            ).status_code,
            403,
        )
        secure.force_login(self.user)
        self.assertEqual(
            secure.post("/api/cases", {}, content_type="application/json").status_code, 403
        )

    def test_invalid_payload_and_method_are_controlled(self):
        self.assertEqual(
            self.client.post("/api/cases", [], content_type="application/json").status_code, 400
        )
        self.assertEqual(self.client.delete(f"/api/cases/{self.case.id}").status_code, 405)

    def test_graph_requires_case_grant(self):
        self.client.force_login(self.other)
        self.assertEqual(self.client.get(f"/api/cases/{self.case.id}/graph").status_code, 404)

    def test_graph_stable_and_tracks_changes(self):
        from .case_graph import build_case_graph

        first = build_case_graph(self.case)
        self.assertEqual(first, build_case_graph(self.case))
        self.case.title = "Changed"
        self.case.save()
        self.assertNotEqual(first["graph_id"], build_case_graph(self.case)["graph_id"])
        response = self.client.get(f"/api/cases/{self.case.id}/graph")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response["Cache-Control"], "private, no-store")

    def test_export_dry_run_and_legacy_adapter(self):
        import os
        from unittest.mock import patch

        from django.core.management import call_command
        from django.core.management.base import CommandError

        output = Path(self.temp.name) / "graph.json"
        call_command("export_case_graph", case=str(self.case.id), output=str(output))
        self.assertTrue(output.exists())
        with (
            patch.dict(os.environ, {"WORKSPACE_ORIENTDB_DATABASE": "legacy"}),
            self.assertRaises(CommandError),
        ):
            call_command(
                "export_case_graph", case=str(self.case.id), output=str(output), apply=True
            )
        with (
            patch.dict(
                os.environ,
                {
                    "WORKSPACE_ORIENTDB_DATABASE": "workspace719_test",
                    "WORKSPACE_ORIENTDB_USER": "writer",
                    "WORKSPACE_ORIENTDB_PASSWORD": "test-only",
                },
            ),
            patch("electromotiv_pipeline.orientdb.OrientDBClient") as adapter,
        ):
            call_command(
                "export_case_graph", case=str(self.case.id), output=str(output), apply=True
            )
            adapter.return_value.save_graph_document.assert_called_once()
            adapter.return_value.ensure_schema.assert_not_called()
