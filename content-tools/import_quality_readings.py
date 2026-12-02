"""Import curated high-quality short readings into packs/ja/content.sqlite media_items."""

from __future__ import annotations

import json
import sqlite3
from pathlib import Path

from pack_builder import ROOT_DIR


def import_quality_readings(json_path: Path, conn: sqlite3.Connection) -> int:
    data = json.loads(json_path.read_text(encoding="utf-8"))
    if not isinstance(data, list):
        raise ValueError(f"Expected list in {json_path}")

    # Remove any legacy placeholder items before inserting fresh curated works
    conn.execute("DELETE FROM media_items WHERE id LIKE 'ja-yt-sample-%' OR url LIKE '%dQw4w9WgXcQ%'")

    count = 0
    for idx, item in enumerate(data, start=1):
        source = str(item.get("source") or "Curated")
        slug = "wiki" if "Wikipedia" in source else "aozora"
        item_id = f"{idx:02d}-{slug}"
        raw_paras = [str(p).strip() for p in item.get("paragraphs", []) if str(p).strip()]
        paragraphs: list[str] = []
        for p in raw_paras:
            if p.startswith(("。", "、")) and paragraphs:
                paragraphs[-1] = paragraphs[-1] + p
            else:
                paragraphs.append(p)
        transcript = [{"text": p, "source": source} for p in paragraphs]
        conn.execute(
            """
            INSERT OR REPLACE INTO media_items(id, title, kind, level, url, audio_ref, transcript_json, notes)
            VALUES (?,?,?,?,?,?,?,?)
            """,
            (
                item_id,
                str(item.get("title") or item_id),
                str(item.get("kind") or "essay"),
                str(item.get("level") or "N2"),
                str(item.get("url") or ""),
                "",
                json.dumps(transcript, ensure_ascii=False),
                str(item.get("notes") or ""),
            ),
        )
        count += 1

    conn.commit()
    return count


if __name__ == "__main__":
    from pack_builder import open_content_db

    db_conn = open_content_db("ja", reset=False)
    src = ROOT_DIR / "content-tools" / "quality_readings_ja.json"
    total = import_quality_readings(src, db_conn)
    db_conn.close()
    print(f"Imported {total} quality readings into packs/ja/content.sqlite")
