"""Rebuild projections without changing task results or permissions."""

from django.core.management.base import BaseCommand
from django.db import transaction

from workspace.models import Case, WorkItem
from workspace.work import enqueue_graph


class Command(BaseCommand):
    help = "Queue a new graph projection for each case, preserving editor annotations."

    def handle(self, *args, **options):
        queued = 0
        for key in Case.objects.values_list("pk", flat=True).iterator():
            with transaction.atomic():
                case = Case.objects.select_for_update().get(pk=key)
                if WorkItem.objects.filter(
                    case=case, kind="graph", state__in=["pending", "running"]
                ).exists():
                    continue
                enqueue_graph(case)
                queued += 1
        self.stdout.write(f"Queued {queued} case projections.")
