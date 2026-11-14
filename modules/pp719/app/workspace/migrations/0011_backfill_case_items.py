from django.db import migrations


def forwards(apps, schema_editor):
    alias = schema_editor.connection.alias
    Case = apps.get_model("workspace", "Case")
    Product = apps.get_model("workspace", "Product")
    ProductModel = apps.get_model("workspace", "ProductModel")
    CaseItem = apps.get_model("workspace", "CaseItem")
    for case in Case.objects.using(alias).all().iterator():
        if CaseItem.objects.using(alias).filter(case_id=case.id).exists():
            continue
        product = Product.objects.using(alias).create(
            organization_id=case.organization_id, name=case.product
        )
        model = ProductModel.objects.using(alias).create(product_id=product.id)
        CaseItem.objects.using(alias).create(case_id=case.id, model_id=model.id, code=case.code)


class Migration(migrations.Migration):
    dependencies = [
        ("workspace", "0010_caseitem_processnode_items_product_productionsite_and_more")
    ]
    operations = [migrations.RunPython(forwards, migrations.RunPython.noop)]
