"""Shared SQLite pack builder and JS-data extractor for Polyglot Studio."""

from __future__ import annotations

import json
import re
import sqlite3
from pathlib import Path
from typing import Any

ROOT_DIR = Path(__file__).resolve().parent.parent
SCHEMA_PATH = ROOT_DIR / "packs" / "_schema" / "content_db.sql"


def open_content_db(pack_id: str, reset: bool = False) -> sqlite3.Connection:
    pack_dir = ROOT_DIR / "packs" / pack_id
    pack_dir.mkdir(parents=True, exist_ok=True)
    db_path = pack_dir / "content.sqlite"
    if reset and db_path.exists():
        db_path.unlink()
    conn = sqlite3.connect(db_path)
    schema_sql = SCHEMA_PATH.read_text(encoding="utf-8")
    conn.executescript(schema_sql)
    conn.execute(
        "INSERT OR REPLACE INTO pack_meta(key, value) VALUES ('pack_id', ?)",
        (pack_id,),
    )
    return conn


def extract_assigned_json(raw_text: str) -> Any:
    """Extracts JSON payload from JS assignment files like `window.X = {...};`."""
    stripped = raw_text.lstrip()
    if stripped.startswith("{") or stripped.startswith("["):
        return json.loads(stripped)

    # Handle multi-line JS wrappers like:
    #   window.N2DATA = window.N2DATA || {};
    #   window.N2DATA["n2-2010-07"] = {...};
    match = re.search(r"=\s*([{\[])", raw_text)
    if not match:
        raise ValueError("Could not locate JSON object/array assignment in JS file")
    # If multiple `= {` exist (e.g. `|| {};` on line 1), prefer the last top-level assignment
    last_match = None
    for m in re.finditer(r"(?:^|\n)[^\n=]+=\s*([{\[])", raw_text):
        last_match = m
    start = last_match.start(1) if last_match else match.start(1)
    payload = raw_text[start:].strip()
    if payload.endswith(";"):
        payload = payload[:-1].strip()
    return json.loads(payload)


