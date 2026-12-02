"""Import JLPT N2 reading/grammar & listening exams from D:\\N2 into packs/ja/content.sqlite."""

from __future__ import annotations

import html
import json
import re
import sqlite3
from pathlib import Path

from pack_builder import extract_assigned_json, open_content_db


def normalize_exam_text(raw: str) -> str:
    """Normalizes legacy PUA glyphs (`\\uE000` blank, `\\uE001` star) and accidental `<u>x<u>`."""
    text = str(raw or "")
    text = text.replace("\ue000", "＿＿").replace("\ue001", "＿★＿")
    text = re.sub(r"<u>([^<\n]{1,60}?)<u>", r"<u>\1</u>", text)
    return text


def format_passage_html(paragraphs: list[str]) -> str:
    parts: list[str] = []
    for p in paragraphs:
        escaped = html.escape(normalize_exam_text(str(p)), quote=False)
        escaped = re.sub(r"&lt;(/?)u&gt;", r"<\1u>", escaped)
        parts.append(f"<p>{escaped}</p>")
    return "".join(parts)


def import_reading_exam_file(js_path: Path, conn: sqlite3.Connection) -> int:
    data = extract_assigned_json(js_path.read_text(encoding="utf-8"))
    ex_id = data["id"]
    passages = data.get("passages") or {}
    conn.execute(
        "INSERT OR REPLACE INTO exams(id, level, year, month, label, kind, blueprint_ref) VALUES (?,?,?,?,?,?,?)",
        (ex_id, "N2", int(data.get("y") or 2026), int(data.get("m") or 12), f"JLPT N2 {data.get('label', ex_id)}", "reading_grammar", "default"),
    )
    q_count = 0
    for si, sec in enumerate(data.get("sections", [])):
        sec_key = sec["key"]
        sec_id = f"{ex_id}:{sec_key}"
        conn.execute(
            "INSERT OR REPLACE INTO exam_sections(id, exam_id, key, label, label_vi, duration_sec, max_score, sort_order) VALUES (?,?,?,?,?,?,?,?)",
            (sec_id, ex_id, sec_key, sec["label"], sec.get("vi", ""), 0, 60, si),
        )
        for gi, grp in enumerate(sec.get("mondai", [])):
            gno = int(grp["n"])
            gid = f"{sec_id}:g{gno}"
            conn.execute(
                "INSERT OR REPLACE INTO exam_groups(id, section_id, group_no, kind, kind_native, instruction, intro_audio, sort_order) VALUES (?,?,?,?,?,?,?,?)",
                (gid, sec_id, gno, grp.get("kind", ""), grp.get("ja", ""), normalize_exam_text(grp.get("instr", "")), "", gi),
            )
            for q in grp.get("qs", []):
                opts = [
                    {
                        "text": normalize_exam_text(o.get("t", "")),
                        "meaning": o.get("m", ""),
                        "reason": o.get("r", ""),
                        "img": o.get("img"),
                    }
                    for o in q.get("o", [])
                ]
                pid_raw = str(q.get("p") or "").strip()
                pas = passages.get(pid_raw) if pid_raw else None
                passage_id = f"{ex_id}:p{pid_raw}" if pas else ""
                passage_html = format_passage_html(pas.get("p", [])) if pas else ""
                passage_vi = "\n\n".join(str(x) for x in pas.get("vi", [])) if pas else ""
                conn.execute(
                    """INSERT OR REPLACE INTO exam_questions
                    (id, group_id, exam_id, q_no, prompt_html, prompt_vi, options_json, answer_index, explanation, grammar_note, audio_ref, duration_sec, answer_gap_sec, script_json, traps_vi, vocab_json, passage_id, passage_html, passage_vi, cue_text)
                    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                    (
                        q["id"],
                        gid,
                        ex_id,
                        str(q.get("no", "")),
                        normalize_exam_text(q.get("s", "")),
                        q.get("vi", ""),
                        json.dumps(opts, ensure_ascii=False),
                        int(q.get("a", 1)),
                        normalize_exam_text(q.get("ex", "")),
                        normalize_exam_text(q.get("gn", "")),
                        "",
                        0.0,
                        0.0,
                        "[]",
                        "",
                        "[]",
                        passage_id,
                        passage_html,
                        passage_vi,
                        normalize_exam_text(q.get("can", "") or ""),
                    ),
                )
                q_count += 1
    conn.commit()
    return q_count


def import_listening_exam_file(js_path: Path, conn: sqlite3.Connection) -> int:
    data = extract_assigned_json(js_path.read_text(encoding="utf-8"))
    ex_id = f"{data['id']}-listen"
    ky = str(data.get("ky", ""))
    parts = ky.split("-")
    year = int(parts[0]) if len(parts) == 2 and parts[0].isdigit() else 0
    month = int(parts[1]) if len(parts) == 2 and parts[1].isdigit() else 0

    conn.execute(
        "INSERT OR REPLACE INTO exams(id, level, year, month, label, kind, blueprint_ref) VALUES (?,?,?,?,?,?,?)",
        (ex_id, "N2", year, month, f"Nghe JLPT N2 {data.get('label', ky)}", "listening", "default"),
    )
    sec_id = f"{ex_id}:choukai"
    conn.execute(
        "INSERT OR REPLACE INTO exam_sections(id, exam_id, key, label, label_vi, duration_sec, max_score, sort_order) VALUES (?,?,?,?,?,?,?,?)",
        (sec_id, ex_id, "choukai", "聴解", "Nghe hiểu", 3000, 60, 0),
    )

    q_count = 0
    for gi, grp in enumerate(data.get("mondai", [])):
        gno = int(grp["n"])
        gid = f"{sec_id}:g{gno}"
        conn.execute(
            "INSERT OR REPLACE INTO exam_groups(id, section_id, group_no, kind, kind_native, instruction, intro_audio, sort_order) VALUES (?,?,?,?,?,?,?,?)",
            (gid, sec_id, gno, grp.get("kind_vi", ""), grp.get("kind", ""), grp.get("instr_ja", ""), grp.get("intro_audio", ""), gi),
        )
        for q in grp.get("items", []):
            opts = [
                {
                    "text": o.get("text", ""),
                    "meaning": o.get("vi", ""),
                    "reason": "",
                    "img": o.get("img"),
                }
                for o in q.get("options", [])
            ]
            script = [
                {"sp": s.get("sp", ""), "text": s.get("ja", ""), "vi": s.get("vi", "")}
                for s in q.get("script", [])
            ]
            conn.execute(
                """INSERT OR REPLACE INTO exam_questions
                (id, group_id, exam_id, q_no, prompt_html, prompt_vi, options_json, answer_index, explanation, grammar_note, audio_ref, duration_sec, answer_gap_sec, script_json, traps_vi, vocab_json)
                VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)""",
                (
                    q["id"],
                    gid,
                    ex_id,
                    str(q.get("no", "")),
                    q.get("question_ja", ""),
                    "",
                    json.dumps(opts, ensure_ascii=False),
                    int(q.get("answer", 1)),
                    q.get("explain_vi", ""),
                    "",
                    q.get("audio", ""),
                    float(q.get("dur", 0.0)),
                    float(q.get("answer_gap", 0.0)),
                    json.dumps(script, ensure_ascii=False),
                    q.get("traps_vi", ""),
                    json.dumps(q.get("vocab", []), ensure_ascii=False),
                ),
            )
            q_count += 1
    conn.commit()
    return q_count


if __name__ == "__main__":
    db = open_content_db("ja")
    data_dir = Path(r"D:\N2\JLPT N2 - 32 đề web\data")
    total_r = 0
    for f in sorted(data_dir.glob("n2-*.js")):
        total_r += import_reading_exam_file(f, db)
    total_l = 0
    for f in sorted((data_dir / "nghe").glob("n2-*.js")):
        total_l += import_listening_exam_file(f, db)
    print(f"Imported {total_r} reading/grammar questions and {total_l} listening items.")
