import os

from django.core.management.base import BaseCommand, CommandError

from electromotiv_pipeline.config import DEFAULT_SCHEMA_PATH
from workspace.work import orient_client


class Command(BaseCommand):
    help = "Initialize only the dedicated workspace719_ database."

    def handle(self, *args, **options):
        client = orient_client()
        client.ensure_schema(DEFAULT_SCHEMA_PATH)
        password = os.environ.get("GRAPHFLOW_ORIENT_RUNTIME_PASSWORD", "")
        if password:
            from electromotiv_pipeline.orientdb import response_rows, sql_string

            if len(password) < 24:
                raise CommandError("Runtime password must contain at least 24 characters.")
            rows = response_rows(client.command("SELECT name FROM OUser WHERE name = 'graphflow'"))
            if not rows:
                try:
                    client.command(
                        "CREATE USER graphflow IDENTIFIED BY '"
                        + sql_string(password)
                        + "' ROLE writer"
                    )
                except RuntimeError:
                    raise CommandError("Runtime graph user could not be created.") from None
            import base64

            from electromotiv_pipeline.orientdb import OrientDBClient

            runtime = OrientDBClient(
                base_url=client.base_url,
                database=client.database,
                auth_header="Basic " + base64.b64encode(f"graphflow:{password}".encode()).decode(),
            )
            try:
                runtime.command("SELECT FROM GraphDocument LIMIT 1")
            except RuntimeError:
                raise CommandError("Runtime graph credentials could not be verified.") from None
        self.stdout.write("Graph store initialized.")
