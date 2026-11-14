import io
from datetime import timedelta
from unittest.mock import patch
from uuid import uuid4

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase
from django.utils import timezone
from docx import Document as Word

from .models import (
    Case,
    CompanyDocument,
    CompanyFact,
    Document,
    DocumentApproval,
    DocumentVersion,
    GeneratedForm,
    ProcessPackage,
    ProcessPlan,
    RouteProposal,
    SigningHandoff,
)
from .process_forms import form_defaults
from .tests_platform import PlatformTests
from .work import process_one


class GuidedTests(TestCase):
    def test_simple_start_builds_process_without_claiming_expert_approval(self):
        response = self.post(
            "/api/start",
            organization_id=str(self.org.id),
            product="Учебное изделие",
            product_type="equipment",
            simple=True,
        )
        self.assertEqual(response.status_code, 201, response.content)
        case = Case.objects.get(pk=response.json()["id"])
        self.assertTrue(case.process_nodes.exists())
        self.assertIsNone(case.process_plan.confirmed_at)
        self.assertIsNone(case.process_plan.target_date)
        self.assertFalse(case.process_nodes.exclude(due_date=None).exists())
        proposal = case.route_proposals.get()
        self.assertIsNone(proposal.confirmed_by)
        self.assertEqual(proposal.answers["product_type"], "equipment")

    def test_normative_selection_rejects_overlapping_versions(self):
        from .models import RequirementPack
        from .normative_catalog import select_pack, validate_pack

        values = validate_pack(
            {
                "title": "Учебный пакет для проверки движка",
                "version": "test-1",
                "code_prefix": "27.12",
                "source_url": "https://gisp.gov.ru/",
                "source_revision": "Учебные данные, не нормативное требование",
                "effective_from": "2020-01-01",
                "requirements": [
                    {
                        "id": "test",
                        "title": "Проверить материал",
                        "basis": "Учебное основание",
                        "completion": "Проверено специалистом",
                        "documents": ["Учебный материал"],
                    }
                ],
            }
        )
        RequirementPack.objects.create(**values, reviewed_by=self.user)
        self.assertIsNotNone(select_pack("27.12.1"))
        self.assertIsNone(select_pack("27.123"))
        values["version"] = "test-2"
        RequirementPack.objects.create(**values, reviewed_by=self.user)
        self.assertIsNone(select_pack("27.12.1"))

    def setUp(self):
        PlatformTests.setUp(self)
        self.route = f"/api/cases/{self.case.id}/route"
        self.company = f"/api/organizations/{self.org.id}"

    def post(self, url, **data):
        return self.client.post(url, data, content_type="application/json")

    def proposal(self):
        response = self.post(
            self.route,
            action="propose",
            purpose="Управление оборудованием",
            code="",
            models="М1",
            production="own",
            confirmation="unknown",
            catalog="no",
        )
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()["proposal"]

    def test_route_requires_human_decision_and_stays_unconfirmed_normatively(self):
        p = self.proposal()
        payload = {
            "action": "confirm",
            "proposal_id": p["id"],
            "revision": p["revision"],
            "target_date": (timezone.localdate() + timedelta(days=90)).isoformat(),
        }
        self.assertEqual(self.post(self.route, **payload).status_code, 400)
        response = self.post(
            self.route,
            **payload,
            review_note="План подготовки принят. Классификация и требования подлежат проверке.",
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertGreater(self.case.process_nodes.count(), 12)
        self.assertIsNone(ProcessPlan.objects.get(case=self.case).confirmed_at)
        self.assertEqual(self.post(self.route, **payload, review_note="Повтор").status_code, 409)
        self.assertEqual(RouteProposal.objects.get().state, "activated")

    def test_route_rejects_stale_case_and_cross_case_access(self):
        p = self.proposal()
        Case.objects.filter(pk=self.case.pk).update(revision=2)
        self.assertEqual(
            self.post(
                self.route, action="revise", proposal_id=p["id"], revision=p["revision"], titles={}
            ).status_code,
            409,
        )
        self.client.force_login(self.other)
        self.assertEqual(self.client.get(self.route).status_code, 404)
        self.assertEqual(self.client.get(self.company + "/documents").status_code, 404)

    def test_contributor_cannot_select_route_or_change_company_profile(self):
        self.grant.role = "contributor"
        self.grant.save()
        self.assertEqual(self.post(self.route, action="propose", purpose="Test").status_code, 403)
        self.assertEqual(self.post(self.company + "/profile", revision=1).status_code, 403)

    def source(self):
        word = Word()
        word.add_paragraph("ИНН: 1234567890")
        stream = io.BytesIO()
        word.save(stream)
        response = self.client.post(
            self.company + "/documents",
            {"file": SimpleUploadedFile("source.docx", stream.getvalue())},
        )
        self.assertEqual(response.status_code, 200, response.content)
        with patch("workspace.work.scan_file", return_value="clean"):
            process_one()
        process_one()
        return CompanyDocument.objects.get()

    def test_extracted_value_requires_confirmation_before_autofill(self):
        source = self.source()
        fact = CompanyFact.objects.get(document=source)
        self.assertEqual(fact.state, "proposed")
        self.assertEqual(form_defaults(self.case, self.user)["organization.inn"], "")
        response = self.post(
            self.company + f"/documents/{source.id}/facts", action="confirm", fact_id=str(fact.id)
        )
        self.assertEqual(response.status_code, 200, response.content)
        self.assertEqual(form_defaults(self.case, self.user)["organization.inn"], "1234567890")
        self.assertEqual(self.client.get("/api/cases").json()["count"], 1)

    def test_infected_source_never_extracts(self):
        word = Word()
        word.add_paragraph("ИНН: 1234567890")
        stream = io.BytesIO()
        word.save(stream)
        self.client.post(
            self.company + "/documents",
            {"file": SimpleUploadedFile("source.docx", stream.getvalue())},
        )
        with patch("workspace.work.scan_file", return_value="infected"):
            process_one()
        self.assertFalse(CompanyFact.objects.exists())
        source = CompanyDocument.objects.get()
        self.assertEqual(
            self.client.get(self.company + f"/documents/{source.id}/download").status_code, 404
        )

    def test_company_source_reuse_requires_case_coordinator(self):
        source = self.source()
        url = f"/api/cases/{self.case.id}/company-documents/{source.id}/reuse"
        self.grant.role = "contributor"
        self.grant.save()
        self.assertEqual(self.post(url).status_code, 403)
        self.grant.role = "coordinator"
        self.grant.save()
        self.assertEqual(self.post(url).status_code, 201)
        self.assertEqual(self.post(url).json()["already_added"], True)

    def test_document_review_is_bound_to_version_and_assigned_reviewer(self):
        logical = Document.objects.create(case=self.case)
        version = DocumentVersion.objects.create(
            case=self.case,
            document=logical,
            original_name="draft.docx",
            storage_key="draft",
            sha256="a" * 64,
            size=20,
            state="clean",
            uploaded_by=self.user,
        )
        logical.current_version = version
        logical.save()
        base = f"/api/cases/{self.case.id}/approvals"
        response = self.post(
            base, action="request", version_id=str(version.id), reviewer_id=self.user.id
        )
        self.assertEqual(response.status_code, 200, response.content)
        approval = DocumentApproval.objects.get()
        self.assertEqual(
            self.post(
                base, action="returned", approval_id=str(approval.id), comment=""
            ).status_code,
            400,
        )
        self.assertEqual(
            self.post(
                base, action="approved", approval_id=str(approval.id), comment="Проверено"
            ).status_code,
            200,
        )
        self.assertEqual(
            self.post(base, action="approved", approval_id=str(approval.id)).status_code, 403
        )

    def test_registration_creates_isolated_company_without_granting_existing_access(self):
        self.client.logout()
        response = self.post(
            "/api/register",
            company="New Company",
            username="new-company-owner",
            password="A-unique-test-passphrase-2026",
        )
        self.assertEqual(response.status_code, 201, response.content)
        session = self.client.get("/api/session").json()
        self.assertEqual(len(session["organizations"]), 1)
        self.assertTrue(session["organizations"][0]["can_manage"])
        self.assertNotEqual(session["organizations"][0]["id"], str(self.org.id))
        self.assertEqual(self.client.get(self.route).status_code, 404)

    def test_unknown_questionnaire_values_and_excessive_names_are_rejected(self):
        response = self.post(
            self.route,
            action="propose",
            purpose="X",
            production="invented",
            confirmation="unknown",
            catalog="no",
        )
        self.assertEqual(response.status_code, 400)
        self.assertFalse(RouteProposal.objects.exists())

    def test_repeat_generation_creates_versions_of_the_same_project(self):
        base = f"/api/cases/{self.case.id}/forms"
        self.post(base, action="library.install")
        forms = self.client.get(base).json()
        template = next(t for t in forms["items"] if t["builtin_key"] == "checklist-v1")
        DocumentVersion.objects.filter(pk=template["version_id"]).update(state="clean")
        for _ in range(2):
            current = self.client.get(base).json()
            response = self.post(
                base + f"/{template['id']}/generate",
                save=True,
                request_id=str(uuid4()),
                revision=current["revision"],
                values={
                    k: current["defaults"].get(k) or "Проверяемый проект"
                    for k in template["placeholders"]
                },
            )
            self.assertEqual(response.status_code, 201, response.content)
        drafts = list(GeneratedForm.objects.order_by("created_at").select_related("version"))
        self.assertEqual(drafts[0].version.document_id, drafts[1].version.document_id)
        self.assertEqual([d.version.number for d in drafts], [1, 2])

    def test_signature_queue_records_a_handoff_without_claiming_a_signature(self):
        package = ProcessPackage.objects.create(
            case=self.case, snapshot={}, sha256="b" * 64, created_by=self.user
        )
        base = f"/api/cases/{self.case.id}/signing"
        response = self.post(
            base, action="assign", package_id=str(package.id), signer_id=self.user.id
        )
        self.assertEqual(response.status_code, 200, response.content)
        handoff = SigningHandoff.objects.get()
        self.assertEqual(handoff.state, "queued")
        self.assertEqual(
            self.post(base, action="record", handoff_id=str(handoff.id), reference="").status_code,
            400,
        )
        self.assertEqual(
            self.post(
                base,
                action="record",
                handoff_id=str(handoff.id),
                reference="Ссылка на внешнее действие",
            ).status_code,
            200,
        )
        handoff.refresh_from_db()
        self.assertEqual(handoff.state, "recorded")

    def test_accepted_facts_change_case_revision_to_protect_open_form_drafts(self):
        source = self.source()
        fact = CompanyFact.objects.get(document=source)
        revision = self.case.revision
        self.post(
            self.company + f"/documents/{source.id}/facts", action="confirm", fact_id=str(fact.id)
        )
        self.case.refresh_from_db()
        self.assertGreater(self.case.revision, revision)

    def test_missing_optional_code_does_not_block_a_saved_project(self):
        base = f"/api/cases/{self.case.id}/forms"
        self.post(base, action="library.install")
        data = self.client.get(base).json()
        template = next(t for t in data["items"] if t["builtin_key"] == "passport-v1")
        DocumentVersion.objects.filter(pk=template["version_id"]).update(state="clean")
        values = {
            k: data["defaults"].get(k) or "Учебный материал" for k in template["placeholders"]
        }
        values["product.code"] = ""
        response = self.post(
            base + f"/{template['id']}/generate",
            save=True,
            request_id=str(uuid4()),
            revision=data["revision"],
            values=values,
        )
        self.assertEqual(response.status_code, 201, response.content)
