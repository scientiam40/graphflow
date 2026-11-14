from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from workspace.models import Membership, Organization, OrganizationEvent


class Command(BaseCommand):
    help = (
        "Assign an existing organization member as its administrator. "
        "Does not grant platform privileges."
    )

    def add_arguments(self, parser):
        parser.add_argument("--username", required=True)
        parser.add_argument("--organization", required=True, help="Organization UUID")

    @transaction.atomic
    def handle(self, *args, **options):
        organization = (
            Organization.objects.select_for_update().filter(pk=options["organization"]).first()
        )
        user = get_user_model().objects.filter(username=options["username"], is_active=True).first()
        member = (
            Membership.objects.filter(organization=organization, user=user).first()
            if organization and user
            else None
        )
        if member is None:
            raise CommandError("An active existing organization member is required.")
        if not member.can_manage:
            member.can_manage = True
            member.save(update_fields=["can_manage"])
            OrganizationEvent.objects.create(
                organization=organization,
                actor=user,
                action="admin.assigned",
                details={"source": "management_command"},
            )
        self.stdout.write(
            self.style.SUCCESS(
                "Organization administrator assigned. Platform privileges unchanged."
            )
        )
