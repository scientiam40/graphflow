import tempfile
from datetime import timedelta
from pathlib import Path
from unittest.mock import patch

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client, TestCase, override_settings
from django.utils import timezone

from .models import Case, CaseGrant, GraphPublication, Membership, Organization, WorkItem
from .work import claim, enqueue_graph, process_one


class PlatformTests(TestCase):
    def setUp(self):
        self.user = get_user_model().objects.create_user("platform")
        self.other = get_user_model().objects.create_user("stranger")
        self.org = Organization.objects.create(name="Test")
        Membership.objects.create(user=self.user, organization=self.org, can_create=True)
        self.case = Case.objects.create(organization=self.org, title="Case", product="Product")
        self.grant = CaseGrant.objects.create(case=self.case, user=self.user, role="coordinator")
        self.client.force_login(self.user)
        temp_root = Path(__file__).resolve().parents[2] / ".runtime" / "tests"
        temp_root.mkdir(parents=True, exist_ok=True)
        self.temp = tempfile.TemporaryDirectory(dir=temp_root)
        self.override = override_settings(MEDIA_ROOT=Path(self.temp.name))
        self.override.enable()
        self.addCleanup(self.temp.cleanup)
        self.addCleanup(self.override.disable)

    def test_creation_commits_outbox(self):
        response = self.client.post(
            "/api/cases",
            {"organization_id": str(self.org.id), "title": "Queued", "product": "Product"},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 201)
        self.assertTrue(
            WorkItem.objects.filter(case_id=response.json()["id"], kind="graph").exists()
        )

    def test_claim_and_expired_lease_recovery(self):
        job = enqueue_graph(self.case)
        first = claim()
        self.assertIsNone(claim())
        WorkItem.objects.filter(pk=job.pk).update(lease_until=timezone.now() - timedelta(seconds=1))
        second = claim()
        self.assertNotEqual(first.lease_token, second.lease_token)

    def test_filtered_worker_leaves_graph_and_scan_jobs_untouched(self):
        graph = enqueue_graph(self.case)
        scan = WorkItem.objects.create(case=self.case, kind="scan", payload={})
        library = WorkItem.objects.create(
            case=self.case, kind="library", payload={"actor_id": self.user.pk}
        )
        self.assertTrue(process_one(["library", "extract"]))
        library.refresh_from_db()
        self.assertEqual(library.state, "done")
        for item in [graph, scan]:
            item.refresh_from_db()
            self.assertEqual(item.state, "pending")
            self.assertEqual(item.attempts, 0)
        self.assertFalse(process_one(["library", "extract"]))
        self.assertTrue(self.case.form_templates.exists())
        self.assertFalse(self.case.documents.exclude(state="quarantine").exists())

    def test_failure_preserves_publication_and_schedules_retry(self):
        GraphPublication.objects.create(case=self.case, graph_id="previous", work_id=1)
        enqueue_graph(self.case)
        with patch(
            "workspace.work.write_graph", side_effect=RuntimeError("secret upstream detail")
        ):
            self.assertTrue(process_one())
        job = WorkItem.objects.get()
        self.assertEqual(job.state, "pending")
        self.assertEqual(job.last_error, "processing_failed")
        self.assertGreater(job.available_at, timezone.now())
        self.assertEqual(GraphPublication.objects.get().graph_id, "previous")

    def test_success_publishes_after_write(self):
        job = enqueue_graph(self.case)
        with patch("workspace.work.write_graph", return_value="verified-snapshot"):
            process_one()
        self.assertEqual(GraphPublication.objects.get().work_id, job.pk)
        self.assertEqual(WorkItem.objects.get().state, "done")

    def test_old_job_cannot_replace_new_publication(self):
        enqueue_graph(self.case)
        GraphPublication.objects.create(case=self.case, graph_id="newer", work_id=999)
        with patch("workspace.work.write_graph", return_value="older"):
            process_one()
        self.assertEqual(GraphPublication.objects.get().graph_id, "newer")

    def test_quarantine_blocks_download_until_scan(self):
        response = self.client.post(
            f"/api/cases/{self.case.id}/documents",
            {"file": SimpleUploadedFile("test.pdf", b"%PDF-1.4\n%%EOF")},
        )
        self.assertEqual(response.status_code, 201)
        url = "/api/documents/" + response.json()["id"] + "/download"
        self.assertEqual(self.client.get(url).status_code, 423)
        with patch("workspace.work.scan_file", return_value="clean"):
            process_one()
        downloaded = self.client.get(url)
        self.assertEqual(downloaded.status_code, 200)
        for closer in downloaded._resource_closers:
            import io

            if isinstance(getattr(closer, "__self__", None), io.IOBase):
                closer()

    def test_infected_file_stays_blocked(self):
        response = self.client.post(
            f"/api/cases/{self.case.id}/documents",
            {"file": SimpleUploadedFile("test.pdf", b"%PDF-1.4\n%%EOF")},
        )
        with patch("workspace.work.scan_file", return_value="infected"):
            process_one()
        url = "/api/documents/" + response.json()["id"] + "/download"
        self.assertEqual(self.client.get(url).status_code, 423)

    def test_viewer_and_other_tenant_gateway(self):
        GraphPublication.objects.create(case=self.case, graph_id="safe", work_id=1)
        self.grant.role = "viewer"
        self.grant.save()
        url = f"/api/cases/{self.case.id}/legacy/api/graph/annotations"
        self.assertEqual(
            self.client.post(url, {}, content_type="application/json").status_code, 403
        )
        self.client.force_login(self.other)
        self.assertEqual(self.client.get(url).status_code, 404)
        self.assertEqual(self.client.get(f"/editor/{self.case.id}/").status_code, 404)

    def test_gateway_does_not_accept_foreign_graph(self):
        GraphPublication.objects.create(case=self.case, graph_id="safe", work_id=1)
        with patch("workspace.graph_gateway.upstream") as upstream:
            response = self.client.post(
                f"/api/cases/{self.case.id}/legacy/api/graph/annotations",
                {"graph_id": "graph:foreign"},
                content_type="application/json",
            )
        self.assertEqual(response.status_code, 409)
        upstream.assert_not_called()

    def test_gateway_ignores_client_supplied_graph_on_read(self):
        GraphPublication.objects.create(case=self.case, graph_id="safe", work_id=1)
        with patch(
            "workspace.graph_gateway.upstream", return_value={"nodes": [], "edges": []}
        ) as upstream:
            response = self.client.get(
                f"/api/cases/{self.case.id}/legacy/api/graph/latest-run?graph_id=foreign"
            )
        self.assertEqual(response.status_code, 200)
        self.assertIn("/custom/safe?", upstream.call_args.args[0])
        self.assertNotIn("foreign", upstream.call_args.args[0])

    def test_gateway_csrf(self):
        client = Client(enforce_csrf_checks=True)
        client.force_login(self.user)
        self.assertEqual(client.post(f"/api/cases/{self.case.id}/sync").status_code, 403)

    def test_unknown_editor_operation_denied(self):
        GraphPublication.objects.create(case=self.case, graph_id="safe", work_id=1)
        self.assertEqual(
            self.client.post(
                f"/api/cases/{self.case.id}/legacy/api/graphs", {}, content_type="application/json"
            ).status_code,
            403,
        )
