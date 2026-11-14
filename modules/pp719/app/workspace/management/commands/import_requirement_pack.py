import json
from pathlib import Path

from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError

from workspace.models import RequirementPack
from workspace.normative_catalog import validate_pack


class Command(BaseCommand):
    help = "Import a human-reviewed normative pack. Does not replace existing versions."

    def add_arguments(self, parser):
        parser.add_argument("path")
        parser.add_argument("--reviewer", required=True)

    def handle(self, *args, **options):
        reviewer = (
            get_user_model()
            .objects.filter(
                username=options["reviewer"], is_active=True, is_staff=True, is_superuser=True
            )
            .first()
        )
        if not reviewer:
            raise CommandError("Проверяющий должен быть действующим системным администратором.")
        try:
            path = Path(options["path"])
            if path.stat().st_size > 1024 * 1024:
                raise ValueError("Максимальный размер — 1 МБ.")
            values = validate_pack(json.loads(path.read_text(encoding="utf-8")))
        except (ValueError, OSError, TypeError) as exc:
            raise CommandError("Не удалось прочитать пакет: " + str(exc)) from None
        if RequirementPack.objects.filter(
            code_prefix=values["code_prefix"], version=values["version"]
        ).exists():
            raise CommandError("Версия уже существует. Подготовьте новую версию.")
        pack = RequirementPack.objects.create(**values, reviewed_by=reviewer)
        self.stdout.write("Проверенный пакет добавлен: " + str(pack.id))
