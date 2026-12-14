"""Import vocabulary grid data from D:\\N2\\Tu vung N2\\data\\tuvung.js into packs/ja/content.sqlite."""

from __future__ import annotations

import json
import re
import sqlite3
from pathlib import Path

from pack_builder import extract_assigned_json, open_content_db


def _resolve_quiz_option(kind: str, opt: object, is_correct: bool, words: list[list], prompt_word: str, prompt_meaning: str) -> dict:
    if isinstance(opt, int) and 0 <= opt < len(words):
        cw, cr, _, cm = (list(words[opt]) + [""] * 4)[:4]
        label = str(cm) if kind == "nghia" else str(cw)
        meta = f"{cw}" + (f" · {cr}" if cr and cr != cw else "") + f" · {cm}"
        return {"label": label, "meta": meta, "is_correct": is_correct}
    text = str(opt)
    if kind == "doc":
        meta = prompt_meaning if is_correct else f"Cách đọc nhiễu · {prompt_meaning}"
    elif kind in ("dong", "trai"):
        rel = "Gần nghĩa với" if kind == "dong" else "Trái nghĩa với"
        meta = f"{rel} {prompt_word} ({prompt_meaning})" if is_correct else "Từ nhiễu"
    else:
        meta = prompt_meaning if is_correct else ""
    return {"label": text, "meta": meta, "is_correct": is_correct}


def import_n2_vocab(tuvung_js: Path, conn: sqlite3.Connection, tracnghiem_js: Path | None = None) -> tuple[int, int]:
    data = extract_assigned_json(tuvung_js.read_text(encoding="utf-8"))
    words = [list(row) for row in data.get("words", [])]

    tn = None
    if tracnghiem_js and tracnghiem_js.exists():
        tn = extract_assigned_json(tracnghiem_js.read_text(encoding="utf-8"))
        for idx_str, fixed_r in (tn.get("r") or {}).items():
            idx = int(idx_str)
            if 0 <= idx < len(words):
                while len(words[idx]) < 2:
                    words[idx].append("")
                words[idx][1] = fixed_r

    for idx, book in enumerate(data.get("books", [])):
        conn.execute(
            "INSERT OR REPLACE INTO vocab_books(id, name, level, sort_order) VALUES (?,?,?,?)",
            (book["key"], book["name"], book.get("lv", "N2"), idx + 1),
        )

    count = 0
    for idx, row in enumerate(words):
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

    quiz_count = 0
    if tn:
        conn.execute("DELETE FROM vocab_quizzes WHERE vocab_id LIKE 'ja-tv-%'")
        batch = []
        for kind in ("doc", "nghia", "dong", "trai"):
            for entry in tn.get(kind, []):
                wid, ans, wrongs = entry[0], entry[1], entry[2]
                if not (0 <= wid < len(words)):
                    continue
                pw, pr, phv, pm, _, _, _, _, _, psrc, pde = (list(words[wid]) + [""] * 11)[:11]
                prompt_text = re.sub(r"[（(][^()（）]*[）)]$", "", str(pw).strip()).strip() if kind == "doc" else str(pw)
                opts = [_resolve_quiz_option(kind, ans, True, words, str(pw), str(pm))]
                for w_opt in wrongs:
                    opts.append(_resolve_quiz_option(kind, w_opt, False, words, str(pw), str(pm)))
                batch.append((
                    f"ja-tv-{wid + 1:05d}",
                    kind,
                    prompt_text,
                    str(pr),
                    str(pm),
                    str(phv),
                    json.dumps(opts, ensure_ascii=False),
                    json.dumps(pde if isinstance(pde, list) else [], ensure_ascii=False),
                    json.dumps(psrc if isinstance(psrc, list) else [], ensure_ascii=False),
                ))
        conn.executemany(
            """INSERT INTO vocab_quizzes
            (vocab_id, kind, prompt, prompt_reading, prompt_meaning, prompt_etymology, options_json, exam_refs_json, sources_json)
            VALUES (?,?,?,?,?,?,?,?,?)""",
            batch,
        )
        quiz_count = len(batch)

    conn.commit()
    return count, quiz_count


if __name__ == "__main__":
    src = Path(r"D:\N2\Tu vung N2\data\tuvung.js")
    tn_src = Path(r"D:\N2\Tu vung N2\data\tracnghiem.js")
    if not src.exists():
        raise SystemExit(f"Not found: {src}")
    db = open_content_db("ja")
    n, qn = import_n2_vocab(src, db, tn_src if tn_src.exists() else None)
    print(f"Imported {n} vocab items and {qn} vocab quizzes into packs/ja/content.sqlite")
