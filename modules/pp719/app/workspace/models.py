import uuid

from django.conf import settings
from django.db import models
from django.utils import timezone


class Organization(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    name = models.CharField(max_length=240)


class Membership(models.Model):
    organization = models.ForeignKey(Organization, on_delete=models.CASCADE)
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    can_create = models.BooleanField(default=False)
    can_manage = models.BooleanField(default=False)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["organization", "user"], name="unique_membership")
        ]


class Case(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    organization = models.ForeignKey(Organization, on_delete=models.PROTECT)
    title = models.CharField(max_length=240)
    product = models.CharField(max_length=240)
    code = models.CharField(max_length=40, blank=True)
    status = models.CharField(max_length=24, default="collection")
    revision = models.PositiveIntegerField(default=1)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    kind = models.CharField(max_length=20, default="application")


class CaseGrant(models.Model):
    ROLES = [
        ("coordinator", "Координатор"),
        ("contributor", "Исполнитель"),
        ("viewer", "Наблюдатель"),
    ]
    case = models.ForeignKey(Case, on_delete=models.CASCADE, related_name="grants")
    user = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE)
    role = models.CharField(max_length=20, choices=ROLES)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["case", "user"], name="unique_case_grant")]


class Document(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    case = models.ForeignKey(Case, on_delete=models.PROTECT, related_name="logical_documents")
    current_version = models.ForeignKey(
        "DocumentVersion", null=True, on_delete=models.PROTECT, related_name="+"
    )


class DocumentVersion(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    case = models.ForeignKey(Case, on_delete=models.PROTECT, related_name="documents")
    document = models.ForeignKey(Document, on_delete=models.PROTECT, related_name="versions")
    number = models.PositiveIntegerField(default=1)
    original_name = models.CharField(max_length=240)
    storage_key = models.CharField(max_length=100, unique=True)
    sha256 = models.CharField(max_length=64)
    size = models.PositiveIntegerField()
    state = models.CharField(max_length=24, default="quarantine")
    uploaded_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["document", "number"], name="unique_document_version")
        ]


class AuditEvent(models.Model):
    case = models.ForeignKey(Case, on_delete=models.PROTECT, related_name="events")
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    action = models.CharField(max_length=80)
    details = models.JSONField(default=dict)
    created_at = models.DateTimeField(auto_now_add=True)


class LoginAttempt(models.Model):
    key = models.CharField(max_length=64, unique=True)
    count = models.PositiveIntegerField(default=0)
    window_start = models.DateTimeField()


class WorkItem(models.Model):
    case = models.ForeignKey(Case, on_delete=models.PROTECT)
    kind = models.CharField(max_length=20)
    payload = models.JSONField(default=dict)
    state = models.CharField(max_length=20, default="pending")
    attempts = models.PositiveIntegerField(default=0)
    available_at = models.DateTimeField(default=timezone.now)
    lease_token = models.UUIDField(null=True)
    lease_until = models.DateTimeField(null=True)
    last_error = models.CharField(max_length=120, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [models.Index(fields=["state", "available_at"])]


class GraphPublication(models.Model):
    case = models.OneToOneField(Case, on_delete=models.PROTECT)
    graph_id = models.CharField(max_length=200)
    work_id = models.PositiveBigIntegerField()
    published_at = models.DateTimeField(auto_now=True)


class Invitation(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    organization = models.ForeignKey(Organization, on_delete=models.CASCADE)
    token_hash = models.CharField(max_length=64, unique=True)
    expires_at = models.DateTimeField()
    used_at = models.DateTimeField(null=True)


class OrganizationEvent(models.Model):
    organization = models.ForeignKey(Organization, on_delete=models.PROTECT)
    actor = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    action = models.CharField(max_length=80)
    details = models.JSONField(default=dict)
    created_at = models.DateTimeField(auto_now_add=True)


class ProcessPlan(models.Model):
    case = models.OneToOneField(Case, on_delete=models.PROTECT, related_name="process_plan")
    revision = models.PositiveIntegerField(default=1)
    route = models.CharField(max_length=40, default="custom")
    basis = models.TextField(blank=True)
    target_date = models.DateField(null=True)
    confirmed_at = models.DateTimeField(null=True)
    confirmed_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT)
    created_at = models.DateTimeField(auto_now_add=True)


class ProcessNode(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    case = models.ForeignKey(Case, on_delete=models.PROTECT, related_name="process_nodes")
    parent = models.ForeignKey("self", null=True, on_delete=models.PROTECT, related_name="children")
    kind = models.CharField(max_length=24, default="task")
    title = models.CharField(max_length=240)
    description = models.TextField(blank=True)
    completion = models.TextField(blank=True)
    basis = models.TextField(blank=True)
    phase = models.CharField(max_length=20, default="prepare")
    required = models.BooleanField(default=True)
    dependency_mode = models.CharField(max_length=4, default="all")
    state = models.CharField(max_length=20, default="todo")
    stale = models.BooleanField(default=False)
    result = models.TextField(blank=True)
    external_reference = models.TextField(blank=True)
    assignee = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT, related_name="+"
    )
    due_date = models.DateField(null=True)
    reviewed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT, related_name="+"
    )
    reviewed_at = models.DateTimeField(null=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)
    items = models.ManyToManyField("CaseItem", blank=True, related_name="process_nodes")

    class Meta:
        ordering = ["created_at", "id"]


