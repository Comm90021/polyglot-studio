"""Convert a local JLPT grammar Markdown deck to a private, offline library."""
import argparse
from collections import Counter
import json
from pathlib import Path
import re

BASE = Path(__file__).resolve().parents[1]
OUTPUT = BASE / "packs/ja/web/grammar.json"
FORMAT = "polyglot-grammar-v1"
LABEL = re.compile(r"^\*\*(Công thức|Cách dùng/Ý nghĩa|Cách dùng|Ý nghĩa|Chú ý|Ví dụ|Ngữ pháp tương tự|So sánh):\*\*", re.M | re.I)


def split_title(title, level):
    title = re.sub(r"^\s*[A-Za-z0-9]+\.\s*", "", title)
    title = re.sub(r"(?<=[ぁ-ヿ一-龠])\n(?=[ぁ-ヿ一-龠])", "", title)
    title = re.sub(r"\s+", " ", title.strip())
    if level in ("N1", "N2"):
        pair = re.split(r"[:：]\s*", title, maxsplit=1)
    elif level == "N3":
        pair = title.split(" - ", 1)
    elif level == "N5":
        pair = re.split(r"(?<=\))\s+", title, maxsplit=1)
    else:
        pair = re.split(r"\s+(?=[A-ZÀ-ỸĐÀ-Ý\[\.\u2026])", title, maxsplit=1)
    if len(pair) != 2 or not all(pair):
        raise ValueError(f"Check heading {level}: {title}")
    return [part.strip() for part in pair]


def parse(text):
    entries = []
    parts = re.split(r"^## (N[1-5])[ \t]*$", text.replace("\r", ""), flags=re.M)
    for level, block in zip(parts[1::2], parts[2::2]):
        intro, *items = re.split(r"^###[ \t]+", block, flags=re.M)
        count = re.search(r"Số mục:\s*(\d+)", intro)
        if count and len(items) != int(count[1]):
            raise ValueError(f"Check entry count {level}")
        for idx, item in enumerate(items, 1):
            # Positions are stable even when source numbers repeat or contain OCR errors.
            key = f"{level}-{idx:03d}"
            heading, *fields = LABEL.split(re.sub(r"\n---\s*$", "", item))
            pattern, meaning = split_title(heading, level)
            sections = [[label[:1].upper()+label[1:], body.strip()]
                        for label, body in zip(fields[::2], fields[1::2]) if body.strip()]
            if not sections or sections[0][0] != "Công thức" or len(sections) < 2:
                raise ValueError(f"Check fields {key}")
            entries.append(dict(id=key, pattern=pattern, meaning=meaning, sections=sections))
    if not entries or len({e["id"] for e in entries}) != len(entries):
        raise ValueError("Missing entries or duplicate identifiers")
    return {"format": FORMAT, "entries": entries}


def main():
    cli = argparse.ArgumentParser()
    cli.add_argument("input", type=Path)
    cli.add_argument("--output", type=Path, default=OUTPUT)
    args = cli.parse_args()
    data = parse(args.input.read_text(encoding="utf-8-sig"))
    args.output.parent.mkdir(exist_ok=True, parents=True)
    tmp = args.output.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    tmp.replace(args.output)
    print(len(data["entries"]), dict(Counter(e["id"][:2] for e in data["entries"])))


if __name__ == "__main__":
    main()
