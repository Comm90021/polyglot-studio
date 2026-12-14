"""Adapt the local N1 exam archive and Tettei tables to the existing pack format."""
from __future__ import annotations

import html
import json
import random
import re
import sqlite3
from pathlib import Path

from pack_builder import seed_from_json

GROUPS = {
    "kanji_reading": ("moji", "Cách đọc Kanji", "漢字読み"),
    "context": ("moji", "Từ trong ngữ cảnh", "文脈規定"),
    "paraphrase": ("moji", "Từ gần nghĩa", "言い換え類義"),
    "usage": ("moji", "Cách dùng từ", "用法"),
    "grammar_form": ("bunpou", "Chọn mẫu ngữ pháp", "文法形式の判断"),
    "sentence_composition": ("bunpou", "Sắp xếp câu", "文の組み立て"),
    "text_grammar": ("bunpou", "Ngữ pháp đoạn văn", "文章の文法"),
    "reading_short": ("dokkai", "Đoạn ngắn", "短文"),
    "reading_medium": ("dokkai", "Đoạn vừa", "中文"),
    "reading_long": ("dokkai", "Đoạn dài", "長文"),
    "integrated_comprehension": ("dokkai", "Đối chiếu hai bài", "統合理解"),
    "thematic_comprehension": ("dokkai", "Ý kiến tác giả", "主張理解"),
    "info_retrieval": ("dokkai", "Tìm thông tin", "情報検索"),
    "task_comprehension": ("choukai", "Hiểu nhiệm vụ", "課題理解"),
    "point_comprehension": ("choukai", "Nắm ý chính", "ポイント理解"),
    "summary_comprehension": ("choukai", "Hiểu khái quát", "概要理解"),
    "quick_response": ("choukai", "Phản xạ nhanh", "即時応答"),
    "listening_integrated": ("choukai", "Tổng hợp thông tin", "統合理解"),
}
SECTIONS = {
    "moji": ("文字・語彙", "Chữ và từ vựng"),
    "bunpou": ("文法", "Ngữ pháp"),
    "dokkai": ("読解", "Đọc hiểu"),
    "choukai": ("聴解", "Nghe hiểu"),
}


def clean_text(raw: str | None) -> str:
    """Keep line and table cell boundaries, including supplementary notices."""
    text = re.sub(r"<(?:br\b[^>]*|/(?:tr|p|div|center))>", "\n", raw or "", flags=re.I)
    text = re.sub(r"</t[dh]>", "　│　", text, flags=re.I)
    text = re.sub(r"<(?!/?u>)[^>]+>", "", text)
    text = html.unescape(text).replace("**", "")
    return "\n".join(s.strip().rstrip("│").rstrip() for s in text.splitlines() if s.strip())


