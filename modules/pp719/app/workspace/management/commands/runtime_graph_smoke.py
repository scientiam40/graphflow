"""Verify database-scoped runtime credentials on the isolated local stage."""

import base64
import os
import secrets
import urllib.request
import uuid

from django.core.management.base import BaseCommand, CommandError

from electromotiv_pipeline.orientdb import OrientDBClient
from workspace.work import orient_client


class Command(BaseCommand):
    def handle(self, *args, **options):
        if not os.environ.get("WORKSPACE_ORIENTDB_DATABASE", "").endswith("_stage"):
            raise CommandError("Runtime smoke is restricted to the local stage database.")
        root = orient_client()
        from electromotiv_pipeline.orientdb import response_rows

        # Test-only user is confined to this stage database, with a fresh name per run.
        username = "smoke" + uuid.uuid4().hex[:16]
        password = secrets.token_urlsafe(32)
        root.command(f"CREATE USER {username} IDENTIFIED BY '{password}' ROLE writer")
        runtime = OrientDBClient(
            base_url=root.base_url,
            database=root.database,
            auth_header="Basic " + base64.b64encode(f"{username}:{password}".encode()).decode(),
        )
        control = "workspace719_smoke_control_" + uuid.uuid4().hex
        unauthorized = "workspace719_smoke_denied_" + uuid.uuid4().hex
        control_created = False
        try:
            runtime.command("SELECT FROM GraphDocument LIMIT 1")
            graph_id = "runtime-smoke-" + uuid.uuid4().hex
            runtime.save_graph_document(
                graph_id=graph_id,
                title="Runtime smoke",
                source_type="test",
                nodes=[{"id": "smoke", "label": "Smoke", "type": "task"}],
                edges=[],
            )
            rows = response_rows(
                runtime.command(f"SELECT FROM GraphNode WHERE graph_id = '{graph_id}'")
            )
            if len(rows) != 1:
                raise CommandError("Runtime graph readback failed.")
            root.request_server(f"/database/{control}/plocal", method="POST")
            control_created = True
            foreign = OrientDBClient(
                base_url=root.base_url, database=control, auth_header=runtime.auth_header
            )
            expect_denied(lambda: foreign.command("SELECT FROM V LIMIT 1"))
            try:
                expect_denied(
                    lambda: runtime.request_server(
                        f"/database/{unauthorized}/plocal", method="POST"
                    )
                )
            finally:
                databases = root.request_server("/listDatabases").get("databases", [])
                if unauthorized in databases:
                    delete_probe_database(root, unauthorized)
        finally:
            root.command(f"DROP USER {username}")
            if control_created:
                delete_probe_database(root, control)
        self.stdout.write(
            "Runtime smoke passed: own graph write/read; other database and creation denied."
        )


def expect_denied(action):
    try:
        action()
    except RuntimeError as exc:
        if "HTTP 401" in str(exc) or "HTTP 403" in str(exc):
            return
        raise CommandError("Permission test failed without an authorization denial.") from None
    raise CommandError("Runtime user unexpectedly performed a privileged operation.")


def delete_probe_database(root, name):
    if not name.startswith(("workspace719_smoke_control_", "workspace719_smoke_denied_")):
        raise CommandError("Only temporary probe databases may be removed.")
    # OrientDB returns HTTP 204 / an empty body here; no JSON decoder is needed.
    request = urllib.request.Request(
        root.base_url + "/database/" + name,
        headers={"Authorization": root.auth_header},
        method="DELETE",
    )
    with urllib.request.urlopen(request, timeout=30) as response:
        response.read()
    if name in root.request_server("/listDatabases").get("databases", []):
        raise CommandError("Temporary probe database cleanup failed.")
