"""Carry editor state between verified snapshots under the case publication lock."""

import json


def carry_editor_state(old_id, new_id, payload):
    from electromotiv_pipeline.orientdb import response_rows, sql_string

    from .work import orient_client

    client = orient_client()
    old_scope, new_scope = "graph:" + old_id, "graph:" + new_id
    nodes = {n["id"] for n in payload["nodes"]}
    edges = {e["id"] for e in payload["edges"]}
    fields = {
        "GraphAnnotation": [
            "notation",
            "element_id",
            "element_kind",
            "payload_json",
            "revision",
            "created_at",
            "updated_at",
        ],
        "GraphGroup": [
            "notation",
            "group_id",
            "title",
            "node_ids_json",
            "child_group_ids_json",
            "collapsed",
            "revision",
            "created_at",
            "updated_at",
        ],
        "GraphView": ["view_id", "name", "state_json", "revision", "created_at", "updated_at"],
    }
    for kind, allowed in fields.items():
        rows = response_rows(
            client.command(f"SELECT FROM {kind} WHERE graph_id = '{sql_string(old_scope)}'")
        )
        # A retry uses a fresh graph ID, so no partial copied state is ever published.
        expected = []
        for row in rows:
            if kind == "GraphAnnotation" and row["element_id"] not in (
                nodes if row["element_kind"] == "node" else edges
            ):
                continue
            data = {key: row[key] for key in allowed if key in row}
            if kind == "GraphGroup":
                data["node_ids_json"] = json.dumps(
                    [n for n in json.loads(data.get("node_ids_json", "[]")) if n in nodes]
                )
            data["graph_id"] = new_scope
            client.create_vertex(kind, data)
            expected.append(data)
        actual = response_rows(
            client.command(f"SELECT FROM {kind} WHERE graph_id = '{sql_string(new_scope)}'")
        )

        def canonical(row, fields=tuple(allowed)):
            return json.dumps(
                {k: row[k] for k in ["graph_id", *fields] if k in row}, sort_keys=True
            )

        if sorted(map(canonical, actual)) != sorted(map(canonical, expected)):
            raise RuntimeError("editor_state_readback_failed")
