from django.db import migrations


def forwards(apps, schema_editor):
    Document = apps.get_model("workspace", "Document")
    Version = apps.get_model("workspace", "DocumentVersion")
    for version in (
        Version.objects.using(schema_editor.connection.alias)
        .filter(document__isnull=True)
        .iterator()
    ):
        # Retain the original node ID so existing graph notes remain attached.
        document = Document.objects.using(schema_editor.connection.alias).create(
            id=version.id,
            case_id=version.case_id,
            current_version_id=version.id if version.state == "clean" else None,
        )
        version.document_id = document.id
        version.save(using=schema_editor.connection.alias, update_fields=["document"])


class Migration(migrations.Migration):
    dependencies = [
        ("workspace", "0004_invitation_organizationevent_documentversion_number_and_more")
    ]
    operations = [migrations.RunPython(forwards, migrations.RunPython.noop)]