class ProcessDependency(models.Model):
    node = models.ForeignKey(ProcessNode, on_delete=models.CASCADE, related_name="prerequisites")
    prerequisite = models.ForeignKey(
        ProcessNode, on_delete=models.PROTECT, related_name="dependents"
    )

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["node", "prerequisite"], name="unique_process_dependency"
            )
        ]


class ProcessEvidence(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    node = models.ForeignKey(ProcessNode, on_delete=models.PROTECT, related_name="evidence")
    version = models.ForeignKey(DocumentVersion, on_delete=models.PROTECT)
    locator = models.CharField(max_length=240)
    claim = models.TextField()
    accepted_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT)
    accepted_at = models.DateTimeField(null=True)
    created_at = models.DateTimeField(auto_now_add=True)


class ProcessPackage(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    case = models.ForeignKey(Case, on_delete=models.PROTECT, related_name="process_packages")
    snapshot = models.JSONField()
    sha256 = models.CharField(max_length=64)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    created_at = models.DateTimeField(auto_now_add=True)


class ProcessExternalEvent(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    case = models.ForeignKey(Case, on_delete=models.PROTECT, related_name="process_events")
    node = models.ForeignKey(ProcessNode, null=True, on_delete=models.PROTECT)
    package = models.ForeignKey(ProcessPackage, null=True, on_delete=models.PROTECT)
    kind = models.CharField(max_length=24)
    reference = models.CharField(max_length=240)
    details = models.TextField()
    occurred_at = models.DateTimeField()
    recorded_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    created_at = models.DateTimeField(auto_now_add=True)


class ProcessTemplate(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    organization = models.ForeignKey(Organization, on_delete=models.PROTECT)
    title = models.CharField(max_length=240)
    definition = models.JSONField()
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    created_at = models.DateTimeField(auto_now_add=True)


class ProcessFormTemplate(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    case = models.ForeignKey(Case, on_delete=models.PROTECT, related_name="form_templates")
    title = models.CharField(max_length=240)
    version = models.ForeignKey(DocumentVersion, on_delete=models.PROTECT)
    placeholders = models.JSONField()
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    created_at = models.DateTimeField(auto_now_add=True)
    builtin_key = models.CharField(max_length=80, null=True, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["case", "builtin_key"], name="unique_case_builtin_form")
        ]


class GeneratedForm(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    case = models.ForeignKey(Case, on_delete=models.PROTECT, related_name="generated_forms")
    template = models.ForeignKey(ProcessFormTemplate, on_delete=models.PROTECT)
    version = models.OneToOneField(DocumentVersion, on_delete=models.PROTECT)
    request_id = models.UUIDField()
    values = models.JSONField()
    source_snapshot = models.JSONField()
    source_revision = models.PositiveIntegerField()
    template_sha256 = models.CharField(max_length=64)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["case", "request_id"], name="unique_case_form_request")
        ]


class FormEdit(models.Model):
    """Append-only saved field revisions, including incomplete work in progress."""

    template = models.ForeignKey(ProcessFormTemplate, on_delete=models.PROTECT)
    number = models.PositiveIntegerField()
    values = models.JSONField()
    template_sha256 = models.CharField(max_length=64)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["template", "number"], name="unique_form_edit_number")
        ]


