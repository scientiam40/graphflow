"""Real PostgreSQL/OrientDB/Graph API/ClamAV smoke test on a disposable stage."""

import tempfile
import time
import uuid
from pathlib import Path

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management.base import BaseCommand, CommandError
from django.test import Client

from workspace.models import (
    DocumentVersion,
    GraphPublication,
    Membership,
    Organization,
    WorkItem,
)
from workspace.work import scan_file


class Command(BaseCommand):
    def handle(self, *args, **options):
        user = get_user_model().objects.create_user("smoke-" + uuid.uuid4().hex[:12])
        org = Organization.objects.create(name="Smoke")
        Membership.objects.create(user=user, organization=org, can_create=True)
        client = Client()
        client.force_login(user)
        created = client.post(
            "/api/cases",
            {"organization_id": str(org.id), "title": "Smoke case", "product": "Smoke product"},
            content_type="application/json",
        )
        if created.status_code != 201:
            raise CommandError("Case creation failed.")
        case_id = created.json()["id"]
        uploaded = client.post(
            f"/api/cases/{case_id}/documents",
            {"file": SimpleUploadedFile("safe.pdf", b"%PDF-1.4\n%%EOF")},
        )
        if uploaded.status_code != 201:
            raise CommandError("Upload failed.")
        doc = DocumentVersion.objects.get(id=uploaded.json()["id"])
        for _ in range(180):
            doc.refresh_from_db()
            if (
                doc.state == "clean"
                and GraphPublication.objects.filter(case_id=case_id).exists()
                and not WorkItem.objects.filter(
                    case_id=case_id, state__in=["pending", "running"]
                ).exists()
            ):
                break
            time.sleep(2)
        else:
            raise CommandError("Worker/scan/publication timeout.")
        base = f"/api/cases/{case_id}/legacy"
        response = client.get(base + "/api/graph/latest-run")
        if response.status_code != 200 or len(response.json().get("nodes", [])) < 3:
            raise CommandError("Graph readback through gateway failed.")
        downloaded = client.get(f"/api/documents/{doc.id}/download")
        if downloaded.status_code != 200:
            raise CommandError("Clean file download failed.")
        downloaded.close()
        publication = GraphPublication.objects.get(case_id=case_id)
        saved = client.post(
            base + "/api/graph/annotations",
            {
                "graph_id": "graph:" + publication.graph_id,
                "notation": "flow",
                "element_id": str(case_id),
                "element_kind": "node",
                "revision": 0,
                "payload": {"label": "Smoke annotation", "position": {"x": 93, "y": 147}},
            },
            content_type="application/json",
        )
        if saved.status_code != 200:
            raise CommandError(f"Editor annotation failed: {saved.status_code}")
        self.verify_republication(client, case_id, doc, publication, base)
        if client.get(f"/editor/{case_id}/").status_code != 200:
            raise CommandError("Editor HTML failed.")
        other = get_user_model().objects.create_user("smoke-other-" + uuid.uuid4().hex[:8])
        client.force_login(other)
        if client.get(base + "/api/graph/latest-run").status_code != 404:
            raise CommandError("Tenant isolation failed.")
        with tempfile.TemporaryDirectory() as folder:
            target = Path(folder) / "antivirus-test"
            target.write_bytes(
                bytes.fromhex(
                    "58354f2150254041505b345c505a58353428505e2937434329377d2445494341522d"
                    "5354414e444152442d414e544956495255532d544553542d46494c452124482b482a"
                )
            )
            if scan_file(target) != "infected":
                raise CommandError("Antivirus test detection failed.")
        self.stdout.write(
            self.style.SUCCESS(
                "Stage smoke passed: both databases, worker, scanner, gateway and editor."
            )
        )

    def verify_republication(self, client, case_id, doc, publication, base):
        # Save grouping and a view as well; all must survive an actual republication.
        for endpoint, data in [
            (
                "groups",
                {
                    "notation": "flow",
                    "group_id": "smoke-group",
                    "title": "Saved group",
                    "node_ids": [str(case_id), "product"],
                    "child_group_ids": [],
                    "collapsed": False,
                },
            ),
            (
                "views",
                {"view_id": "smoke-view", "name": "Saved view", "state": {"notation": "flow"}},
            ),
        ]:
            result = client.post(
                base + "/api/graph/" + endpoint,
                {"graph_id": "graph:" + publication.graph_id, "revision": 0, **data},
                content_type="application/json",
            )
            if result.status_code != 200:
                raise CommandError(
                    "Editor " + endpoint + " save failed: " + str(result.status_code)
                )
        second = client.post(
            f"/api/cases/{case_id}/documents",
            {
                "file": SimpleUploadedFile("safe-v2.pdf", b"%PDF-1.4 version two"),
                "document_id": str(doc.document_id),
                "expected_version": "1",
            },
        )
        if second.status_code != 201:
            raise CommandError("Version upload failed.")

        for _ in range(90):
            second_doc = DocumentVersion.objects.get(pk=second.json()["id"])
            pending = WorkItem.objects.filter(
                case_id=case_id, state__in=["pending", "running"]
            ).exists()
            if second_doc.state == "clean" and not pending:
                break
            time.sleep(2)
        else:
            raise CommandError("Version/republication timeout.")
        current = GraphPublication.objects.get(case_id=case_id)
        if current.graph_id == publication.graph_id:
            raise CommandError("Graph was not republished.")
        graph = client.get(base + "/api/graph/latest-run").json()
        node = next(n for n in graph["nodes"] if n["id"] == str(case_id))
        if node.get("label") != "Smoke annotation":
            raise CommandError("Annotation lost during graph update.")
        for endpoint, expected_id, field in [
            ("groups", "smoke-group", "group_id"),
            ("views", "smoke-view", "view_id"),
        ]:
            result = client.get(
                base + "/api/graph/" + endpoint,
                {"graph_id": "graph:" + current.graph_id, "notation": "flow"},
            )
            if result.status_code != 200 or not any(
                row[field] == expected_id for row in result.json()[endpoint]
            ):
                raise CommandError("Saved " + endpoint + " lost during update.")
        if second_doc.document.current_version_id != second_doc.id:
            raise CommandError("Latest clean document version not selected.")
