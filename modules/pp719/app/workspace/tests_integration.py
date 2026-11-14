"""Contracts between the module, gateway and shared graph editor."""

from pathlib import Path
from tempfile import TemporaryDirectory

from django.test import Client, TestCase, override_settings
from django.urls import reverse

from .models import GraphPublication
from .tests_platform import PlatformTests


class ModuleMountTests(TestCase):
    def setUp(self):
        PlatformTests.setUp(self)

    def test_session_and_csrf_cookies_are_scoped_to_module(self):
        response = Client().get("/api/session")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.cookies["csrftoken"]["path"], "/719/")
        self.assertEqual(reverse("admin:login"), "/719/control/login/")

    def test_published_editor_url_uses_module_prefix(self):
        GraphPublication.objects.create(case=self.case, graph_id="integration-case", work_id=1)
        response = self.client.get(f"/api/cases/{self.case.id}/sync")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["editor_url"], f"/719/editor/{self.case.id}/")

    def test_editor_uses_shared_build_and_checks_case_access(self):
        GraphPublication.objects.create(case=self.case, graph_id="integration-case", work_id=1)
        with TemporaryDirectory(dir=self.temp.name) as directory:
            index = Path(directory) / "index.html"
            index.write_text('<script src="/graph-assets/assets/editor.js"></script>')
            with override_settings(GRAPHFLOW_EDITOR_INDEX=str(index)):
                path = f"/editor/{self.case.id}/"
                self.assertEqual(self.client.get(path).status_code, 200)
                self.assertEqual(Client().get(path).status_code, 401)
