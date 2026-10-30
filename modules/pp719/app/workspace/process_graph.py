"""Project the workflow into the existing GraphFlow/OrientDB publication."""

from .process_engine import serialize


def extend_process_graph(case, nodes, edges):
    process = serialize(case)
    for i, n in enumerate(process["nodes"]):
        key = "process-" + n["id"]
        nodes.append(
            {
                "id": key,
                "label": n["title"],
                "type": "process" if n["kind"] == "stage" else "task",
                "x": (i % 3) * 390,
                "y": 500 + (i // 3) * 190,
                "properties": [
                    {"name": "status", "value": "workflow:" + n["state"]},
                    {"name": "состояние", "value": n["state_label"]},
                    {"name": "description", "value": n["description"] or n["completion"]},
                    {"name": "source", "value": n["basis"] or "Внутренняя работа"},
                    {"name": "ответственный", "value": n["assignee"] or "Не назначен"},
                    {"name": "план", "value": n["due_date"] or "Не задан"},
                    {"name": "факт", "value": n["result"]},
                    {"name": "блокировка", "value": "; ".join(n["reason"])},
                    {"name": "workflow_node_id", "value": n["id"]},
                ],
            }
        )
        parent = "process-" + n["parent_id"] if n["parent_id"] else str(case.id)
        for item_id in n["item_ids"]:
            edges.append(
                {
                    "id": "scope-" + item_id + "-" + n["id"],
                    "source": "item-" + item_id,
                    "target": key,
                    "type": "reference",
                    "label": "Относится к позиции",
                }
            )
        edges.append(
            {
                "id": "process-parent-" + n["id"],
                "source": parent,
                "target": key,
                "type": "contains",
                "label": "Этап" if n["kind"] == "stage" else "Работа / требование",
            }
        )
        for prerequisite in n["prerequisites"]:
            edges.append(
                {
                    "id": "dependency-" + prerequisite + "-" + n["id"],
                    "source": "process-" + prerequisite,
                    "target": key,
                    "type": "follow",
                    "label": "Предпосылка",
                }
            )
        for e in n["evidence"]:
            from .models import DocumentVersion

            version = DocumentVersion.objects.get(pk=e["version_id"])
            edges.append(
                {
                    "id": "evidence-" + e["id"],
                    "source": str(version.document_id),
                    "target": key,
                    "type": "reference",
                    "label": "Подтверждает: " + e["locator"][:80],
                }
            )


def extend_document_graph(case, nodes, edges):
    from .document_workspace import overview
    from .process_forms import content_defaults, form_defaults

    actor = case.grants.select_related("user").first()
    if not actor:
        return
    data = overview(case, actor.user, form_defaults(case, actor.user), content_defaults(case))
    stages = {n.title: n for n in case.process_nodes.filter(kind="stage")}
    statuses = {
        "prepared": "done",
        "editing": "active",
        "outdated": "stale",
        "scanning": "review",
        "blocked": "blocked",
    }
    for row in data["checklist"]:
        key = "form-" + (row["id"] or row["builtin_key"])
        nodes.append(
            {
                "id": key,
                "label": row["title"],
                "type": "data",
                "x": 0,
                "y": 0,
                "properties": [
                    {"name": "status", "value": "workflow:" + statuses.get(row["status"], "todo")},
                    {"name": "назначение", "value": "Рабочий документ подготовки"},
                    {
                        "name": "готовность",
                        "value": f"{row['fields_filled']}/{row['fields_total']} полей",
                    },
                    {"name": "не хватает", "value": "; ".join(row["missing"])},
                    {
                        "name": "проверка",
                        "value": "Сформированный проект требует проверки содержания",
                    },
                ],
            }
        )
        parents = ["process-" + str(stages[t].id) for t in row["stages"] if t in stages]
        for parent in parents or [str(case.id)]:
            edges.append(
                {
                    "id": parent + "-" + key,
                    "source": parent,
                    "target": key,
                    "type": "contains",
                    "label": "Подготовить документ",
                }
            )
        if row["id"]:
            latest = (
                case.generated_forms.filter(template_id=row["id"])
                .select_related("version")
                .order_by("-created_at")
                .first()
            )
            if latest:
                edges.append(
                    {
                        "id": key + "-file",
                        "source": key,
                        "target": str(latest.version.document_id),
                        "type": "produces_result",
                        "label": "Сформированная версия",
                    }
                )
    for stage in data["materials"]:
        for index, title in enumerate(stage["expected"]):
            key = f"material-{stage['id']}-{index}"
            nodes.append(
                {
                    "id": key,
                    "label": title,
                    "type": "data",
                    "x": 0,
                    "y": 0,
                    "properties": [
                        {
                            "name": "status",
                            "value": "workflow:review" if stage["evidence"] else "workflow:todo",
                        },
                        {"name": "назначение", "value": "Необходимый материал / сведения этапа"},
                        {
                            "name": "проверка",
                            "value": "Достаточность подтверждений проверяет специалист",
                        },
                    ],
                }
            )
            edges.append(
                {
                    "id": key,
                    "source": "process-" + stage["id"],
                    "target": key,
                    "type": "contains",
                    "label": "Необходимые сведения",
                }
            )
