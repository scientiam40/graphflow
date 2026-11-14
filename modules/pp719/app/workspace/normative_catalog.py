"""Select a dated, human-reviewed pack; unknown/ambiguous codes never match by name."""

import re
from datetime import date
from urllib.parse import urlsplit

from django.db.models import Q
from django.utils import timezone

from .models import RequirementPack


def validate_pack(data):
    if not isinstance(data, dict):
        raise ValueError("Нужен JSON-объект.")
    limits = {
        "title": 240,
        "version": 80,
        "code_prefix": 40,
        "source_url": 500,
        "source_revision": 240,
    }
    result = {}
    for key, limit in limits.items():
        value = data.get(key)
        if not isinstance(value, str) or not value.strip() or len(value) > limit:
            raise ValueError("Проверьте поле: " + key)
        result[key] = value.strip()
    if not re.fullmatch(r"[0-9]{2}(?:\.[0-9]{1,3}){0,4}", result["code_prefix"]):
        raise ValueError("Проверьте префикс ОКПД2.")
    if urlsplit(result["source_url"]).scheme != "https":
        raise ValueError("Укажите HTTPS-ссылку на нормативный источник.")
    result["effective_from"] = date.fromisoformat(data.get("effective_from", ""))
    result["effective_to"] = (
        date.fromisoformat(data["effective_to"]) if data.get("effective_to") else None
    )
    if result["effective_to"] and result["effective_to"] < result["effective_from"]:
        raise ValueError("Проверьте период действия.")
    rules = data.get("requirements")
    if not isinstance(rules, list) or not 1 <= len(rules) <= 100:
        raise ValueError("Укажите от 1 до 100 требований.")
    seen = set()
    for rule in rules:
        if not isinstance(rule, dict):
            raise ValueError("Требование должно быть объектом.")
        for key, limit in [("id", 80), ("title", 240), ("basis", 3000), ("completion", 3000)]:
            if (
                not isinstance(rule.get(key), str)
                or not rule[key].strip()
                or len(rule[key]) > limit
            ):
                raise ValueError("Проверьте поле требования: " + key)
        if rule["id"] in seen:
            raise ValueError("Идентификаторы требований должны различаться.")
        seen.add(rule["id"])
        documents = rule.get("documents")
        if (
            not isinstance(documents, list)
            or len(documents) > 30
            or any(not isinstance(d, str) or not d.strip() or len(d) > 240 for d in documents)
        ):
            raise ValueError("Проверьте подтверждающие документы.")
    result["requirements"] = rules
    return result


def select_pack(code, on_date=None):
    if not code:
        return None
    on_date = on_date or timezone.localdate()
    candidates = [
        p
        for p in RequirementPack.objects.filter(effective_from__lte=on_date).filter(
            Q(effective_to__isnull=True) | Q(effective_to__gte=on_date)
        )
        if code == p.code_prefix or code.startswith(p.code_prefix + ".")
    ]
    if not candidates:
        return None
    best = max(len(p.code_prefix) for p in candidates)
    candidates = [p for p in candidates if len(p.code_prefix) == best]
    if len(candidates) != 1:
        return None
    pack = candidates[0]
    return {
        "id": str(pack.id),
        "title": pack.title,
        "version": pack.version,
        "source_url": pack.source_url,
        "source_revision": pack.source_revision,
        "effective_from": pack.effective_from.isoformat(),
        "effective_to": pack.effective_to.isoformat() if pack.effective_to else None,
        "reviewed_at": pack.reviewed_at.isoformat(),
        "requirements": pack.requirements,
    }
