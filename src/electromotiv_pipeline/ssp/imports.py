"""Tabular imports: explicit interchange schema, never arbitrary executable XML packages."""

from __future__ import annotations

import csv
import io
import posixpath
import re
import xml.etree.ElementTree as ET
from pathlib import Path
from zipfile import BadZipFile, ZipFile

from .domain import ValidationError, uid

NS = {"s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}


def as_csv(rows):
    if not rows or len(rows) > 1001:
        raise ValidationError("Таблица пуста или содержит более 1000 строк")
    output = io.StringIO()
    csv.writer(output, delimiter=";").writerows(rows)
    return output.getvalue()


def read_member(archive, name):
    info = archive.getinfo(name)
    if info.file_size > 12 * 1024 * 1024:
        raise ValidationError("Распакованная таблица слишком большая")
    return ET.fromstring(archive.read(info))


def xlsx_rows(content):
    try:
        with ZipFile(io.BytesIO(content)) as archive:
            strings = []
            if "xl/sharedStrings.xml" in archive.namelist():
                shared = read_member(archive, "xl/sharedStrings.xml")
                strings = ["".join(n.itertext()) for n in shared.findall("s:si", NS)]
            book = read_member(archive, "xl/workbook.xml")
            first = book.find("s:sheets/s:sheet", NS)
            if first is None:
                raise ValidationError("В книге нет листов")
            relation = first.get(
                "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"
            )
            rels = read_member(archive, "xl/_rels/workbook.xml.rels")
            target = next((r.get("Target") for r in rels if r.get("Id") == relation), None)
            if not target:
                raise ValidationError("Не найден первый лист")
            name = (
                target.lstrip("/") if target.startswith("/") else posixpath.normpath("xl/" + target)
            )
            sheet = read_member(archive, name)
            return [xlsx_row(row, strings) for row in sheet.findall("s:sheetData/s:row", NS)]
    except (BadZipFile, ET.ParseError, KeyError, IndexError) as exc:
        raise ValidationError("Не удалось прочитать XLSX. Проверьте формат файла.") from exc


def xlsx_row(row, strings):
    values = []
    for cell in row.findall("s:c", NS):
        letters = re.match(r"[A-Z]+", cell.get("r", "A"))[0]
        column = 0
        for letter in letters:
            column = column * 26 + ord(letter) - 64
        if column > 100:
            raise ValidationError("В таблице слишком много колонок (максимум 100)")
        while len(values) < column:
            values.append("")
        value = cell.findtext("s:v", "", NS)
        if cell.get("t") == "s":
            value = strings[int(value)]
        elif cell.get("t") == "inlineStr":
            inline = cell.find("s:is", NS)
            value = "".join(inline.itertext()) if inline is not None else ""
        values[column - 1] = value
    return values


def table_file(name, content):
    suffix = Path(name).suffix.lower()
    if suffix == ".xlsx":
        return as_csv(xlsx_rows(content))
    if suffix == ".xml":
        try:
            root = ET.fromstring(content)
        except ET.ParseError as exc:
            raise ValidationError("Некорректный XML") from exc
        rows = []
        for row in root.findall("./row"):
            values = dict(row.attrib)
            values.update({child.tag: child.text or "" for child in row})
            rows.append(values)
        if not rows:
            raise ValidationError(
                'Ожидается обменный XML: <rows><row name="…" external_id="…"/></rows>'
            )
        headers = list(dict.fromkeys(key for row in rows for key in row))
        return as_csv([headers, *[[row.get(k, "") for k in headers] for row in rows]])
    if suffix in (".csv", ".txt"):
        try:
            return content.decode("utf-8-sig")
        except UnicodeDecodeError:
            return content.decode("cp1251")
    raise ValidationError("Для импорта выберите CSV, XLSX или обменный XML")


def repository_profile(state, rows, document_id):
    products = [r for r in rows[2:] if len(r) > 4 and r[2] == "product"]
    if not products:
        raise ValidationError("В рабочей таблице не найден продукт")
    product_row = products[0]
    product = next((p for p in state["products"] if p.get("external_id") == product_row[0]), None)
    if not product:
        product = dict(
            id=uid(),
            name=product_row[3],
            code="",
            external_id=product_row[0],
            description=product_row[4] + ". Классификация требует проверки.",
        )
        state["products"].append(product)
    for row in rows[2:]:
        if len(row) < 8 or row[2] != "requirement":
            continue
        if any(r.get("external_id") == row[0] for r in state["requirements"]):
            continue
        state["requirements"].append(
            dict(
                id=uid(),
                name=row[3],
                external_id=row[0],
                product_id=product["id"],
                source_document_id=document_id,
                source=row[7],
                clause="",
                edition="",
                verified=False,
                status="unknown",
                evidence_ids=[],
                rationale="",
                applicability=row[4]
                + ". Черновик из рабочей таблицы, требуется проверка эксперта.",
            )
        )
    return state
