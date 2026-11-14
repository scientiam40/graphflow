"""Durable outbox, leased jobs and publication after verified OrientDB writes."""

import base64
import hashlib
import os
import socket
import struct
import uuid
from datetime import timedelta

from django.conf import settings
from django.db import transaction
from django.db.models import Q
from django.utils import timezone

from .case_graph import build_case_graph
from .models import Case, Document, DocumentVersion, GraphPublication, WorkItem


def enqueue_graph(case):
    return WorkItem.objects.create(case=case, kind="graph", payload=build_case_graph(case))


def orient_client():
    from electromotiv_pipeline.orientdb import OrientDBClient

    database = os.environ.get("WORKSPACE_ORIENTDB_DATABASE", "")
    if not database.startswith("workspace719_"):
        raise RuntimeError("isolated_database_required")
    user = os.environ.get("WORKSPACE_ORIENTDB_USER", "")
    password = os.environ.get("WORKSPACE_ORIENTDB_PASSWORD", "")
    if not user or not password:
        raise RuntimeError("orient_credentials_missing")
    return OrientDBClient(
        base_url=os.environ.get("WORKSPACE_ORIENTDB_URL", "http://127.0.0.1:2480"),
        database=database,
        auth_header="Basic " + base64.b64encode(f"{user}:{password}".encode()).decode(),
    )


def claim(kinds=None):
    now = timezone.now()
    with transaction.atomic():
        pending = WorkItem.objects.select_for_update(skip_locked=True).filter(
            Q(state="pending", available_at__lte=now) | Q(state="running", lease_until__lt=now)
        )
        if kinds is not None:
            pending = pending.filter(kind__in=kinds)
        item = pending.order_by("id").first()
        if item is None:
            return None
        item.state = "running"
        item.attempts += 1
        item.lease_token = uuid.uuid4()
        item.lease_until = now + timedelta(minutes=10)
        item.save()
        return item


def scan_file(path):
    """ClamAV INSTREAM; errors never mark a file clean."""
    host = os.environ.get("CLAMAV_HOST", "127.0.0.1")
    port = int(os.environ.get("CLAMAV_PORT", "3310"))
    with socket.create_connection((host, port), timeout=30) as connection:
        connection.settimeout(60)
        connection.sendall(b"zINSTREAM\0")
        with path.open("rb") as stream:
            while chunk := stream.read(65536):
                connection.sendall(struct.pack("!I", len(chunk)) + chunk)
        connection.sendall(struct.pack("!I", 0))
        reply = b""
        while not reply.endswith(b"\0"):
            part = connection.recv(4096)
            if not part or len(reply) > 8192:
                raise RuntimeError("scanner_invalid_response")
            reply += part
    message = reply.rstrip(b"\0")
    if message == b"stream: OK":
        return "clean"
    if message.startswith(b"stream: ") and message.endswith(b" FOUND"):
        return "infected"
    raise RuntimeError("scanner_failed")


def write_graph(item):
    from electromotiv_pipeline.orientdb import response_rows, sql_string

    payload = item.payload
    client = orient_client()
    # Unique attempt ID prevents expired workers mutating a published snapshot.
    graph_id = payload["graph_id"] + "-" + item.lease_token.hex
    client.save_graph_document(
        graph_id=graph_id,
        title=payload["title"],
        source_type="workspace719",
        nodes=payload["nodes"],
        edges=payload["edges"],
    )
    scope = sql_string(graph_id)
    nodes = response_rows(
        client.command(f"SELECT node_id FROM GraphNode WHERE graph_id = '{scope}'")
    )
    edges = response_rows(
        client.command(f"SELECT edge_id FROM GraphConnection WHERE graph_id = '{scope}'")
    )
    if {str(n["node_id"]) for n in nodes} != {n["id"] for n in payload["nodes"]} or {
        str(e["edge_id"]) for e in edges
    } != {e["id"] for e in payload["edges"]}:
        raise RuntimeError("graph_readback_failed")
    return graph_id


def process_one(kinds=None):
    item = claim(kinds)
    if item is None:
        return False
    try:
        result = None
        if item.kind in ["library", "extract"]:
            from .company_documents import extract_job
            from .guided_documents import install_job

            {"library": install_job, "extract": extract_job}[item.kind](item)
            return True
        if item.kind == "graph":
            result = write_graph(item)
        elif item.kind == "scan":
            doc = DocumentVersion.objects.get(id=item.payload["document_id"], case=item.case)
            target = settings.MEDIA_ROOT / doc.storage_key
            if hashlib.sha256(target.read_bytes()).hexdigest() != doc.sha256:
                raise RuntimeError("file_hash_mismatch")
            result = scan_file(target)
        else:
            raise RuntimeError("unknown_job_kind")
        with transaction.atomic():
            locked = WorkItem.objects.select_for_update().get(id=item.id)
            if locked.state != "running" or locked.lease_token != item.lease_token:
                return True
            # Serialize publications and scan-triggered snapshots per case.
            case = Case.objects.select_for_update().get(id=item.case_id)
            if item.kind == "graph":
                publication = GraphPublication.objects.filter(case=case).first()
                if publication is None or publication.work_id < item.id:
                    if publication is not None:
                        from .graph_state import carry_editor_state

                        carry_editor_state(publication.graph_id, result, item.payload)
                    GraphPublication.objects.update_or_create(
                        case=case, defaults={"graph_id": result, "work_id": item.id}
                    )
            else:
                DocumentVersion.objects.filter(id=item.payload["document_id"]).update(state=result)
                doc = DocumentVersion.objects.get(id=item.payload["document_id"])
                if result == "clean":
                    from .models import CompanyDocument

                    if CompanyDocument.objects.filter(version=doc).exists():
                        WorkItem.objects.create(
                            case=case, kind="extract", payload={"document_id": str(doc.id)}
                        )
                if result == "clean" and doc.document_id:
                    logical = Document.objects.select_related("current_version").get(
                        pk=doc.document_id
                    )
                    if (
                        logical.current_version is None
                        or logical.current_version.number < doc.number
                    ):
                        from .process_engine import invalidate_document

                        invalidate_document(case, logical.id)
                        logical.current_version = doc
                        logical.save(update_fields=["current_version"])
                enqueue_graph(case)
            locked.state, locked.last_error = "done", ""
            locked.save()
    except Exception:
        # Sanitized error, no upstream SQL, file names or credentials.
        WorkItem.objects.filter(id=item.id, lease_token=item.lease_token, state="running").update(
            state="failed" if item.attempts >= 8 else "pending",
            available_at=timezone.now() + timedelta(seconds=min(3600, 2**item.attempts * 5)),
            last_error="processing_failed",
        )
    return True
