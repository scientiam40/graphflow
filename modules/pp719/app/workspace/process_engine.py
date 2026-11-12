"""Deterministic process state; visual annotations never complete work."""

from collections import defaultdict

from django.utils import timezone

from .models import ProcessDependency, ProcessEvidence, ProcessNode, ProcessPlan
from .workflow_rules import SUCCESS, evaluate_graph, prerequisite_groups

LABELS = {
    "todo": "Не начато",
    "available": "Можно выполнять",
    "active": "В работе",
    "review": "Ожидает проверки",
    "done": "Выполнено",
    "blocked": "Заблокировано",
    "stale": "Требует пересмотра",
    "waiting": "Ожидает внешнего результата",
    "skipped": "Не требуется",
    "refused": "Получен отказ",
}


def prerequisites_satisfied(case, node, states):
    nodes = {str(n.id): n for n in ProcessNode.objects.filter(case=case)}
    dependencies = defaultdict(list)
    for d in ProcessDependency.objects.filter(node__case=case):
        dependencies[str(d.node_id)].append(str(d.prerequisite_id))
    for mode, keys in prerequisite_groups(node, nodes, dependencies):
        checks = [states[k] in SUCCESS for k in keys]
        if checks and not (all(checks) if mode == "all" else any(checks)):
            return False
    return True


def evaluate(case):
    nodes = list(
        ProcessNode.objects.filter(case=case).select_related("assignee").prefetch_related("items")
    )
    dependencies = defaultdict(list)
    for d in ProcessDependency.objects.filter(node__case=case):
        dependencies[str(d.node_id)].append(str(d.prerequisite_id))
    evidence = defaultdict(list)
    for e in ProcessEvidence.objects.filter(node__case=case).select_related(
        "version__document", "accepted_by"
    ):
        evidence[str(e.node_id)].append(e)
    states, reasons = evaluate_graph(nodes, dependencies, evidence)
    return nodes, states, reasons, dependencies, evidence


def invalidate(case, node_ids, include_self=False):
    dependencies = defaultdict(set)
    for d in ProcessDependency.objects.filter(node__case=case):
        dependencies[str(d.prerequisite_id)].add(str(d.node_id))
    for n in ProcessNode.objects.filter(case=case, parent__isnull=False):
        dependencies[str(n.id)].add(str(n.parent_id))
    roots = {str(k) for k in node_ids}
    affected, frontier = set(roots) if include_self else set(), list(roots)
    visited = set()
    while frontier:
        key = frontier.pop()
        if key in visited:
            continue
        visited.add(key)
        for child in dependencies[key]:
            affected.add(child)
            frontier.append(child)
    ProcessNode.objects.filter(case=case, id__in=affected, state__in=["done", "skipped"]).update(
        stale=True
    )


def invalidate_document(case, document_id):
    roots = ProcessEvidence.objects.filter(
        node__case=case, version__document_id=document_id
    ).values_list("node_id", flat=True)
    invalidate(case, list(roots), include_self=True)


def touch_plan(case):
    ProcessPlan.objects.filter(case=case).update(confirmed_at=None, confirmed_by=None)


def serialize(case):
    nodes, states, reasons, dependencies, evidence = evaluate(case)
    by_id = {str(n.id): n for n in nodes}
    plan = ProcessPlan.objects.filter(case=case).first()
    rows = []
    for n in nodes:
        key = str(n.id)
        rows.append(
            {
                "id": key,
                "parent_id": str(n.parent_id) if n.parent_id else None,
                "item_ids": effective_item_scope(n, by_id),
                "own_item_ids": [str(item.id) for item in n.items.all()],
                "kind": n.kind,
                "title": n.title,
                "description": n.description,
                "completion": n.completion,
                "basis": n.basis,
                "phase": n.phase,
                "required": n.required,
                "dependency_mode": n.dependency_mode,
                "state": states[key],
                "state_label": LABELS[states[key]],
                "reason": reasons[key],
                "result": n.result,
                "external_reference": n.external_reference,
                "assignee_id": n.assignee_id,
                "assignee": n.assignee.username if n.assignee else "",
                "assignee_name": (n.assignee.get_full_name() or n.assignee.username)
                if n.assignee
                else "",
                "due_date": n.due_date.isoformat() if n.due_date else None,
                "overdue": bool(
                    n.due_date and n.due_date < timezone.localdate() and states[key] not in SUCCESS
                ),
                "prerequisites": dependencies[key],
                "evidence": [
                    {
                        "id": str(e.id),
                        "version_id": str(e.version_id),
                        "name": e.version.original_name,
                        "number": e.version.number,
                        "locator": e.locator,
                        "claim": e.claim,
                        "accepted": bool(e.accepted_at),
                        "current": e.version.document.current_version_id == e.version_id,
                        "clean": e.version.state == "clean",
                    }
                    for e in evidence[key]
                ],
            }
        )
    required = [
        r
        for r in rows
        if r["kind"] != "stage"
        and r["required"]
        and r["state"] != "skipped"
        and r["phase"] == "prepare"
    ]
    return {
        "plan": {
            "revision": plan.revision,
            "route": plan.route,
            "basis": plan.basis,
            "target_date": plan.target_date.isoformat() if plan.target_date else None,
            "confirmed": bool(plan.confirmed_at),
            "confirmed_at": plan.confirmed_at.isoformat() if plan.confirmed_at else None,
        }
        if plan
        else None,
        "nodes": rows,
        "item_progress": [
            {
                "id": str(item.id),
                "name": item.model.product.name,
                "designation": item.model.designation,
                "completed": sum(
                    r["state"] == "done"
                    for r in required
                    if not r["item_ids"] or str(item.id) in r["item_ids"]
                ),
                "required": sum(
                    not r["item_ids"] or str(item.id) in r["item_ids"] for r in required
                ),
            }
            for item in case.items.select_related("model__product")
        ],
        "summary": {
            "completed": sum(r["state"] == "done" for r in required),
            "required": len(required),
            "blocked": sum(r["state"] in ["blocked", "stale"] for r in required),
            "review": sum(r["state"] == "review" for r in required),
            "ready": bool(
                plan
                and plan.confirmed_at
                and required
                and all(r["state"] == "done" for r in required)
            ),
        },
    }


