from django.test import TestCase
from django.utils import timezone

from .case_graph import build_case_graph
from .models import Case, ProcessNode, ProcessPlan, ProductionSite, WorkItem
from .process_engine import serialize
from .products import bootstrap_item
from .tests_platform import PlatformTests


class ProductTests(TestCase):
    def setUp(self):
        PlatformTests.setUp(self)
        self.item = bootstrap_item(self.case)
        self.plan = ProcessPlan.objects.create(case=self.case, confirmed_at=timezone.now())
        self.url = f"/api/cases/{self.case.id}/products"

    def command(self, action, **values):
        self.case.refresh_from_db()
        return self.client.post(
            self.url,
            {"action": action, "revision": self.case.revision, **values},
            content_type="application/json",
        )

    def test_passport_change_invalidates_and_publishes(self):
        node = ProcessNode.objects.create(case=self.case, title="Done", state="done")
        response = self.command(
            "item.update",
            item_id=str(self.item.id),
            name="Changed",
            designation="M1",
            code="27.12",
            classification_basis="Technical basis",
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.json()["items"][0]["designation"], "M1")
        node.refresh_from_db()
        self.plan.refresh_from_db()
        self.assertTrue(node.stale)
        self.assertIsNone(self.plan.confirmed_at)
        self.assertEqual(self.plan.revision, 2)
        self.assertTrue(WorkItem.objects.filter(case=self.case, kind="graph").exists())
        self.assertEqual(
            self.command("classification.confirm", item_id=str(self.item.id)).status_code, 200
        )
        self.item.refresh_from_db()
        self.assertIsNotNone(self.item.classification_confirmed_at)
        self.command("item.update", item_id=str(self.item.id), purpose="New purpose")
        self.item.refresh_from_db()
        self.assertIsNone(self.item.classification_confirmed_at)

    def test_cross_case_and_permission_boundaries(self):
        other = Case.objects.create(organization=self.org, title="Private", product="Other")
        foreign = bootstrap_item(other)
        site = ProductionSite.objects.create(
            organization=self.org, name="Private", address="Elsewhere"
        )
        foreign.sites.add(site)
        self.assertEqual(
            self.command("item.update", item_id=str(foreign.id), name="Stolen").status_code, 404
        )
        self.assertEqual(
            self.command(
                "item.update", item_id=str(self.item.id), site_ids=[str(site.id)]
            ).status_code,
            404,
        )
        self.grant.role = "viewer"
        self.grant.save()
        self.assertEqual(self.client.get(self.url).status_code, 200)
        self.assertEqual(self.command("item.create", name="No").status_code, 403)
        self.client.force_login(self.other)
        self.assertEqual(self.client.get(self.url).status_code, 404)

    def test_revision_conflict_has_no_side_effect(self):
        response = self.client.post(
            self.url,
            {"action": "item.create", "revision": 0, "name": "No"},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 409)
        self.assertEqual(self.case.items.count(), 1)
        self.assertEqual(WorkItem.objects.count(), 0)

    def test_scope_and_graph_are_case_bound(self):
        node = ProcessNode.objects.create(case=self.case, title="Scoped")
        base = f"/api/cases/{self.case.id}/process"
        foreign_case = Case.objects.create(organization=self.org, title="Private", product="Other")
        foreign = bootstrap_item(foreign_case)
        for scope, status in [([str(foreign.id)], 404), ([str(self.item.id)], 200)]:
            self.plan.refresh_from_db()
            response = self.client.post(
                base,
                {
                    "action": "node.update",
                    "revision": self.plan.revision,
                    "node_id": str(node.id),
                    "item_ids": scope,
                },
                content_type="application/json",
            )
            self.assertEqual(response.status_code, status)
        self.assertEqual(serialize(self.case)["nodes"][0]["item_ids"], [str(self.item.id)])
        graph = build_case_graph(self.case)
        self.assertTrue(any(n["id"] == "item-" + str(self.item.id) for n in graph["nodes"]))
        self.assertFalse(any(n["id"] == "item-" + str(foreign.id) for n in graph["nodes"]))

    def test_new_case_gets_unconfirmed_position(self):
        response = self.client.post(
            "/api/cases",
            {
                "organization_id": str(self.org.id),
                "title": "New",
                "product": "Legacy label",
                "code": "27",
            },
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 201)
        case = Case.objects.get(pk=response.json()["id"])
        self.assertEqual(case.items.count(), 1)
        self.assertIsNone(case.items.get().classification_confirmed_at)

    def test_new_site_is_visible_only_through_case(self):
        response = self.command(
            "site.create", item_id=str(self.item.id), name="Plant", address="Address"
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(len(response.json()["sites"]), 1)
        site_id = response.json()["sites"][0]["id"]
        self.assertEqual(response.json()["items"][0]["site_ids"], [site_id])

    def test_stage_scope_is_inherited_and_cannot_be_broadened(self):
        second = bootstrap_item(self.case)
        stage = ProcessNode.objects.create(case=self.case, title="Stage", kind="stage")
        stage.items.add(self.item)
        node = ProcessNode.objects.create(case=self.case, parent=stage, title="Child", state="done")
        rows = serialize(self.case)
        child = next(n for n in rows["nodes"] if n["id"] == str(node.id))
        self.assertEqual(child["item_ids"], [str(self.item.id)])
        progress = {p["id"]: p for p in rows["item_progress"]}
        self.assertEqual(progress[str(self.item.id)]["required"], 1)
        self.assertEqual(progress[str(second.id)]["required"], 0)
        response = self.client.post(
            f"/api/cases/{self.case.id}/process",
            {
                "action": "node.update",
                "revision": self.plan.revision,
                "node_id": str(node.id),
                "item_ids": [str(second.id)],
            },
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 409)
        self.assertEqual(node.items.count(), 0)
