import base64
import json
import os
from pathlib import Path

from django.core.management.base import BaseCommand, CommandError

from workspace.case_graph import build_case_graph
from workspace.models import Case


class Command(BaseCommand):
    help = "Export a GraphFlow snapshot; --apply writes to isolated OrientDB."

    def add_arguments(self, parser):
        parser.add_argument("--case", required=True, type=str)
        parser.add_argument("--output", required=True)
        parser.add_argument("--apply", action="store_true")
        parser.add_argument("--initialize", action="store_true")

    def handle(self, *args, **options):
        from django.core.exceptions import ValidationError

        try:
            case = Case.objects.get(pk=options["case"])
        except (Case.DoesNotExist, ValidationError) as exc:
            raise CommandError("Case not found.") from exc
        payload = build_case_graph(case)
        output = Path(options["output"])
        output.parent.mkdir(parents=True, exist_ok=True)
        output.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        if options["apply"]:
            database = os.environ.get("WORKSPACE_ORIENTDB_DATABASE", "")
            if not database.startswith("workspace719_"):
                raise CommandError("Use an isolated WORKSPACE_ORIENTDB_DATABASE: workspace719_...")
            user = os.environ.get("WORKSPACE_ORIENTDB_USER", "")
            password = os.environ.get("WORKSPACE_ORIENTDB_PASSWORD", "")
            if not user or not password:
                raise CommandError("Set WORKSPACE_ORIENTDB_USER and WORKSPACE_ORIENTDB_PASSWORD.")
            from electromotiv_pipeline.config import DEFAULT_SCHEMA_PATH
            from electromotiv_pipeline.orientdb import OrientDBClient

            token = base64.b64encode(f"{user}:{password}".encode()).decode()
            client = OrientDBClient(
                base_url=os.environ.get("WORKSPACE_ORIENTDB_URL", "http://127.0.0.1:2480"),
                database=database,
                auth_header="Basic " + token,
            )
            try:
                if options["initialize"]:
                    client.ensure_schema(DEFAULT_SCHEMA_PATH)
                client.save_graph_document(
                    graph_id=payload["graph_id"],
                    title=payload["title"],
                    source_type=payload["source_type"],
                    nodes=payload["nodes"],
                    edges=payload["edges"],
                )
            except RuntimeError:
                raise CommandError(
                    "OrientDB write failed; local snapshot retained for retry."
                ) from None
        self.stdout.write(
            "Snapshot written." if options["apply"] else "JSON exported; OrientDB unchanged."
        )
