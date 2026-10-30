import io

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase
from docx import Document as Word

from . import tests_form_workspace, tests_platform
from .models import DocumentVersion, FormEdit, GeneratedForm, ProcessFormTemplate


class DocumentWorkspaceTests(TestCase):
    def setUp(self):
        tests_platform.PlatformTests.setUp(self)
        self.base = f"/api/cases/{self.case.id}/forms"
        self.post(self.base, {"action": "library.install"})
        self.template = ProcessFormTemplate.objects.select_related("version").get(
            builtin_key="passport-v1"
        )
        self.url = self.base + f"/{self.template.id}/workspace"

    def post(self, url, data):
        return self.client.post(url, data, content_type="application/json")

    def edit(self, values=None, expected=0):
        return self.post(
            self.url,
            {
                "action": "edit.save",
                "template_version_id": str(self.template.version_id),
                "expected_edit": expected,
                "values": values or {key: "" for key in self.template.placeholders},
            },
        )

    def test_incomplete_edit_survives_reload_and_conflicts_do_not_overwrite(self):
        first = self.edit()
        self.assertEqual(first.status_code, 200, first.content)
        self.assertEqual(first.json()["edit_number"], 1)
        self.assertTrue(all(value == "" for value in first.json()["values"].values()))
        self.assertEqual(self.edit().status_code, 409)
        self.assertEqual(FormEdit.objects.count(), 1)
        self.assertEqual(self.edit(expected=1).status_code, 200)
        history = self.client.get(self.url).json()
        self.assertEqual([edit["number"] for edit in history["edits"]], [2, 1])

    def test_dashboard_counts_latest_projects_and_saved_edits_invalidate_them(self):
        url, payload = tests_form_workspace.FormWorkspaceTests.save_payload(self)
        response = self.post(url, payload)
        self.assertEqual(response.status_code, 201)
        draft = GeneratedForm.objects.get()
        DocumentVersion.objects.filter(pk=draft.version_id).update(state="clean")
        before = self.client.get(self.base).json()
        self.assertEqual(before["dashboard"]["documents_done"], 1)
        self.assertEqual(before["dashboard"]["documents_total"], 5)
        self.assertEqual(before["dashboard"]["uploaded"], 0)
        self.assertFalse(before["dashboard"]["ready"])
        values = dict(draft.values)
        values["document.content"] = "Изменённый текст"
        result = self.post(
            self.base + f"/{draft.template_id}/workspace",
            {
                "action": "edit.save",
                "template_version_id": str(draft.template.version_id),
                "expected_edit": 0,
                "values": values,
            },
        )
        self.assertEqual(result.status_code, 200)
        after = self.client.get(self.base).json()
        self.assertEqual(after["dashboard"]["documents_done"], 0)
        row = next(row for row in after["checklist"] if row["id"] == str(draft.template_id))
        self.assertEqual(row["status"], "outdated")

    def library(self):
        return tests_form_workspace.FormWorkspaceTests.library(self)

    def test_template_replacement_keeps_downloadable_history_and_checks_concurrency(self):
        word = Word()
        word.add_paragraph("Изделие: {{product.name}}")
        stream = io.BytesIO()
        word.save(stream)
        uploaded = self.client.post(
            f"/api/cases/{self.case.id}/documents",
            {"file": SimpleUploadedFile("new-template.docx", stream.getvalue())},
        ).json()
        DocumentVersion.objects.filter(pk=uploaded["id"]).update(state="clean")
        payload = {
            "action": "template.replace",
            "version_id": uploaded["id"],
            "template_version_id": str(self.template.version_id),
        }
        response = self.post(self.url, payload)
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(len(response.json()["templates"]), 2)
        self.assertEqual(sum(row["current"] for row in response.json()["templates"]), 1)
        self.assertEqual(self.post(self.url, payload).status_code, 409)
        self.assertEqual(self.client.get(self.base).json()["dashboard"]["uploaded"], 0)
        self.assertTrue(DocumentVersion.objects.filter(pk=self.template.version_id).exists())

    def test_permissions_and_case_isolation(self):
        self.grant.role = "viewer"
        self.grant.save()
        self.assertEqual(self.edit().status_code, 403)
        self.assertEqual(self.client.get(self.url).status_code, 200)
        self.client.force_login(self.other)
        self.assertEqual(self.client.get(self.url).status_code, 404)
        self.assertEqual(self.edit().status_code, 404)

    def test_wrong_template_revision_does_not_create_an_edit(self):
        self.template.version_id = "00000000-0000-0000-0000-000000000000"
        self.assertEqual(self.edit().status_code, 409)
        self.assertFalse(FormEdit.objects.exists())

    def test_autofilled_fields_do_not_make_an_empty_application_look_complete(self):
        from .process_engine import seed

        seed(self.case)
        result = self.client.get(self.base).json()
        self.assertLessEqual(result["dashboard"]["percent"], 10)
        self.assertEqual(result["dashboard"]["documents_done"], 0)
        self.assertEqual(result["dashboard"]["tasks_done"], 0)
        self.assertEqual(len(result["materials"]), result["dashboard"]["stages_total"])
        self.assertTrue(all(not row["evidence"] for row in result["materials"]))

    def test_template_registration_retry_does_not_duplicate_it(self):
        DocumentVersion.objects.filter(pk=self.template.version_id).update(state="clean")
        payload = {"title": "Пользовательский шаблон", "version_id": str(self.template.version_id)}
        for _ in range(2):
            self.assertEqual(self.post(self.base, payload).status_code, 200)
        self.assertEqual(ProcessFormTemplate.objects.filter(title=payload["title"]).count(), 1)

    def test_graph_includes_missing_documents_and_stage_materials_without_dangling_edges(self):
        from .case_graph import build_case_graph
        from .process_engine import seed

        seed(self.case)
        graph = build_case_graph(self.case)
        ids = [node["id"] for node in graph["nodes"]]
        self.assertEqual(len(ids), len(set(ids)))
        self.assertEqual(sum(key.startswith("form-") for key in ids), 6)
        self.assertTrue(any(key.startswith("material-") for key in ids))
        for edge in graph["edges"]:
            self.assertIn(edge["source"], ids)
            self.assertIn(edge["target"], ids)
