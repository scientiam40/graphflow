"""Check maintained entry points and archive notices without rewriting historical links."""

import re
from pathlib import Path
from urllib.parse import unquote

ROOT = Path(__file__).resolve().parents[1]
PAGES = [
    "README.md", "CONTRIBUTING.md", "docs/README.md", "docs/INTEGRATION.md",
    "docs/STATUS.md", "docs/SYSTEM_OVERVIEW.md", "docs/REPOSITORY_MAINTENANCE.md",
    "docs/processes/README.md", "docs/archive/README.md",
]


def anchors(path):
    seen = {}
    result = set()
    content = re.sub(r"```.*?```", "", path.read_text(encoding="utf-8"), flags=re.S)
    for heading in re.findall(r"^#{1,6}\s+(.+)$", content, re.M):
        slug = re.sub(r"[^\w\- ]", "", heading.lower()).replace(" ", "-")
        count = seen.get(slug, 0)
        result.add(slug + (f"-{count}" if count else ""))
        seen[slug] = count + 1
    return result


def main():
    errors = []
    count = 0
    for page in ROOT.glob("docs/**/*.md"):
        content = page.read_text(encoding="utf-8")
        if content.startswith("> **Исторический материал"):
            # Only the current notice is maintained; the original body is evidence.
            sections = [(page, content.split("\n\n", 1)[0])]
        else:
            sections = []
        if page.relative_to(ROOT).as_posix() in PAGES:
            sections = [(page, content)]
        for path, text in sections:
            count = check_links(path, text, errors, count)
    for page in ["README.md", "CONTRIBUTING.md"]:
        path = ROOT / page
        count = check_links(path, path.read_text(encoding="utf-8"), errors, count)
    if errors:
        raise SystemExit("\n".join(errors))
    print(f"Documentation: {count} local links and anchors OK")


def check_links(path, text, errors, count):
    text = re.sub(r"```.*?```", "", text, flags=re.S)
    for href in re.findall(r"!?\[[^\]]*\]\(([^)]+)\)", text):
        if "://" in href or href.startswith(("mailto:", "/")):
            continue
        file, _, fragment = unquote(href).partition("#")
        target = (path.parent / file).resolve() if file else path
        count += 1
        if not target.exists():
            errors.append(f"{path.relative_to(ROOT)}: missing {href}")
        elif fragment and target.suffix == ".md" and fragment not in anchors(target):
            errors.append(f"{path.relative_to(ROOT)}: missing anchor {href}")
    return count


if __name__ == "__main__":
    main()
