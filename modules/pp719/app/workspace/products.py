"""Case-scoped product commands; changes invalidate approvals and projections."""

from django.db import transaction
from django.http import JsonResponse
from django.utils import timezone

from .models import AuditEvent, Case, CaseItem, ProcessPlan, Product, ProductionSite, ProductModel
from .process_engine import invalidate, touch_plan
from .views import ApiError, api, body, grant_for, text
from .work import enqueue_graph


def bootstrap_item(case):
    product = Product.objects.create(organization=case.organization, name=case.product)
    model = ProductModel.objects.create(product=product)
    return CaseItem.objects.create(case=case, model=model, code=case.code)


def product_data(case):
    items = []
    for item in case.items.select_related("model__product").prefetch_related("sites"):
        items.append(
            {
                "id": str(item.id),
                "name": item.model.product.name,
                "designation": item.model.designation,
                "purpose": item.model.product.purpose,
                "code": item.code,
                "classification_basis": item.classification_basis,
                "classification_confirmed": bool(item.classification_confirmed_at),
                "catalog_reference": item.catalog_reference,
                "site_ids": [str(s.id) for s in item.sites.all()],
            }
        )
    sites = ProductionSite.objects.filter(case_items__case=case).distinct().order_by("name", "id")
    return {
        "revision": case.revision,
        "items": items,
        "sites": [{"id": str(s.id), "name": s.name, "address": s.address} for s in sites],
    }


def changed(case, user, action, details):
    case.revision += 1
    case.save(update_fields=["revision", "updated_at"])
    touch_plan(case)
    plan = ProcessPlan.objects.filter(case=case).first()
    if plan:
        plan.revision += 1
        plan.save(update_fields=["revision"])
    invalidate(case, list(case.process_nodes.values_list("id", flat=True)), include_self=True)
    AuditEvent.objects.create(case=case, actor=user, action=action, details=details)
    enqueue_graph(case)


@api("GET", "POST")
def products(request, case_id):
    grant = grant_for(request, case_id, coordinator=request.method == "POST")
    if request.method == "GET":
        return JsonResponse(product_data(grant.case))
    data = body(request)
    with transaction.atomic():
        case = Case.objects.select_for_update().get(pk=case_id)
        grant_for(request, case_id, coordinator=True)
        if type(data.get("revision")) is not int or data["revision"] != case.revision:
            raise ApiError("Паспорт изменён другим пользователем. Обновите данные.", 409)
        action = text(data, "action", 40)
        if action == "item.create":
            if case.items.count() >= 100:
                raise ApiError("Лимит: 100 позиций в деле.", 409)
            product = Product.objects.create(
                organization=case.organization,
                name=text(data, "name", 240),
                purpose=text(data, "purpose", 6000, required=False),
            )
            model = ProductModel.objects.create(
                product=product, designation=text(data, "designation", 240, required=False)
            )
            item = CaseItem.objects.create(case=case, model=model)
            update_item(case, item, data)
            details = {"item_id": str(item.id)}
        elif action in ["item.update", "classification.confirm"]:
            item = (
                case.items.select_related("model__product").filter(pk=data.get("item_id")).first()
            )
            if item is None:
                raise ApiError("Позиция не найдена.", 404)
            if action == "item.update":
                update_item(case, item, data)
            else:
                if not item.code or not item.classification_basis:
                    raise ApiError("Укажите код и основание классификации.")
                item.classification_confirmed_at = timezone.now()
                item.classification_confirmed_by = request.user
                item.save()
            details = {"item_id": str(item.id)}
        elif action == "site.create":
            if ProductionSite.objects.filter(case_items__case=case).distinct().count() >= 50:
                raise ApiError("Лимит: 50 площадок в деле.", 409)
            item = case.items.filter(pk=data.get("item_id")).first()
            if item is None:
                raise ApiError("Выберите позицию для площадки.")
            site = ProductionSite.objects.create(
                organization=case.organization,
                name=text(data, "name", 240),
                address=text(data, "address", 3000),
            )
            item.sites.add(site)
            details = {"site_id": str(site.id), "item_id": str(item.id)}
        else:
            raise ApiError("Неизвестное действие паспорта.")
        changed(case, request.user, "product." + action, details)
    return JsonResponse(product_data(case))


def update_item(case, item, data):
    product, model = item.model.product, item.model
    # Cross-case shared cards must be versioned before allowing in-place edits.
    if CaseItem.objects.filter(model__product=product).exclude(case=case).exists():
        raise ApiError(
            "Общая карточка используется в другом деле. Создайте отдельную позицию.", 409
        )
    if "name" in data:
        product.name = text(data, "name", 240)
    if "purpose" in data:
        product.purpose = text(data, "purpose", 6000, required=False)
    if "designation" in data:
        model.designation = text(data, "designation", 240, required=False)
    for key, limit in [("code", 40), ("classification_basis", 6000), ("catalog_reference", 240)]:
        if key in data:
            setattr(item, key, text(data, key, limit, required=False))
    if "site_ids" in data:
        ids = data["site_ids"]
        if not isinstance(ids, list) or any(not isinstance(x, str) for x in ids) or len(ids) > 50:
            raise ApiError("Проверьте список площадок.")
        sites = ProductionSite.objects.filter(case_items__case=case, pk__in=ids).distinct()
        if sites.count() != len(set(ids)):
            raise ApiError("Площадка не найдена в этом деле.", 404)
        item.sites.set(sites)
    item.classification_confirmed_at = item.classification_confirmed_by = None
    product.save()
    model.save()
    item.save()
