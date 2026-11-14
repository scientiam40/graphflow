import io
import os
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

from django.core.management import call_command
from django.test import TestCase
from docx import Document as Word

from .models import (
    Case,
    DocumentVersion,
    GeneratedForm,
    ProcessFormTemplate,
    ProcessPackage,
    WorkItem,
)
from .tests_platform import PlatformTests


class FormWorkspaceTests(TestCase):
    def setUp(self):
        PlatformTests.setUp(self)
        self.base = f"/api/cases/{self.case.id}/forms"

    def post(self, url, data):
        return self.client.post(url, data, content_type="application/json")

    def library(self):
        self.assertEqual(self.post(self.base, {"action": "library.install"}).status_code, 200)
        return self.client.get(self.base).json()

    def save_payload(self):
        data = self.library()
        template = next(t for t in data["items"] if t["builtin_key"] == "checklist-v1")
        DocumentVersion.objects.filter(pk=template["version_id"]).update(state="clean")
        payload = {
            "save": True,
            "request_id": str(uuid4()),
            "revision": data["revision"],
            "values": {
                k: data["defaults"].get(k) or "Учебное значение" for k in template["placeholders"]
            },
        }
        return self.base + "/" + template["id"] + "/generate", payload

    def test_library_is_idempotent_and_files_are_quarantined(self):
        self.library()
        self.library()
        self.assertEqual(ProcessFormTemplate.objects.count(), 6)
        self.assertEqual(DocumentVersion.objects.count(), 6)
        self.assertEqual(WorkItem.objects.filter(kind="scan").count(), 6)
        self.assertFalse(DocumentVersion.objects.exclude(state="quarantine").exists())

    def test_saved_draft_has_provenance_and_requires_scan(self):
        url, payload = self.save_payload()
        response = self.post(url, payload)
        self.assertEqual(response.status_code, 201, response.content)
        draft = GeneratedForm.objects.get()
        self.assertEqual(draft.values, payload["values"])
        self.assertEqual(draft.source_revision, payload["revision"])
        self.assertEqual(draft.template_sha256, draft.template.version.sha256)
        self.assertEqual(draft.source_snapshot["defaults"]["product.name"], "Product")
        download_url = response.json()["download_url"]
        self.assertTrue(download_url.startswith("/719/api/documents/"))
        # The gateway removes /719 before forwarding to Django.
        self.assertEqual(self.client.get(download_url.removeprefix("/719")).status_code, 423)
        self.assertTrue(
            WorkItem.objects.filter(
                kind="scan", payload__document_id=str(draft.version_id)
            ).exists()
        )
        from django.conf import settings

        word = Word(settings.MEDIA_ROOT / draft.version.storage_key)
        self.assertNotIn("{{", "\n".join(p.text for p in word.paragraphs))

    def test_retry_does_not_duplicate_and_changed_request_is_rejected(self):
        url, payload = self.save_payload()
        first = self.post(url, payload)
        second = self.post(url, payload)
        self.assertEqual(first.json()["id"], second.json()["id"])
        self.assertEqual(GeneratedForm.objects.count(), 1)
        payload["values"]["document.author"] = "Другой автор"
        self.assertEqual(self.post(url, payload).status_code, 409)

    def test_stale_case_does_not_create_a_file(self):
        url, payload = self.save_payload()
        Case.objects.filter(pk=self.case.pk).update(revision=88)
        from django.conf import settings

        before = set(Path(settings.MEDIA_ROOT).iterdir())
        self.assertEqual(self.post(url, payload).status_code, 409)
        self.assertFalse(GeneratedForm.objects.exists())
        self.assertEqual(set(Path(settings.MEDIA_ROOT).iterdir()), before)

    def test_failed_database_write_removes_generated_file(self):
        url, payload = self.save_payload()
        from django.conf import settings

        before = set(Path(settings.MEDIA_ROOT).iterdir())
        with (
            patch(
                "workspace.process_forms.GeneratedForm.objects.create",
                side_effect=RuntimeError("test rollback"),
            ),
            self.assertRaises(RuntimeError),
        ):
            self.post(url, payload)
        self.assertEqual(DocumentVersion.objects.count(), 6)
        self.assertEqual(set(Path(settings.MEDIA_ROOT).iterdir()), before)

    def test_infected_template_viewer_and_foreign_user_are_blocked(self):
        url, payload = self.save_payload()
        template = ProcessFormTemplate.objects.get(builtin_key="checklist-v1")
        DocumentVersion.objects.filter(pk=template.version_id).update(state="infected")
        self.assertEqual(self.post(url, payload).status_code, 400)
        self.grant.role = "viewer"
        self.grant.save()
        self.assertEqual(self.post(url, payload).status_code, 403)
        self.assertEqual(self.post(self.base, {"action": "library.install"}).status_code, 403)
        self.client.force_login(self.other)
        self.assertEqual(self.client.get(self.base).status_code, 404)
        self.assertEqual(self.post(url, payload).status_code, 404)

    def test_demo_does_not_reset_cases_or_expand_admin_access(self):
        with patch.dict(
            os.environ, {"GRAPHFLOW_DEV": "1", "WORKSPACE_ORIENTDB_DATABASE": "workspace719_stage"}
        ):
            for _ in range(2):
                call_command(
                    "prepare_demo719",
                    username=self.user.username,
                    organization=str(self.org.id),
                    stdout=io.StringIO(),
                )
        self.assertEqual(Case.objects.count(), 4)
        self.assertEqual(ProcessFormTemplate.objects.count(), 18)
        self.user.refresh_from_db()
        self.assertFalse(self.user.is_staff)
        self.assertFalse(self.user.is_superuser)
        self.case.refresh_from_db()
        self.assertEqual(self.case.title, "Case")

    def test_finalized_demo_has_downloadable_package_and_is_repeatable(self):
        with patch.dict(
            os.environ, {"GRAPHFLOW_DEV": "1", "WORKSPACE_ORIENTDB_DATABASE": "workspace719_stage"}
        ):
            call_command(
                "prepare_demo719",
                username=self.user.username,
                organization=str(self.org.id),
                stdout=io.StringIO(),
            )
            for version in DocumentVersion.objects.all():
                version.state = "clean"
                version.save()
                version.document.current_version = version
                version.document.save()
            for _ in range(2):
                call_command(
                    "prepare_demo719",
                    username=self.user.username,
                    organization=str(self.org.id),
                    finalize=True,
                    stdout=io.StringIO(),
                )
        self.assertEqual(GeneratedForm.objects.count(), 3)
        self.assertEqual(ProcessPackage.objects.count(), 1)
        package = ProcessPackage.objects.get()
        response = self.client.get(f"/api/cases/{package.case_id}/packages/{package.id}/download")
        self.assertEqual(response.status_code, 200)
        from zipfile import ZipFile

        content = b"".join(response.streaming_content)
        with ZipFile(io.BytesIO(content)) as archive:
            self.assertIn("package-passport-draft.docx", archive.namelist())
        ready = Case.objects.get(title="ДЕМО 719 · Комплект к согласованию")
        workflow = self.client.get(f"/api/cases/{ready.id}/process").json()
        response = self.post(
            f"/api/cases/{ready.id}/process",
            {"action": "package.create", "revision": workflow["plan"]["revision"]},
        )
        self.assertEqual(response.status_code, 200, response.content)
        package = ProcessPackage.objects.get(case=ready)
        source_ids = {str(key) for key in ready.form_templates.values_list("version_id", flat=True)}
        self.assertFalse(
            source_ids.intersection(row["id"] for row in package.snapshot["documents"])
        )
        self.assertTrue(package.snapshot["documents"])
