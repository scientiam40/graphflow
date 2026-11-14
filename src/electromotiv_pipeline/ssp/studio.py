"""Validation of persisted modeling diagrams and strategic analysis factors."""

from __future__ import annotations

import json
import math
import xml.etree.ElementTree as ET

NOTATIONS = ("bpmn", "idef0", "flowchart", "crossfunctional", "epc")
CATEGORIES = {
    "swot": ("strengths", "weaknesses", "opportunities", "threats"),
    "pest": ("political", "economic", "social", "technological"),
}
NODE_KINDS = {
    "idef0": ("function", "interface"),
    "flowchart": ("start", "activity", "decision", "end", "document"),
    "crossfunctional": ("start", "activity", "decision", "end", "document"),
    "epc": ("event", "function", "and", "or", "xor"),
}


def validate_studio(state, error):
    validate_ksu(state["ksu_processes"], error)
    for row in state["analysis_factors"]:
        if row.get("analysis") not in CATEGORIES:
            raise error("Выберите SWOT или PEST")
        if row.get("category") not in CATEGORIES[row["analysis"]]:
            raise error("Категория не относится к выбранному анализу")
        for field in ("impact", "likelihood"):
            value = row.get(field, 3)
            if isinstance(value, bool) or not isinstance(value, int) or not 1 <= value <= 5:
                raise error("Оценка фактора должна быть целым числом от 1 до 5")
    for row in state["process_diagrams"]:
        if not row.get("process_id") or row.get("notation") not in NOTATIONS:
            raise error("Укажите процесс и нотацию схемы")
        content = row.get("content")
        if not isinstance(content, str) or len(content.encode()) > 2_000_000:
            raise error("Содержимое схемы отсутствует или превышает 2 МБ")
        if row["notation"] == "bpmn":
            validate_bpmn(content, error)
        else:
            validate_graph(content, row["notation"], error)


def validate_bpmn(content, error):
    if "<!DOCTYPE" in content.upper() or "<!ENTITY" in content.upper():
        raise error("DTD и XML сущности не разрешены")
    try:
        root = ET.fromstring(content)
    except ET.ParseError as exc:
        raise error("Не удалось прочитать BPMN XML") from exc
    ns = "{http://www.omg.org/spec/BPMN/20100524/MODEL}"
    if root.tag != ns + "definitions" or not (
        root.findall(ns + "process") or root.findall(ns + "collaboration")
    ):
        raise error("Нужен документ BPMN 2.0 с процессом или взаимодействием участников")
    ids = [el.attrib["id"] for el in root.iter() if "id" in el.attrib]
    if len(ids) != len(set(ids)):
        raise error("В BPMN повторяются идентификаторы элементов")
    id_set = set(ids)
    for el in root.iter(ns + "sequenceFlow"):
        if el.get("sourceRef") not in id_set or el.get("targetRef") not in id_set:
            raise error("Переход BPMN ссылается на отсутствующий элемент")


def validate_graph(content, notation, error):
    try:
        graph = json.loads(content)
    except (ValueError, TypeError) as exc:
        raise error("Не удалось прочитать схему") from exc
    if not isinstance(graph, dict):
        raise error("Некорректная схема")
    nodes, edges = graph.get("nodes"), graph.get("edges")
    if not isinstance(nodes, list) or not isinstance(edges, list):
        raise error("Нужны элементы и связи схемы")
    if len(nodes) > 300 or len(edges) > 800:
        raise error("Превышен размер схемы: 300 элементов или 800 связей")
    lanes = graph.get("lanes", [])
    if (
        not isinstance(lanes, list)
        or len(lanes) > 30
        or any(not isinstance(lane, str) for lane in lanes)
    ):
        raise error("Укажите до 30 дорожек с текстовыми названиями")
    ids = _graph_nodes(nodes, notation, error)
    edge_ids = set()
    for edge in edges:
        if not isinstance(edge, dict) or not isinstance(edge.get("id"), str):
            raise error("Некорректная связь схемы")
        if not edge["id"] or edge["id"] in edge_ids:
            raise error("Повтор идентификатора связи")
        edge_ids.add(edge["id"])
        if edge.get("source") not in ids or edge.get("target") not in ids:
            raise error("Связь ссылается на отсутствующий элемент схемы")
        if not isinstance(edge.get("data", {}), dict):
            raise error("Некорректные свойства связи")
        if notation == "idef0" and edge.get("data", {}).get("relation") not in (
            "input",
            "output",
            "control",
            "mechanism",
        ):
            raise error("Укажите тип связи IDEF0: вход, выход, управление или механизм")


def _graph_nodes(nodes, notation, error):
    ids = set()
    for node in nodes:
        if not isinstance(node, dict) or not isinstance(node.get("id"), str):
            raise error("Некорректный элемент схемы")
        if node["id"] in ids or not node["id"]:
            raise error("Повтор идентификатора элемента схемы")
        ids.add(node["id"])
        if not isinstance(node.get("data"), dict):
            raise error("Нет свойств элемента схемы")
        if node["data"].get("kind") not in NODE_KINDS[notation]:
            raise error("Элемент не относится к выбранной нотации")
        position = node.get("position", {})
        if not isinstance(position, dict):
            raise error("Некорректное положение элемента")
        for axis in ("x", "y"):
            value = position.get(axis)
            if (
                isinstance(value, bool)
                or not isinstance(value, (int, float))
                or not math.isfinite(value)
            ):
                raise error("Координаты элемента должны быть конечными числами")
    return ids


def validate_ksu(rows, error):
    for row in rows:
        try:
            if not isinstance(row.get("content"), str) or len(row["content"].encode()) > 2_000_000:
                raise ValueError()
            value = json.loads(row["content"])
            model = value["model"]
            if (
                not isinstance(model, dict)
                or not isinstance(model.get("els"), list)
                or not isinstance(model.get("flows"), list)
            ):
                raise ValueError()
            if len(model["els"]) > 1000 or len(model["flows"]) > 3000:
                raise ValueError()
            ids = set()
            for element in model["els"]:
                if (
                    not isinstance(element.get("id"), str)
                    or not element["id"]
                    or element["id"] in ids
                ):
                    raise ValueError()
                ids.add(element["id"])
                for axis in ("x", "y", "w", "h"):
                    if not isinstance(element.get(axis), (int, float)) or not math.isfinite(
                        element[axis]
                    ):
                        raise ValueError()
            for flow in model["flows"]:
                if flow.get("from") not in ids or flow.get("to") not in ids:
                    raise ValueError()
        except (ValueError, TypeError, KeyError, AttributeError) as exc:
            raise error("Некорректная модель процесса 1С-КСУ") from exc
