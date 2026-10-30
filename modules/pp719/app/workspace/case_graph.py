"""Rebuildable snapshots compatible with the existing GraphFlow adapter."""

import hashlib
import json


def build_case_graph(case):
    nodes = [
        {"id": str(case.id), "label": case.title, "type": "process", "x": 320, "y": 0},
        {"id": "product", "label": case.product, "type": "product", "x": 320, "y": 150},
    ]
    edges = [
        {
            "id": "product",
            "source": str(case.id),
            "target": "product",
            "type": "produces_result",
            "label": "Продукция",
        }
    ]
    documents = []
    for i, item in enumerate(case.items.select_related("model__product").prefetch_related("sites")):
        item_id = "item-" + str(item.id)
        nodes.append(
            {
                "id": item_id,
                "type": "product",
                "label": item.model.product.name
                + (" / " + item.model.designation if item.model.designation else ""),
                "x": i * 320,
                "y": 250,
                "properties": [
                    {"name": "code", "value": item.code},
                    {
                        "name": "classification",
                        "value": "Проверена"
                        if item.classification_confirmed_at
                        else "Требует проверки",
                    },
                ],
            }
        )
        edges.append(
            {
                "id": "item-contains-" + str(item.id),
                "source": str(case.id),
                "target": item_id,
                "type": "contains",
                "label": "Позиция дела",
            }
        )
        for site in item.sites.all():
            site_id = "site-" + str(site.id)
            if not any(n["id"] == site_id for n in nodes):
                nodes.append(
                    {
                        "id": site_id,
                        "type": "process",
                        "label": site.name,
                        "x": i * 320,
                        "y": 400,
                        "properties": [{"name": "address", "value": site.address}],
                    }
                )
            edges.append(
                {
                    "id": "item-site-" + str(item.id) + "-" + str(site.id),
                    "source": item_id,
                    "target": site_id,
                    "type": "reference",
                    "label": "Производственная площадка",
                }
            )
    for logical in case.logical_documents.select_related("current_version").order_by("id"):
        doc = logical.current_version or logical.versions.order_by("-number").first()
        if doc:
            documents.append(doc)
    for index, doc in enumerate(documents):
        key = str(doc.document_id)
        nodes.append(
            {
                "id": key,
                "label": doc.original_name,
                "type": "data",
                "x": index % 3 * 320,
                "y": 300 + index // 3 * 140,
                "properties": [
                    {"name": "sha256", "value": doc.sha256},
                    {"name": "state", "value": doc.state},
                    {"name": "version", "value": str(doc.number)},
                ],
            }
        )
        edges.append(
            {
                "id": key,
                "source": str(case.id),
                "target": key,
                "type": "has_block",
                "label": "Загружен в дело",
            }
        )
    if case.process_nodes.exists():
        from .process_graph import extend_document_graph, extend_process_graph

        extend_process_graph(case, nodes, edges)
        extend_document_graph(case, nodes, edges)
    from .company_graph import extend_company_graph

    extend_company_graph(case, nodes, edges)
    payload = {
        "title": case.title,
        "source_type": "workspace719",
        "projection_version": 3,
        "case_id": str(case.id),
        "organization_id": str(case.organization_id),
        "revision": case.revision,
        "nodes": nodes,
        "edges": edges,
    }
    digest = hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()
    payload["graph_id"] = f"workspace719-{case.id}-{digest}"
    return payload
