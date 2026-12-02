"""Import 340 graded reading passages & dictionary from D:\\JLPT n2 ôn thi into packs/ja/content.sqlite."""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path

from pack_builder import clean_studio_markers, extract_assigned_json, open_content_db


def import_studio_articles(data_js: Path, conn: sqlite3.Connection) -> int:
    items = extract_assigned_json(data_js.read_text(encoding="utf-8"))
    count = 0
    for a in items:
        conn.execute(
            """INSERT OR REPLACE INTO articles
            (id, source_pack, level, title, meta, body_text, translation, notes_json, questions_json, audio_ref, marked_body)
            VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
            (
                a["id"],
                a.get("pack", "studio"),
                a.get("level", "N2"),
                a.get("title", ""),
                a.get("meta", ""),
                clean_studio_markers(a.get("jp", "")),
                a.get("vi", ""),
                json.dumps(a.get("notes", []), ensure_ascii=False),
                json.dumps(a.get("questions", []), ensure_ascii=False),
                "",
                a.get("jp", ""),
            ),
        )
        count += 1
    conn.commit()
    return count


def import_studio_dict(app_db: Path, conn: sqlite3.Connection) -> int:
    if not app_db.exists():
        return 0
    src = sqlite3.connect(app_db)
    tables = {r[0] for r in src.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    if "dict_entries" not in tables:
        src.close()
        return 0
    cols = set(r[1] for r in src.execute("PRAGMA table_info(dict_entries)"))
    count = 0
    if {"kanji", "kana", "pos", "gloss"}.issubset(cols):
        rows = src.execute(
            "SELECT COALESCE(NULLIF(kanji,''), kana), COALESCE(kana,''), COALESCE(pos,''), COALESCE(hanviet,''), COALESCE(gloss,''), COALESCE(common,0) FROM dict_entries"
        ).fetchall()
        batch = []
        for headword, reading, pos, hanviet, gloss, common in rows:
            if not headword:
                continue
            gloss_list = [g.strip() for g in str(gloss).split(";") if g.strip()]
            if hanviet:
                gloss_list.insert(0, f"[{hanviet}]")
            freq_rank = 1000 if common else 50000
            batch.append((headword, reading, pos, json.dumps(gloss_list, ensure_ascii=False), freq_rank))
        conn.executemany(
            "INSERT INTO dict_entries(headword, reading, pos, glosses_json, freq_rank) VALUES (?,?,?,?,?)",
            batch,
        )
        count = len(batch)
        conn.commit()
    elif {"headword", "reading", "pos", "glosses_json"}.issubset(cols):
        rows = src.execute("SELECT headword, reading, pos, glosses_json FROM dict_entries").fetchall()
        conn.executemany(
            "INSERT INTO dict_entries(headword, reading, pos, glosses_json, freq_rank) VALUES (?,?,?,?,99999)",
            rows,
        )
        count = len(rows)
        conn.commit()
    src.close()
    return count


if __name__ == "__main__":
    db = open_content_db("ja")
    data_js = Path(r"D:\JLPT n2 ôn thi\data.js")
    if data_js.exists():
        n = import_studio_articles(data_js, db)
        print(f"Imported {n} articles from {data_js}")
    app_db = Path(r"D:\JLPT n2 ôn thi\app-doc-nhat\data\app.db")
    dn = import_studio_dict(app_db, db)
    if dn:
        print(f"Imported {dn} dictionary entries from {app_db}")
