import hashlib
import io
import json
from datetime import timedelta
from unittest.mock import patch
from zipfile import ZipFile

from django.test import TestCase
from django.utils import timezone

from .models import (
    Case,
    CaseGrant,
    Document,
    DocumentVersion,
    GraphPublication,
    ProcessDependency,
    ProcessEvidence,
    ProcessExternalEvent,
    ProcessNode,
    ProcessPackage,
    ProcessPlan,
    ProcessTemplate,
)
from .process_engine import serialize
from .tests_platform import PlatformTests


class ProcessTests(TestCase):
    def setUp(self):
        PlatformTests.setUp(self)
        self.plan = ProcessPlan.objects.create(case=self.case)
        self.base = f"/api/cases/{self.case.id}/process"

    def command(self, action, **data):
        self.plan.refresh_from_db()
        return self.client.post(
            self.base,
            {"action": action, "revision": self.plan.revision, **data},
            content_type="application/json",
        )

    def task(self, **data):
        return ProcessNode.objects.create(
            case=self.case, title="Work", completion="Verified result", **data
        )

    def checked_document(self, number=1, document=None):
        document = document or Document.objects.create(case=self.case)
        content = b"%PDF-1.4 " + str(number).encode()
        version = DocumentVersion.objects.create(
            case=self.case,
            document=document,
            number=number,
            original_name=f"proof-{number}.pdf",
            storage_key="file-" + str(document.id) + "-" + str(number),
            sha256=hashlib.sha256(content).hexdigest(),
            size=len(content),
            state="clean",
            uploaded_by=self.user,
        )
        (self.temp_root / version.storage_key).write_bytes(content)
        document.current_version = version
        document.save()
        return version

    @property
    def temp_root(self):
        from pathlib import Path

        return Path(self.temp.name)

    def requirement(self):
        node = self.task(kind="requirement", basis="Reference to verified requirement")
        version = self.checked_document()
        evidence = ProcessEvidence.objects.create(
            node=node,
            version=version,
            locator="Page 1",
            claim="Confirmed fact",
            accepted_by=self.user,
            accepted_at=timezone.now(),
        )
        return node, version, evidence

    def prepare(self):
        self.plan.basis = "Manually checked route and requirements"
        self.plan.target_date = timezone.localdate() + timedelta(days=10)
        self.plan.confirmed_at = timezone.now()
        self.plan.confirmed_by = self.user
        self.plan.save()

    def test_general_seed_is_unconfirmed_and_graph_contains_workflow(self):
        self.plan.delete()
        response = self.client.post(
            self.base, {"action": "initialize"}, content_type="application/json"
        )
        self.assertEqual(response.status_code, 200)
        self.assertFalse(response.json()["plan"]["confirmed"])
        self.assertEqual(ProcessNode.objects.filter(case=self.case, kind="stage").count(), 8)
        graph = self.client.get(f"/api/cases/{self.case.id}/graph").json()
        self.assertTrue(any(n["id"].startswith("process-") for n in graph["nodes"]))
        self.assertTrue(any(e["type"] == "follow" for e in graph["edges"]))

    def test_process_cannot_be_discovered_in_other_tenant(self):
        self.client.force_login(self.other)
        self.assertEqual(self.client.get(self.base).status_code, 404)
        self.assertEqual(self.command("node.create", title="Attack").status_code, 404)

    def test_revision_prevents_lost_updates(self):
        node = self.task()
        self.assertEqual(
            self.command("node.update", node_id=str(node.id), title="New").status_code, 200
        )
        response = self.client.post(
            self.base,
            {"action": "node.update", "revision": 1, "node_id": str(node.id), "title": "Old"},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 409)
        node.refresh_from_db()
        self.assertEqual(node.title, "New")

    def test_dependency_cycle_rolls_back_atomically(self):
        first, second = self.task(), self.task()
        self.assertEqual(
            self.command(
                "dependencies.set", node_id=str(second.id), prerequisites=[str(first.id)]
            ).status_code,
            200,
        )
        self.assertEqual(
            self.command(
                "dependencies.set", node_id=str(first.id), prerequisites=[str(second.id)]
            ).status_code,
            409,
        )
        self.assertEqual(ProcessDependency.objects.count(), 1)

    def test_hierarchy_dependency_cycle_is_rejected(self):
        stage = self.task(kind="stage")
        task = self.task(parent=stage)
        self.assertEqual(
            self.command(
                "dependencies.set", node_id=str(task.id), prerequisites=[str(stage.id)]
            ).status_code,
            409,
        )
        self.assertFalse(ProcessDependency.objects.exists())

    def test_all_and_any_dependencies_gate_completion(self):
        first = self.task()
        second = self.task(state="done", result="Done")
        target = self.task(dependency_mode="all")
        ProcessDependency.objects.create(node=target, prerequisite=first)
        ProcessDependency.objects.create(node=target, prerequisite=second)
        self.assertEqual(
            self.command(
                "transition", node_id=str(target.id), state="done", result="Checked"
            ).status_code,
            409,
        )
        self.assertEqual(
            self.command("node.update", node_id=str(target.id), dependency_mode="any").status_code,
            200,
        )
        self.assertEqual(
            self.command(
                "transition", node_id=str(target.id), state="done", result="Checked"
            ).status_code,
            200,
        )

    def test_completed_node_cannot_bypass_newly_unmet_prerequisite(self):
        predecessor = self.task()
        target = self.task(state="done", result="Old")
        ProcessDependency.objects.create(node=target, prerequisite=predecessor)
        state = next(n["state"] for n in serialize(self.case)["nodes"] if n["id"] == str(target.id))
        self.assertEqual(state, "stale")
        self.assertEqual(
            self.command(
                "transition", node_id=str(target.id), state="done", result="Try again"
            ).status_code,
            409,
        )

    def test_contributor_may_work_only_assigned_tasks_and_cannot_approve(self):
        self.grant.role = "contributor"
        self.grant.save()
        node = self.task()
        self.assertEqual(
            self.command("transition", node_id=str(node.id), state="active").status_code, 403
        )
        node.assignee = self.user
        node.save()
        self.assertEqual(
            self.command(
                "transition", node_id=str(node.id), state="review", result="Ready"
            ).status_code,
            200,
        )
        self.assertEqual(
            self.command(
                "transition", node_id=str(node.id), state="done", result="Self approve"
            ).status_code,
            403,
        )
        self.assertEqual(self.command("node.create", title="No authority").status_code, 403)

    def test_requirement_needs_accepted_current_evidence(self):
        node = self.task(kind="requirement", basis="Requirement reference")
        self.assertEqual(
            self.command(
                "transition", node_id=str(node.id), state="done", result="No evidence"
            ).status_code,
            409,
        )
        version = self.checked_document()
        response = self.command(
            "evidence.add",
            node_id=str(node.id),
            version_id=str(version.id),
            locator="Page 1",
            claim="Fact",
        )
        self.assertEqual(response.status_code, 200)
        evidence = ProcessEvidence.objects.get()
        self.assertEqual(
            self.command(
                "transition", node_id=str(node.id), state="done", result="Unverified"
            ).status_code,
            409,
        )
        self.assertEqual(
            self.command("evidence.accept", evidence_id=str(evidence.id)).status_code, 200
        )
        self.assertEqual(
            self.command(
                "transition", node_id=str(node.id), state="done", result="Confirmed"
            ).status_code,
            200,
        )

    def test_new_document_version_invalidates_requirement_and_downstream(self):
        node, version, _ = self.requirement()
        node.state = "done"
        node.save()
        downstream = self.task(state="done")
        ProcessDependency.objects.create(node=downstream, prerequisite=node)
        self.checked_document(2, version.document)
        states = {n["id"]: n["state"] for n in serialize(self.case)["nodes"]}
        self.assertEqual(states[str(node.id)], "stale")
        self.assertEqual(states[str(downstream.id)], "stale")

    def test_foreign_nodes_and_documents_cannot_be_linked(self):
        foreign_case = Case.objects.create(organization=self.org, title="Other", product="Other")
        foreign_node = ProcessNode.objects.create(case=foreign_case, title="Other")
        local = self.task()
        self.assertEqual(
            self.command(
                "dependencies.set", node_id=str(local.id), prerequisites=[str(foreign_node.id)]
            ).status_code,
            404,
        )
        self.assertEqual(
            self.command(
                "node.update", node_id=str(local.id), parent_id=str(foreign_node.id)
            ).status_code,
            404,
        )

    def test_stage_completion_is_computed_not_manually_set(self):
        stage = self.task(kind="stage")
        task = self.task(parent=stage)
        self.assertEqual(
            self.command(
                "transition", node_id=str(stage.id), state="done", result="Force"
            ).status_code,
            400,
        )
        self.command("transition", node_id=str(task.id), state="done", result="Verified")
        state = next(n["state"] for n in serialize(self.case)["nodes"] if n["id"] == str(stage.id))
        self.assertEqual(state, "done")

    def test_template_does_not_clone_evidence_results_or_assignees(self):
        node, _, _ = self.requirement()
        node.state = "done"
        node.assignee = self.user
        node.save()
        self.assertEqual(self.command("template.save", title="Reusable route").status_code, 200)
        template = ProcessTemplate.objects.get()
        second = Case.objects.create(organization=self.org, title="Next", product="Next")
        CaseGrant.objects.create(case=second, user=self.user, role="coordinator")
        response = self.client.post(
            f"/api/cases/{second.id}/process",
            {"action": "initialize", "template_id": str(template.id)},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200)
        cloned = second.process_nodes.get()
        self.assertIsNone(cloned.assignee_id)
        self.assertEqual(cloned.state, "todo")
        self.assertFalse(cloned.evidence.exists())
        self.assertFalse(response.json()["plan"]["confirmed"])

    def test_unconfirmed_plan_cannot_release_package(self):
        self.task(state="done")
        self.assertEqual(self.command("package.create").status_code, 409)
        self.assertFalse(ProcessPackage.objects.exists())

    def test_snapshot_and_original_bytes_survive_version_change(self):
        node, version, _ = self.requirement()
        node.state = "done"
        node.save()
        self.prepare()
        self.assertEqual(self.command("package.create").status_code, 200)
        package = ProcessPackage.objects.get()
        initial = package.snapshot
        self.checked_document(2, version.document)
        response = self.client.get(f"/api/cases/{self.case.id}/packages/{package.id}/download")
        self.assertEqual(response.status_code, 200)
        with ZipFile(io.BytesIO(b"".join(response.streaming_content))) as archive:
            manifest = archive.read("manifest.json")
            self.assertEqual(hashlib.sha256(manifest).hexdigest(), package.sha256)
            self.assertEqual(json.loads(manifest)["documents"][0]["id"], str(version.id))
            self.assertIn(str(version.id) + "-" + version.original_name, archive.namelist())
        for closer in response._resource_closers:
            if isinstance(getattr(closer, "__self__", None), io.IOBase):
                closer()
        package.refresh_from_db()
        self.assertEqual(package.snapshot, initial)

    def test_external_result_requires_recorded_event(self):
        node = self.task(kind="external", phase="external")
        self.assertEqual(
            self.command(
                "transition", node_id=str(node.id), state="done", result="Pretend submitted"
            ).status_code,
            400,
        )
        self.assertEqual(
            self.command(
                "external.record",
                node_id=str(node.id),
                kind="status",
                reference="GISP reference",
                details="Reported by authorized user",
                occurred_at=timezone.now().isoformat(),
            ).status_code,
            200,
        )
        self.assertEqual(
            self.command(
                "transition", node_id=str(node.id), state="done", result="Checked source"
            ).status_code,
            200,
        )

    def test_remark_creates_corrective_task_and_blocks_result(self):
        node = self.task(kind="external", phase="external", state="done")
        response = self.command(
            "external.record",
            node_id=str(node.id),
            kind="remark",
            reference="Remark 1",
            details="Correct factory address",
            occurred_at=timezone.now().isoformat(),
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(ProcessExternalEvent.objects.count(), 1)
        self.assertEqual(ProcessDependency.objects.filter(node=node).count(), 1)
        self.assertEqual(
            next(n["state"] for n in response.json()["nodes"] if n["id"] == str(node.id)), "stale"
        )

    def test_graph_annotations_cannot_forge_process_results(self):
        node = self.task()
        GraphPublication.objects.create(case=self.case, graph_id="process-test", work_id=0)
        with patch("workspace.graph_gateway.upstream") as upstream:
            response = self.client.post(
                f"/api/cases/{self.case.id}/legacy/api/graph/annotations",
                {
                    "graph_id": "graph:process-test",
                    "notation": "flow",
                    "element_id": "process-" + str(node.id),
                    "element_kind": "node",
                    "revision": 0,
                    "payload": {"properties": [{"key": "status", "value": "green"}]},
                },
                content_type="application/json",
            )
        self.assertEqual(response.status_code, 403)
        upstream.assert_not_called()

    def test_stage_prerequisites_block_child_actions(self):
        prerequisite = self.task()
        stage = self.task(kind="stage")
        child = self.task(parent=stage)
        ProcessDependency.objects.create(node=stage, prerequisite=prerequisite)
        states = {n["id"]: n["state"] for n in serialize(self.case)["nodes"]}
        self.assertEqual(states[str(child.id)], "blocked")
        self.assertEqual(
            self.command(
                "transition", node_id=str(child.id), state="done", result="Bypass stage"
            ).status_code,
            409,
        )
        self.command("transition", node_id=str(prerequisite.id), state="done", result="Checked")
        self.assertEqual(
            self.command(
                "transition", node_id=str(child.id), state="done", result="Now allowed"
            ).status_code,
            200,
        )

    def word_template(self):
        from docx import Document as Word

        doc = Word()
        paragraph = doc.add_paragraph()
        paragraph.add_run("Продукция: {{product.").bold = True
        paragraph.add_run("name}}")
        doc.add_table(rows=1, cols=1).cell(0, 0).text = "{{company.name}}"
        buffer = io.BytesIO()
        doc.save(buffer)
        version = self.checked_document()
        content = buffer.getvalue()
        version.original_name = "template.docx"
        version.sha256 = hashlib.sha256(content).hexdigest()
        version.size = len(content)
        version.save()
        (self.temp_root / version.storage_key).write_bytes(content)
        return version

    def test_arbitrary_docx_form_preserves_runs_and_fills_tables(self):
        from docx import Document as Word

        version = self.word_template()
        base = f"/api/cases/{self.case.id}/forms"
        response = self.client.post(
            base,
            {"version_id": str(version.id), "title": "Custom template"},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200)
        template = response.json()["items"][0]
        self.assertEqual(template["placeholders"], ["company.name", "product.name"])
        generated = self.client.post(
            base + "/" + template["id"] + "/generate",
            {"values": {"company.name": "Компания", "product.name": "Изделие"}},
            content_type="application/json",
        )
        self.assertEqual(generated.status_code, 200)
        doc = Word(io.BytesIO(b"".join(generated.streaming_content)))
        self.assertEqual(doc.paragraphs[0].text, "Продукция: Изделие")
        self.assertTrue(doc.paragraphs[0].runs[0].bold)
        self.assertEqual(doc.tables[0].cell(0, 0).text, "Компания")
        for closer in generated._resource_closers:
            if isinstance(getattr(closer, "__self__", None), io.IOBase):
                closer()
        self.assertEqual(DocumentVersion.objects.get(pk=version.id).sha256, version.sha256)

    def test_form_scope_and_required_fields(self):
        version = self.word_template()
        base = f"/api/cases/{self.case.id}/forms"
        response = self.client.post(
            base, {"version_id": str(version.id), "title": "Form"}, content_type="application/json"
        )
        key = response.json()["items"][0]["id"]
        self.assertEqual(
            self.client.post(
                base + "/" + key + "/generate", {"values": {}}, content_type="application/json"
            ).status_code,
            400,
        )
        self.grant.role = "viewer"
        self.grant.save()
        self.assertEqual(
            self.client.post(
                base + "/" + key + "/generate",
                {"values": {"company.name": "Company", "product.name": "Product"}},
                content_type="application/json",
            ).status_code,
            403,
        )
        self.client.force_login(self.other)
        self.assertEqual(self.client.get(base).status_code, 404)

    def test_unstarted_blocked_stage_is_not_marked_in_progress(self):
        prerequisite = self.task()
        stage = self.task(kind="stage")
        child = self.task(parent=stage)
        ProcessDependency.objects.create(node=child, prerequisite=prerequisite)
        state = next(n["state"] for n in serialize(self.case)["nodes"] if n["id"] == str(stage.id))
        self.assertEqual(state, "blocked")
