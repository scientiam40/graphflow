import time

from django.core.management.base import BaseCommand

from workspace.work import process_one


class Command(BaseCommand):
    help = "Run durable graph/scan worker."

    def add_arguments(self, parser):
        parser.add_argument("--once", action="store_true")

    def handle(self, *args, **options):
        while True:
            processed = process_one()
            if options["once"]:
                return
            if not processed:
                time.sleep(2)
