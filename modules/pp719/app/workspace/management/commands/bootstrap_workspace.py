import os

from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from workspace.models import Case, CaseGrant, Membership, Organization


class Command(BaseCommand):
    help = "Create an explicitly configured workspace owner; never resets an existing password."

    def add_arguments(self, parser):
        parser.add_argument("--username", required=True)
        parser.add_argument("--organization", required=True)
        parser.add_argument("--sample", action="store_true")

    @transaction.atomic
    def handle(self, *args, **options):
        password = os.environ.get("GRAPHFLOW_BOOTSTRAP_PASSWORD", "")
        if not password:
            raise CommandError("Set GRAPHFLOW_BOOTSTRAP_PASSWORD.")
        validate_password(password)
        if get_user_model().objects.filter(username=options["username"]).exists():
            raise CommandError("User already exists. Password was not changed.")
        user = get_user_model().objects.create_user(username=options["username"], password=password)
        organization = Organization.objects.create(name=options["organization"])
        Membership.objects.create(
            user=user, organization=organization, can_create=True, can_manage=True
        )
        if options["sample"]:
            case = Case.objects.create(
                organization=organization,
                title="Аккумуляторные модули — подготовка комплекта",
                product="Учебный пример продукции",
            )
            CaseGrant.objects.create(user=user, case=case, role="coordinator")
        self.stdout.write(self.style.SUCCESS("Workspace created. Credentials were not printed."))
