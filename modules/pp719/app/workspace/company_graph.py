"""Expose provenance in GraphFlow without exposing unrelated private cases."""

from .company_documents import FACT_LABELS, confirmed_facts


def extend_company_graph(case, nodes, edges):
    company_id = "company-" + str(case.organization_id)
    nodes.append(
        {"id": company_id, "type": "process", "label": case.organization.name, "x": -600, "y": 0}
    )
    edges.append(
        {
            "id": company_id,
            "source": company_id,
            "target": str(case.id),
            "type": "contains",
            "label": "Продукция компании",
        }
    )
    sources = set()
    for index, fact in enumerate(confirmed_facts(case).order_by("id")[:100]):
        source = fact.document
        source_id = "company-source-" + str(source.id)
        fact_id = "fact-" + str(fact.id)
        if source_id not in sources:
            nodes.append(
                {
                    "id": source_id,
                    "type": "data",
                    "label": source.version.original_name,
                    "x": -900,
                    "y": 200 + index * 120,
                    "properties": [{"name": "sha256", "value": source.version.sha256}],
                }
            )
            edges.append(
                {
                    "id": source_id,
                    "source": company_id,
                    "target": source_id,
                    "type": "has_block",
                    "label": "Общий источник",
                }
            )
            sources.add(source_id)
        nodes.append(
            {
                "id": fact_id,
                "type": "data",
                "label": FACT_LABELS.get(fact.key, fact.key) + ": " + fact.value[:200],
                "x": -550,
                "y": 200 + index * 120,
                "properties": [
                    {"name": "source_locator", "value": fact.locator},
                    {"name": "review", "value": "Подтверждено специалистом"},
                ],
            }
        )
        edges.append(
            {
                "id": fact_id + "-source",
                "source": source_id,
                "target": fact_id,
                "type": "reference",
                "label": "Подтверждает значение",
            }
        )
        edges.append(
            {
                "id": fact_id + "-use",
                "source": fact_id,
                "target": str(case.id),
                "type": "reference",
                "label": "Доступно для подготовки документов",
            }
        )
