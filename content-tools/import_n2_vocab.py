"""Import vocabulary grid data from D:\\N2\\Tu vung N2\\data\\tuvung.js into packs/ja/content.sqlite."""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path

from pack_builder import extract_assigned_json, open_content_db


def import_n2_vocab(tuvung_js: Path, conn: sqlite3.Connection) -> int:
    data = extract_assigned_json(tuvung_js.read_text(encoding="utf-8"))
    for idx, book in enumerate(data.get("books", [])):
        conn.execute(
            "INSERT OR REPLACE INTO vocab_books(id, name, level, sort_order) VALUES (?,?,?,?)",
            (book["key"], book["name"], book.get("lv", "N2"), idx + 1),
        )

    count = 0
    for idx, row in enumerate(data.get("words", [])):
        # cols: ["w","r","hv","m","syn","ant","rel","use","mx","src","de"]
        w, r, hv, m, syn, ant, rel, use, mx, src, de = (list(row) + [""] * 11)[:11]
        vid = f"ja-tv-{idx + 1:05d}"
        conn.execute(
            """INSERT OR REPLACE INTO vocab_items
            (id, word, reading, etymology, meaning, synonyms, antonyms, related, usage_note, extra_json, sources_json, exam_refs_json)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                vid,
                str(w),
                str(r),
                str(hv),
                str(m),
                str(syn),
                str(ant),
                str(rel),
                str(use),
                json.dumps(mx if isinstance(mx, list) else [], ensure_ascii=False),
                json.dumps(src if isinstance(src, list) else [], ensure_ascii=False),
                json.dumps(de if isinstance(de, list) else [], ensure_ascii=False),
            ),
        )
        count += 1

    conn.commit()
    return count


if __name__ == "__main__":
    src = Path(r"D:\N2\Tu vung N2\data\tuvung.js")
    if not src.exists():
        raise SystemExit(f"Not found: {src}")
    db = open_content_db("ja")
    n = import_n2_vocab(src, db)
    print(f"Imported {n} vocab items into packs/ja/content.sqlite")
