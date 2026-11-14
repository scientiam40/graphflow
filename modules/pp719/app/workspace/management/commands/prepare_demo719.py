"""Create isolated, synthetic demo cases; never reset existing work or grant admin rights."""

import hashlib
import io
import json
import os
from datetime import timedelta
from uuid import NAMESPACE_URL, UUID, uuid5

from django.contrib.auth import get_user_model
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.test import Client
from django.utils import timezone
from docx import Document as Word

from workspace.form_library import install_library, store_document
from workspace.models import (
    AuditEvent,
    Case,
    CaseGrant,
    CaseItem,
    Membership,
    Organization,
    ProcessDependency,
    ProcessEvidence,
    ProcessExternalEvent,
    ProcessNode,
    ProcessPackage,
    Product,
    ProductionSite,
    ProductModel,
    WorkItem,
)
from workspace.process_engine import seed, serialize
from workspace.work import enqueue_graph

MARK = "УЧЕБНЫЙ ПРИМЕР. Сведения вымышлены; нормативное соответствие не установлено."


class Command(BaseCommand):
    help = "Подготовить три учебных дела без изменения существующих дел и прав администратора."

    def add_arguments(self, parser):
        parser.add_argument("--username", required=True)
        parser.add_argument("--organization", required=True)
        parser.add_argument("--finalize", action="store_true")

    def handle(self, *args, **options):
        if os.environ.get("GRAPHFLOW_DEV") != "1" or not os.environ.get(
            "WORKSPACE_ORIENTDB_DATABASE", ""
        ).endswith("_stage"):
            raise CommandError("Команда разрешена только на локальном учебном стенде.")
        actor = (
            get_user_model().objects.filter(username=options["username"], is_active=True).first()
        )
        org = Organization.objects.filter(pk=UUID(options["organization"])).first()
        if (
            actor is None
            or org is None
            or not Membership.objects.filter(user=actor, organization=org).exists()
        ):
            raise CommandError("Нужны существующий участник и его организация.")
        for index, name in enumerate(
            [
                "Подготовка и проверка доказательств",
                "Комплект к согласованию",
                "Рассмотрение и замечания",
            ],
            1,
        ):
            key = uuid5(NAMESPACE_URL, f"graphflow719-demo-v1:{org.id}:{actor.id}:{index}")
            paths = []
            try:
                with transaction.atomic():
                    Organization.objects.select_for_update().get(pk=org.pk)
                    case = Case.objects.filter(pk=key).first()
                    if case is None:
                        case = self.create_case(key, org, actor, index, name, paths)
                if options["finalize"]:
                    self.finalize(case, actor, index)
                self.stdout.write(f"Демонстрационное дело {index}: {case.id}")
            except Exception:
                # Only files authored by this failed transaction are removed.
                for path in paths:
                    if not WorkItem.objects.filter(
                        payload__document_id__isnull=False, case_id=key
                    ).exists():
                        path.unlink(missing_ok=True)
                raise

    def create_case(self, key, org, actor, index, name, paths):
        case = Case.objects.create(
            id=key,
            organization=org,
            title="ДЕМО 719 · " + name,
            product="Учебный шкаф управления GF-DEMO",
            status="process",
        )
        CaseGrant.objects.create(case=case, user=actor, role="coordinator")
        product = Product.objects.create(
            organization=org, name=case.product, purpose=MARK + " Макет управления учебным стендом."
        )
        model = ProductModel.objects.create(product=product, designation="GF-DEMO-01")
        site = ProductionSite.objects.create(
            organization=org,
            name="Учебная площадка",
            address="Вымышленный адрес; для демонстрации интерфейса",
        )
        item = CaseItem.objects.create(
            case=case,
            model=model,
            classification_basis="Код ОКПД2 не определён. Требуется проверка специалистом.",
        )
        item.sites.add(site)
        plan = seed(case)
        plan.basis = (
            MARK + " Общая модель подготовки по ПП №719. Требования ниже являются "
            "учебными условиями проверки документов, а не отраслевыми нормами."
        )
        plan.target_date = timezone.localdate() + timedelta(days=30)
        plan.save()
        nodes = list(case.process_nodes.exclude(kind="stage"))
        for n in nodes:
            n.assignee = actor
            n.description = MARK
            n.due_date = timezone.localdate() + timedelta(days=7)
            if n.phase == "prepare" and n.kind != "external":
                n.state = "done"
                n.result = "Выполнено в учебном сценарии; юридическое подтверждение не выполнялось."
                n.reviewed_by, n.reviewed_at = actor, timezone.now()
            n.save()
        production = case.process_nodes.get(
            kind="stage", title="Требования и доказательства производства"
        )
        checks = []
        for pos, title in enumerate(
            [
                "Проверить комплект конструкторских материалов",
                "Сопоставить перечень производственных операций",
                "Подтвердить сведения о площадке",
            ]
        ):
            node = ProcessNode.objects.create(
                case=case,
                parent=production,
                kind="requirement",
                title=title,
                basis="Учебное условие №"
                + str(pos + 1)
                + ". Не является нормативным требованием ПП №719.",
                description=MARK,
                completion="Ответственный проверил актуальную версию учебного документа.",
                assignee=actor,
                due_date=timezone.localdate() + timedelta(days=5),
                state="done" if index != 1 or pos == 0 else "review" if pos == 1 else "todo",
                result="Учебная содержательная проверка выполнена."
                if index != 1 or pos == 0
                else "",
            )
            node.items.add(item)
            checks.append(node)
            if index == 1 and pos == 2:
                continue
            word = Word()
            word.add_paragraph("ДЕМОНСТРАЦИОННЫЙ ДОКУМЕНТ")
            word.add_paragraph(MARK)
            word.add_paragraph(case.product + " / GF-DEMO-01")
            word.add_paragraph(title)
            word.add_paragraph(
                "Учебная запись: описание макета, операции сборки и проверки. "
                "Фактические сведения предприятия не использованы."
            )
            stream = io.BytesIO()
            word.save(stream)
            version = store_document(
                case,
                actor,
                f"ДЕМО-{pos + 1} — подтверждающий материал.docx",
                stream.getvalue(),
                paths,
            )
            accepted = index != 1 or pos == 0
            ProcessEvidence.objects.create(
                node=node,
                version=version,
                locator="Страница 1",
                claim=MARK,
                accepted_by=actor if accepted else None,
                accepted_at=timezone.now() if accepted else None,
            )
        if index == 1:
            assembly = case.process_nodes.get(
                title="Проверить сведения и подготовить материалы заявки"
            )
            assembly.state, assembly.result = "todo", ""
            assembly.save()
            approval = case.process_nodes.get(title="Согласовать передачу комплекта")
            approval.state, approval.result = "todo", ""
            approval.save()
        install_library(case, actor, paths)
        AuditEvent.objects.create(
            case=case,
            actor=actor,
            action="demo.prepared",
            details={"scenario": index, "synthetic": True, "normative_verified": False},
        )
        enqueue_graph(case)
        return case

    def finalize(self, case, actor, index):
        # Initial scanner publication invalidates linked completed nodes. Reconcile
        # only untouched synthetic seed data, once, after all files passed ClamAV.
        if not AuditEvent.objects.filter(case=case, action="demo.scan_reconciled").exists():
            if case.documents.exclude(state="clean").exists():
                raise CommandError(
                    "Дождитесь проверки всех учебных файлов и повторите с --finalize."
                )
            if AuditEvent.objects.filter(
                case=case,
                action__in=[
                    "process.transition",
                    "process.node.update",
                    "process.evidence.add",
                    "process.evidence.accept",
                ],
            ).exists():
                raise CommandError(
                    "Учебное дело уже изменялось пользователем; "
                    "автоматическая подготовка остановлена."
                )
            with transaction.atomic():
                Case.objects.select_for_update().get(pk=case.pk)
                case.process_nodes.filter(state="done").update(stale=False)
                AuditEvent.objects.create(
                    case=case,
                    actor=actor,
                    action="demo.scan_reconciled",
                    details={"synthetic": True},
                )
        if AuditEvent.objects.filter(case=case, action="demo.finalized").exists():
            return
        if case.documents.exclude(state="clean").exists():
            raise CommandError("Дождитесь проверки всех учебных файлов и повторите с --finalize.")
        with transaction.atomic():
            case = Case.objects.select_for_update().get(pk=case.pk)
            for node in case.process_nodes.filter(kind="external", phase="prepare"):
                ProcessExternalEvent.objects.create(
                    case=case,
                    node=node,
                    kind="catalog",
                    reference="DEMO-CATALOG-01",
                    details=MARK + " Учебная карточка каталога; в ГИСП не создавалась.",
                    occurred_at=timezone.now(),
                    recorded_by=actor,
                )
                node.state, node.result = (
                    "done",
                    "Учебное внешнее событие; реальная публикация отсутствует.",
                )
                node.save()
            if index > 1:
                plan = case.process_plan
                plan.confirmed_at, plan.confirmed_by = timezone.now(), actor
                plan.save()
            enqueue_graph(case)
        # Exercise the same save/generation endpoint used by the cabinet.
        client = Client()
        client.force_login(actor)
        base = f"/api/cases/{case.id}"
        forms = client.get(base + "/forms").json()
        passport = next(t for t in forms["items"] if t["builtin_key"] == "passport-v1")
        values = {
            k: forms["defaults"].get(k)
            or "Не определено; требуется проверка специалистом (учебный пример)."
            for k in passport["placeholders"]
        }
        response = client.post(
            base + "/forms/" + passport["id"] + "/generate",
            {
                "save": True,
                "request_id": str(uuid5(NAMESPACE_URL, f"demo-passport:{case.id}")),
                "revision": forms["revision"],
                "values": values,
            },
            content_type="application/json",
        )
        if response.status_code not in [200, 201]:
            raise CommandError("Не удалось сформировать учебный паспорт.")
        if index == 3:
            with transaction.atomic():
                case = Case.objects.select_for_update().get(pk=case.pk)
                snapshot = serialize(case)
                if not snapshot["summary"]["ready"]:
                    raise CommandError("Учебный комплект ещё не готов.")
                snapshot["demonstration"] = {"synthetic": True, "warning": MARK}
                snapshot["title"], snapshot["product"] = case.title, case.product
                from workspace.products import product_data

                snapshot["product_passport"] = product_data(case)
                snapshot["documents"] = [
                    {
                        "id": str(v.id),
                        "name": v.original_name,
                        "sha256": v.sha256,
                        "number": v.number,
                    }
                    for v in case.documents.filter(state="clean").exclude(
                        id__in=case.form_templates.values("version_id")
                    )
                ]
                package = ProcessPackage.objects.create(
                    case=case,
                    snapshot=snapshot,
                    sha256=hashlib.sha256(
                        json.dumps(snapshot, sort_keys=True, ensure_ascii=False).encode()
                    ).hexdigest(),
                    created_by=actor,
                )
                submission = case.process_nodes.get(
                    title="Зафиксировать подачу и подписание заявки"
                )
                for kind, ref, detail in [
                    (
                        "submission",
                        "DEMO-SUBMISSION-01",
                        "Учебная подача; материалы в ГИСП не передавались.",
                    ),
                    (
                        "remark",
                        "DEMO-REMARK-01",
                        "Уточнить обозначение модели в перечне материалов.",
                    ),
                ]:
                    ProcessExternalEvent.objects.create(
                        case=case,
                        node=submission if kind == "submission" else None,
                        package=package,
                        kind=kind,
                        reference=ref,
                        details=MARK + " " + detail,
                        occurred_at=timezone.now(),
                        recorded_by=actor,
                    )
                submission.state, submission.result = (
                    "done",
                    MARK + " Учебная подача зарегистрирована.",
                )
                submission.save()
                review = case.process_nodes.get(
                    title="Сопроводить рассмотрение по выбранному маршруту"
                )
                review.state, review.result = "waiting", "Ожидается ответ на учебное замечание."
                review.save()
                correction = ProcessNode.objects.create(
                    case=case,
                    parent=review.parent,
                    title="Уточнить обозначение модели и подготовить ответ",
                    description=MARK,
                    completion="В учебном ответе согласованы обозначения модели.",
                    phase="external",
                    state="active",
                    assignee=actor,
                    due_date=timezone.localdate() + timedelta(days=3),
                )
                ProcessDependency.objects.create(node=review, prerequisite=correction)
        AuditEvent.objects.create(
            case=case,
            actor=actor,
            action="demo.finalized",
            details={"scenario": index, "synthetic": True},
        )
        enqueue_graph(case)