def build_n1_papers(data: dict) -> list[dict]:
    year, month = int(data["exam"]["year"]), int(data["exam"]["month"])
    date = f"{year}-{month:02}"
    papers = []
    for key in ("gengo_chishiki_dokkai", "chokai"):
        listen = key == "chokai"
        eid = f"n1-{date}" + ("-listen" if listen else "")
        sections = {}
        number = 0
        for gno, group in enumerate(data[key]["mondais"], 1):
            sec, kind, native = GROUPS[group["format"]]
            label, vi = SECTIONS[sec]
            section = sections.setdefault(sec, dict(key=sec, label=label, label_vi=vi,
                                                    duration_sec=3600 if listen else 0, groups=[]))
            questions = []
            section["groups"].append(dict(group_no=gno, kind=kind, kind_native=native,
                                          instruction=clean_text(group["title_plain"]), questions=questions))
            passages = {}
            for part in group.get("reading_passages", []):
                passages.setdefault(part["display_above_question_id"], []).append(part)
            supplemental = group.get("supplementary_content", [])
            current = []
            audio = f"audio/n1/{date}/{group['local_audio_path']}" if listen else ""
            for idx, q in enumerate(group["questions"], 1):
                number += 1
                prompt = clean_text(q.get("question_text_plain"))
                qno = str(idx if listen else number)
                if listen and gno == 5 and ("質問" in prompt or idx > len(group["questions"]) - 2):
                    main_no = len(group["questions"]) - 1
                    qno = f"{main_no}-{idx - main_no + 1}"
                if not listen:
                    prompt = re.sub(r"^\d+\s*[.．、)]\s*", "", prompt)
                image = q.get("local_image_path") or group.get("local_image_path")
                img = f"audio/n1/{date}/{image}" if image else None
                opts = []
                for i, val in enumerate(q["choices_plain"], 1):
                    text = re.sub(r"^[1-4１-４]\s*[.．)）、]\s*", "", clean_text(val))
                    if listen and text in (str(i), chr(0xff10 + i)):
                        text = ""
                    opts.append(dict(text=text, img=img, meaning="", reason=""))
                ans = q["correct_answer_number"]
                if not 1 <= ans <= len(opts) or ans != q["correct_answer_index"] + 1:
                    raise ValueError(f"Invalid answer in {eid}, question {q['id']}")
                current = passages.get(q["id"], current)
                parts = current + supplemental
                pid = f"{eid}:g{gno}:p{parts[0]['id']}" if parts else ""
                jp = "\n\n".join(clean_text(p["content_plain"]) for p in parts)
                translation = "\n\n".join(clean_text(p.get("content_vi")) for p in parts)
                questions.append(dict(id=f"{eid}-q{q['id']}", no=qno, prompt_html=prompt,
                                      options=opts, answer_index=ans, audio_ref=audio,
                                      passage_id=pid, passage_html=jp.replace("\n", "<br>"),
                                      passage_vi=translation))
        papers.append(dict(id=eid, year=year, month=month, level="N1",
                           label=("Nghe " if listen else "") + f"JLPT N1 {month}/{year}",
                           kind="listening" if listen else "reading_grammar",
                           sections=list(sections.values())))
    return papers


def import_n1_exam(path: Path, conn: sqlite3.Connection) -> int:
    papers = build_n1_papers(json.loads(path.read_text(encoding="utf-8")))
    seed_from_json(conn, {"exams": papers})
    return sum(len(g["questions"]) for p in papers for s in p["sections"] for g in s["groups"])


def import_tettei(path: Path, conn: sqlite3.Connection) -> int:
    items = []
    for line in path.read_text(encoding="utf-8").splitlines():
        if not re.match(r"^\|\s*\d+\s*\|", line):
            continue
        num, word, kana, meaning, hv, phrase, example, translation = (
            x.strip() for x in line.strip().strip("|").split("|")
        )
        items.append(dict(id=f"ja-tettei-{int(num):04}", word=word, reading=kana, meaning=meaning,
                          etymology=hv, usage_note=phrase, extra=[example, translation],
                          sources=[["TET", int(num)]]))

    # Reuse the quiz engine. Keep distractors stable between imports and
    # exclude alternate entries with the same spelling or reading.
    quizzes = []
    rng = random.Random(2972)
    for item in items:
        for kind, field in (("doc", "reading"), ("nghia", "meaning")):
            if field == "reading" and item["word"] == item["reading"]:
                continue
            choices = {item[field]: item}
            for _ in range(50):
                alt = rng.choice(items)
                if alt["word"] != item["word"] and alt["reading"] != item["reading"]:
                    choices.setdefault(alt[field], alt)
                if len(choices) == 4:
                    break
            if len(choices) < 4:
                continue
            options = [dict(label=value, meta=f"{v['word']} · {v['reading']} · {v['meaning']}",
                            is_correct=v is item) for value, v in choices.items()]
            quizzes.append(dict(vocab_id=item["id"], kind=kind, prompt=item["word"],
                                prompt_reading=item["reading"], prompt_meaning=item["meaning"],
                                prompt_etymology=item["etymology"], options=options, sources=item["sources"]))
    conn.execute("DELETE FROM vocab_quizzes WHERE vocab_id LIKE 'ja-tettei-%'")
    seed_from_json(conn, dict(vocab_books=[dict(id="TET", name="Goi Tettei", level="N1", sort_order=6)],
                              vocab_items=items, vocab_quizzes=quizzes))
    return len(items)