def seed_from_json(conn: sqlite3.Connection, seed: dict[str, Any]) -> None:
    for b in seed.get("vocab_books", []):
        conn.execute(
            "INSERT OR REPLACE INTO vocab_books(id, name, level, sort_order) VALUES (?,?,?,?)",
            (b["id"], b["name"], b.get("level", ""), b.get("sort_order", 0)),
        )

    for v in seed.get("vocab_items", []):
        conn.execute(
            """INSERT OR REPLACE INTO vocab_items
            (id, word, reading, etymology, meaning, synonyms, antonyms, related, usage_note, extra_json, sources_json, exam_refs_json)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?)""",
            (
                v["id"],
                v["word"],
                v.get("reading", ""),
                v.get("etymology", ""),
                v.get("meaning", ""),
                v.get("synonyms", ""),
                v.get("antonyms", ""),
                v.get("related", ""),
                v.get("usage_note", ""),
                json.dumps(v.get("extra", []), ensure_ascii=False),
                json.dumps(v.get("sources", []), ensure_ascii=False),
                json.dumps(v.get("exam_refs", []), ensure_ascii=False),
            ),
        )

    for a in seed.get("articles", []):
        conn.execute(
            """INSERT OR REPLACE INTO articles
            (id, source_pack, level, title, meta, body_text, translation, notes_json, questions_json, audio_ref, marked_body)
            VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
            (
                a["id"],
                a.get("source_pack", "sample"),
                a.get("level", ""),
                a["title"],
                a.get("meta", ""),
                a["body_text"],
                a.get("translation", ""),
                json.dumps(a.get("notes", []), ensure_ascii=False),
                json.dumps(a.get("questions", []), ensure_ascii=False),
                a.get("audio_ref", ""),
                a.get("marked_body", ""),
            ),
        )

    for ex in seed.get("exams", []):
        ex_id = ex["id"]
        conn.execute(
            "INSERT OR REPLACE INTO exams(id, level, year, month, label, kind, blueprint_ref) VALUES (?,?,?,?,?,?,?)",
            (ex_id, ex.get("level", ""), ex.get("year", 0), ex.get("month", 0), ex["label"], ex.get("kind", "reading_grammar"), "default"),
        )
        for si, sec in enumerate(ex.get("sections", [])):
            sec_id = f"{ex_id}:{sec['key']}"
            conn.execute(
                "INSERT OR REPLACE INTO exam_sections(id, exam_id, key, label, label_vi, duration_sec, max_score, sort_order) VALUES (?,?,?,?,?,?,?,?)",
                (sec_id, ex_id, sec["key"], sec["label"], sec.get("label_vi", ""), sec.get("duration_sec", 0), sec.get("max_score", 60), si),
            )
            for gi, grp in enumerate(sec.get("groups", [])):
                gno = grp.get("group_no", gi + 1)
                gid = f"{sec_id}:g{gno}"
                conn.execute(
                    "INSERT OR REPLACE INTO exam_groups(id, section_id, group_no, kind, kind_native, instruction, intro_audio, sort_order) VALUES (?,?,?,?,?,?,?,?)",
                    (gid, sec_id, gno, grp.get("kind", ""), grp.get("kind_native", ""), grp.get("instruction", ""), grp.get("intro_audio", ""), gi),
                )
                for q in grp.get("questions", []):
                    conn.execute(
                        """INSERT OR REPLACE INTO exam_questions
                        (id, group_id, exam_id, q_no, prompt_html, prompt_vi, options_json, answer_index, explanation, grammar_note, audio_ref, duration_sec, answer_gap_sec, script_json, traps_vi, vocab_json, passage_id, passage_html, passage_vi, cue_text)
                        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                        (
                            q["id"],
                            gid,
                            ex_id,
                            str(q.get("no", "1")),
                            q.get("prompt_html", ""),
                            q.get("prompt_vi", ""),
                            json.dumps(q.get("options", []), ensure_ascii=False),
                            int(q.get("answer_index", 1)),
                            q.get("explanation", ""),
                            q.get("grammar_note", ""),
                            q.get("audio_ref", ""),
                            float(q.get("duration_sec", 0.0)),
                            float(q.get("answer_gap_sec", 0.0)),
                            json.dumps(q.get("script", []), ensure_ascii=False),
                            q.get("traps_vi", ""),
                            json.dumps(q.get("vocab", []), ensure_ascii=False),
                            q.get("passage_id", ""),
                            q.get("passage_html", ""),
                            q.get("passage_vi", ""),
                            q.get("cue_text", ""),
                        ),
                    )

    for d in seed.get("dict_entries", []):
        conn.execute(
            "INSERT INTO dict_entries(headword, reading, pos, glosses_json, freq_rank) VALUES (?,?,?,?,?)",
            (d["headword"], d.get("reading", ""), d.get("pos", ""), json.dumps(d.get("glosses", []), ensure_ascii=False), d.get("freq_rank", 999999)),
        )

    for m in seed.get("media_items", []):
        conn.execute(
            "INSERT OR REPLACE INTO media_items(id, title, kind, level, url, audio_ref, transcript_json, notes) VALUES (?,?,?,?,?,?,?,?)",
            (m["id"], m["title"], m.get("kind", "youtube"), m.get("level", ""), m.get("url", ""), m.get("audio_ref", ""), json.dumps(m.get("transcript", []), ensure_ascii=False), m.get("notes", "")),
        )

    for q in seed.get("vocab_quizzes", []):
        conn.execute(
            """INSERT INTO vocab_quizzes
            (vocab_id, kind, prompt, prompt_reading, prompt_meaning, prompt_etymology, options_json, exam_refs_json, sources_json)
            VALUES (?,?,?,?,?,?,?,?,?)""",
            (
                q.get("vocab_id", ""),
                q.get("kind", "nghia"),
                q.get("prompt", ""),
                q.get("prompt_reading", ""),
                q.get("prompt_meaning", ""),
                q.get("prompt_etymology", ""),
                json.dumps(q.get("options", []), ensure_ascii=False),
                json.dumps(q.get("exam_refs", []), ensure_ascii=False),
                json.dumps(q.get("sources", []), ensure_ascii=False),
            ),
        )

    conn.commit()


def clean_studio_markers(text: str) -> str:
    """Converts `**word**[12]` studio annotation into clean plain text `word`."""
    return re.sub(r"\*\*([^*]+)\*\*(?:\[\d+\])?", r"\1", text)
