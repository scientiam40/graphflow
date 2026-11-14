"""Real workflow publication, controlled GraphFlow edits and DOCX generation."""

import io
import json
import time
import uuid

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.core.management.base import BaseCommand, CommandError
from django.test import Client
from docx import Document

from workspace.models import GraphPublication, Membership, Organization, WorkItem


class Command(BaseCommand):
    def handle(self, *args, **options):
        user = get_user_model().objects.create_user("process-smoke-" + uuid.uuid4().hex[:10])
        organization = Organization.objects.create(name="Process smoke")
        Membership.objects.create(user=user, organization=organization, can_create=True)
        client = Client()
        client.force_login(user)
        created = client.post(
            "/api/cases",
            {
                "organization_id": str(organization.id),
                "title": "Configurable process smoke",
                "product": "Test product",
            },
            content_type="application/json",
        )
        self.check_response(created, 201)
        case_id = created.json()["id"]
        base = "/api/cases/" + case_id
        self.check_response(
            client.post(
                base + "/process", {"action": "initialize"}, content_type="application/json"
            ),
            200,
        )
        workflow = client.get(base + "/process").json()
        node = next(n for n in workflow["nodes"] if n["kind"] == "task")
        changed = client.post(
            base + "/process",
            {
                "action": "transition",
                "revision": workflow["plan"]["revision"],
                "node_id": node["id"],
                "state": "done",
                "result": "Confirmed test result",
            },
            content_type="application/json",
        )
        self.check_response(changed, 200)
        self.wait(case_id)
        graph = client.get(base + "/legacy/api/graph/latest-run")
        self.check_response(graph, 200)
        if "workflow:done" not in json.dumps(graph.json()):
            raise CommandError("Computed workflow state missing in GraphFlow.")
        publication = GraphPublication.objects.get(case_id=case_id)
        payload = {
            "graph_id": "graph:" + publication.graph_id,
            "notation": "flow",
            "element_id": "process-" + node["id"],
            "element_kind": "node",
            "revision": 0,
            "payload": {"position": {"x": 75, "y": 130}},
        }
        self.check_response(
            client.post(
                base + "/legacy/api/graph/annotations", payload, content_type="application/json"
            ),
            200,
        )
        payload["payload"] = {"properties": [{"key": "status", "value": "workflow:done"}]}
        self.check_response(
            client.post(
                base + "/legacy/api/graph/annotations", payload, content_type="application/json"
            ),
            403,
        )
        word = Document()
        word.add_paragraph("Product: {{product.name}}")
        data = io.BytesIO()
        word.save(data)
        uploaded = client.post(
            base + "/documents", {"file": SimpleUploadedFile("template.docx", data.getvalue())}
        )
        self.check_response(uploaded, 201)
        self.wait(case_id)
        forms = client.post(
            base + "/forms",
            {"title": "User form", "version_id": uploaded.json()["id"]},
            content_type="application/json",
        )
        self.check_response(forms, 200)
        generated = client.post(
            base + "/forms/" + forms.json()["items"][0]["id"] + "/generate",
            {"values": {"product.name": "Test product"}},
            content_type="application/json",
        )
        self.check_response(generated, 200)
        document = Document(io.BytesIO(b"".join(generated.streaming_content)))
        generated.close()
        if document.paragraphs[0].text != "Product: Test product":
            raise CommandError("Generated form content mismatch.")
        self.stdout.write(
            self.style.SUCCESS(
                "Process smoke passed: workflow states in OrientDB/GraphFlow, "
                "layout save, semantic protection, ClamAV and DOCX generation."
            )
        )

    def check_response(self, response, expected):
        if response.status_code != expected:
            raise CommandError(
                "Process smoke HTTP " + str(response.status_code) + " expected " + str(expected)
            )

    def wait(self, case_id):
        for _ in range(120):
            if not WorkItem.objects.filter(
                case_id=case_id, state__in=["pending", "running"]
            ).exists():
                if WorkItem.objects.filter(case_id=case_id, state="failed").exists():
                    raise CommandError("Workflow publication or scanner failed.")
                return
            time.sleep(2)
        raise CommandError("Workflow publication timeout.")
