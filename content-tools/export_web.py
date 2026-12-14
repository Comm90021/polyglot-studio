"""Generate a small catalog and lazy-loaded web resources from the native pack."""
from __future__ import annotations

import hashlib
import json
import shutil
import sqlite3
from collections import defaultdict
from pathlib import Path

from pack_builder import ROOT_DIR


def write_json(path: Path, value: object) -> None:
    path.write_text(json.dumps(value, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


def unpack(row: sqlite3.Row) -> dict:
    return {k.removesuffix("_json"): json.loads(row[k]) if k.endswith("_json") else row[k]
            for k in row.keys()}


def export_web(db: sqlite3.Connection, dest: Path, scripts: Path | None = None) -> None:
    dest.mkdir(parents=True, exist_ok=True)
    db.row_factory = sqlite3.Row
    catalog = dict(vocab_books=[dict(b) for b in db.execute("SELECT * FROM vocab_books ORDER BY sort_order")],
                   papers=[], counts={})
    for table in ("articles", "vocab_items", "vocab_quizzes", "media_items", "dict_entries"):
        rows = [unpack(r) for r in db.execute(f"SELECT * FROM {table} ORDER BY rowid")]
        catalog["counts"][table] = len(rows)
        if rows:
            write_json(dest / f"{table}.json", rows)

    levels = defaultdict(list)
    for exam in db.execute("SELECT * FROM exams ORDER BY year DESC, month DESC, id"):
        paper = dict(exam, sections=[])
        count = 0
        for sec in db.execute("SELECT * FROM exam_sections WHERE exam_id=? ORDER BY sort_order", (exam["id"],)):
            section = dict(sec, groups=[])
            paper["sections"].append(section)
            for grp in db.execute("SELECT * FROM exam_groups WHERE section_id=? ORDER BY sort_order", (sec["id"],)):
                group = dict(grp, questions=[])
                section["groups"].append(group)
                for row in db.execute("SELECT * FROM exam_questions WHERE group_id=? ORDER BY rowid", (grp["id"],)):
                    q = unpack(row)
                    for key in ("group_id", "exam_id", "vocab"):
                        q.pop(key)
                    group["questions"].append(q)
                    count += 1
        levels[exam["level"]].append(paper)
        catalog["papers"].append(dict(exam, question_count=count))
    for level, papers in levels.items():
        if not level.isalnum():
            raise ValueError(f"Invalid level {level}")
        write_json(dest / f"exams-{level}.json", papers)

    # These start pages were verified against this exact 127-page compilation.
    if scripts and hashlib.sha256(scripts.read_bytes()).hexdigest() == (
        "3fc6bbc47d770923ec2f805d022b59920e1677256fa83c24e9080092380ce57b"
    ):
        shutil.copy2(scripts, dest / "scripts-n1.pdf")
        catalog["scripts"] = {
            f"n1-{2010 + i // 2}-{'07' if i % 2 == 0 else '12'}-listen": page
            for i, page in enumerate([1, 7, 14, 21, 29, 35, 43, 50, 57, 64, 72, 82, 93, 105, 118])
        }
    write_json(dest / "catalog.json", catalog)