class Product(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    organization = models.ForeignKey(Organization, on_delete=models.PROTECT)
    name = models.CharField(max_length=240)
    purpose = models.TextField(blank=True)
    created_at = models.DateTimeField(auto_now_add=True)


class ProductModel(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    product = models.ForeignKey(Product, on_delete=models.PROTECT, related_name="models")
    designation = models.CharField(max_length=240, blank=True)


class ProductionSite(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    organization = models.ForeignKey(Organization, on_delete=models.PROTECT)
    name = models.CharField(max_length=240)
    address = models.TextField(blank=True)


class CaseItem(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    case = models.ForeignKey(Case, on_delete=models.PROTECT, related_name="items")
    model = models.ForeignKey(ProductModel, on_delete=models.PROTECT)
    code = models.CharField(max_length=40, blank=True)
    classification_basis = models.TextField(blank=True)
    classification_confirmed_at = models.DateTimeField(null=True)
    classification_confirmed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT, related_name="+"
    )
    catalog_reference = models.CharField(max_length=240, blank=True)
    sites = models.ManyToManyField(ProductionSite, blank=True, related_name="case_items")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["created_at", "id"]


class CompanyProfile(models.Model):
    organization = models.OneToOneField(Organization, on_delete=models.PROTECT)
    inn = models.CharField(max_length=12, blank=True)
    ogrn = models.CharField(max_length=15, blank=True)
    address = models.TextField(blank=True)
    contact = models.CharField(max_length=240, blank=True)
    revision = models.PositiveIntegerField(default=1)
    library_case = models.OneToOneField(Case, null=True, on_delete=models.PROTECT)


class RouteProposal(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    case = models.ForeignKey(Case, on_delete=models.PROTECT, related_name="route_proposals")
    answers = models.JSONField()
    definition = models.JSONField()
    catalog_version = models.CharField(max_length=80)
    revision = models.PositiveIntegerField(default=1)
    source_revision = models.PositiveIntegerField()
    state = models.CharField(max_length=20, default="draft")
    review_note = models.TextField(blank=True)
    created_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    confirmed_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT, related_name="+"
    )
    confirmed_at = models.DateTimeField(null=True)
    created_at = models.DateTimeField(auto_now_add=True)


class CompanyDocument(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    organization = models.ForeignKey(Organization, on_delete=models.PROTECT)
    version = models.OneToOneField(DocumentVersion, on_delete=models.PROTECT)
    product = models.ForeignKey(Product, null=True, on_delete=models.PROTECT)
    extraction_state = models.CharField(max_length=20, default="pending")
    extracted_text = models.TextField(blank=True)
    extraction_note = models.CharField(max_length=300, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)


class CompanyFact(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    document = models.ForeignKey(CompanyDocument, on_delete=models.PROTECT, related_name="facts")
    key = models.CharField(max_length=80)
    value = models.TextField()
    locator = models.CharField(max_length=240)
    state = models.CharField(max_length=20, default="proposed")
    reviewed_by = models.ForeignKey(settings.AUTH_USER_MODEL, null=True, on_delete=models.PROTECT)
    reviewed_at = models.DateTimeField(null=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["document", "key", "locator"], name="unique_fact_source"
            )
        ]


class DocumentApproval(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    version = models.ForeignKey(DocumentVersion, on_delete=models.PROTECT, related_name="approvals")
    reviewer = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    requested_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+"
    )
    state = models.CharField(max_length=20, default="pending")
    comment = models.TextField(blank=True)
    decided_at = models.DateTimeField(null=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["version", "reviewer"], name="unique_version_reviewer")
        ]


class SigningHandoff(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    package = models.ForeignKey(ProcessPackage, on_delete=models.PROTECT)
    signer = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    requested_by = models.ForeignKey(
        settings.AUTH_USER_MODEL, on_delete=models.PROTECT, related_name="+"
    )
    state = models.CharField(max_length=24, default="queued")
    reference = models.CharField(max_length=240, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    recorded_at = models.DateTimeField(null=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["package", "signer"], name="unique_package_signer")
        ]


class RequirementPack(models.Model):
    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    title = models.CharField(max_length=240)
    version = models.CharField(max_length=80)
    code_prefix = models.CharField(max_length=40)
    source_url = models.URLField(max_length=500)
    source_revision = models.CharField(max_length=240)
    effective_from = models.DateField()
    effective_to = models.DateField(null=True)
    requirements = models.JSONField()
    reviewed_by = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    reviewed_at = models.DateTimeField(default=timezone.now)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["code_prefix", "version"], name="unique_requirement_pack_version"
            )
        ]
