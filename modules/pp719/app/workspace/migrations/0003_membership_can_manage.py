from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("workspace", "0002_graphpublication_workitem")]
    operations = [
        migrations.AddField(
            model_name="membership", name="can_manage", field=models.BooleanField(default=False)
        )
    ]
