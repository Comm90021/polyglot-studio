"""Import 1,427 fixed expressions (locked_terms) from local app.db into packs/ja/fixed_terms.json and content.sqlite."""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path

from pack_builder import ROOT_DIR


DEFAULT_APP_DB = Path(r"D:\JLPT n2 ôn thi\app-doc-nhat\data\app.db")
DEFAULT_FIXED_JSON = ROOT_DIR / "packs" / "ja" / "fixed_terms.json"


def export_fixed_terms_json(app_db_path: Path = DEFAULT_APP_DB, out_json: Path = DEFAULT_FIXED_JSON) -> list[dict]:
    if app_db_path.exists():
        src = sqlite3.connect(app_db_path)
        rows = src.execute(
            """
            SELECT term, level, cat, type_label, meaning, COALESCE(sample_id, ''), COALESCE(is_suffix, 0)
            FROM locked_terms
            ORDER BY length(term) DESC, is_suffix ASC, term ASC
            """
        ).fetchall()
        src.close()
        items = [
            {
                "term": r[0],
                "level": r[1],
                "cat": r[2],
                "type_label": r[3],
                "meaning": r[4],
                "sample_id": r[5] or "",
                "is_suffix": bool(r[6]),
            }
            for r in rows
        ]
        out_json.write_text(json.dumps(items, ensure_ascii=False, indent=2), encoding="utf-8")
        return items

    if out_json.exists():
        return json.loads(out_json.read_text(encoding="utf-8"))
    return []


def import_fixed_terms(conn: sqlite3.Connection, app_db_path: Path = DEFAULT_APP_DB, json_path: Path = DEFAULT_FIXED_JSON) -> int:
    items = export_fixed_terms_json(app_db_path, json_path)
    if not items:
        return 0
    conn.executemany(
        """
        INSERT OR REPLACE INTO fixed_terms(term, level, cat, type_label, meaning, sample_id, is_suffix)
        VALUES (?,?,?,?,?,?,?)
        """,
        [
            (
                str(x["term"]),
                str(x["level"]),
                str(x["cat"]),
                str(x["type_label"]),
                str(x["meaning"]),
                str(x.get("sample_id") or ""),
                1 if x.get("is_suffix") else 0,
            )
            for x in items
        ],
    )
    conn.commit()
    return len(items)


if __name__ == "__main__":
    from pack_builder import open_content_db

    db_conn = open_content_db("ja", reset=False)
    total = import_fixed_terms(db_conn)
    db_conn.close()
    print(f"Imported {total} fixed_terms into packs/ja/content.sqlite and packs/ja/fixed_terms.json")