def effective_item_scope(node, nodes):
    own = [str(i.id) for i in node.items.all()]
    if own:
        return own
    if node.parent_id:
        return effective_item_scope(nodes[str(node.parent_id)], nodes)
    return []


def seed(case):
    plan = ProcessPlan.objects.create(case=case)
    definitions = [
        (
            "Паспорт продукции и выбор маршрута",
            "prepare",
            [
                (
                    "task",
                    "Описать продукцию, модели и площадки",
                    "Уточнены заявитель, состав продукции, производственные площадки и "
                    "предполагаемая дата подачи.",
                ),
                (
                    "task",
                    "Определить применимые требования и основание маршрута",
                    "Добавлены конкретные требования и ссылки на применимые нормы; "
                    "выбор проверен специалистом.",
                ),
            ],
        ),
        (
            "Готовность организации к работе в ГИСП",
            "prepare",
            [
                (
                    "task",
                    "Проверить учётную запись, полномочия и электронную подпись",
                    "Уполномоченное лицо проверило доступ и средства подписания.",
                )
            ],
        ),
        (
            "Карточки продукции в каталоге ГИСП",
            "prepare",
            [
                (
                    "external",
                    "Подготовить и опубликовать карточки продукции",
                    "Зафиксированы идентификаторы и подтверждение состояния карточек каталога.",
                )
            ],
        ),
        (
            "Требования и доказательства производства",
            "prepare",
            [
                (
                    "task",
                    "Составить и проверить матрицу применимых требований",
                    "Для каждого применимого условия создан узел требования с "
                    "критериями и основанием. Координатор проверил полноту матрицы.",
                )
            ],
        ),
        (
            "Подготовка и внутреннее согласование комплекта",
            "prepare",
            [
                (
                    "task",
                    "Проверить сведения и подготовить материалы заявки",
                    "Устранены противоречия, проверены реквизиты, состав продукции и "
                    "комплект приложений.",
                ),
                (
                    "task",
                    "Согласовать передачу комплекта",
                    "Уполномоченный проверяющий согласовал конкретную версию материалов.",
                ),
            ],
        ),
        (
            "Подача заявки через ГИСП",
            "external",
            [
                (
                    "external",
                    "Зафиксировать подачу и подписание заявки",
                    "Указаны номер заявки, дата и подтверждение отправки уполномоченным лицом.",
                )
            ],
        ),
        (
            "Рассмотрение и работа с замечаниями",
            "external",
            [
                (
                    "external",
                    "Сопроводить рассмотрение по выбранному маршруту",
                    "Получены результаты предусмотренных маршрутом проверок; замечания закрыты.",
                )
            ],
        ),
        (
            "Официальный результат и сопровождение",
            "after",
            [
                (
                    "external",
                    "Зафиксировать официальный результат",
                    "Проверены реквизиты реестровой записи либо зафиксирован иной "
                    "официальный исход.",
                ),
                (
                    "task",
                    "Определить дальнейшие обязанности и контрольные даты",
                    "Установлены применимые сроки, действия при изменениях и "
                    "обязанности по сопровождению.",
                ),
            ],
        ),
    ]
    previous = None
    for title, phase, tasks in definitions:
        stage = ProcessNode.objects.create(case=case, kind="stage", title=title, phase=phase)
        last = None
        for kind, name, completion in tasks:
            node = ProcessNode.objects.create(
                case=case, parent=stage, kind=kind, title=name, completion=completion, phase=phase
            )
            if last:
                ProcessDependency.objects.create(node=node, prerequisite=last)
            elif previous and phase != "prepare":
                ProcessDependency.objects.create(node=node, prerequisite=previous)
            last = node
        if title == "Подготовка и внутреннее согласование комплекта":
            for earlier in ProcessNode.objects.filter(
                case=case, kind="stage", phase="prepare"
            ).exclude(pk=stage.pk):
                ProcessDependency.objects.create(
                    node=stage.children.order_by("created_at").first(), prerequisite=earlier
                )
        if (
            phase == "prepare"
            and title == "Подготовка и внутреннее согласование комплекта"
            or phase != "prepare"
        ):
            previous = stage
    return plan
