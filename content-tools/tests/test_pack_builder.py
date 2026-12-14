"""Unit tests for content-tools pack builder and JS extractors."""

from __future__ import annotations

import json
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path

TOOLS_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(TOOLS_DIR))

from export_web import export_web
from import_grammar import parse as parse_grammar
from import_n1 import build_n1_papers, import_tettei
from import_fixed_terms import import_fixed_terms
from import_n2_exams import normalize_exam_text
from import_quality_readings import import_quality_readings
from pack_builder import ROOT_DIR, SCHEMA_PATH, clean_studio_markers, extract_assigned_json, seed_from_json


class PackBuilderTest(unittest.TestCase):
    def test_grammar_uses_order_and_preserves_wrapped_headings(self):
        block = "## N1\n**Số mục: 2**\n"
        sample = "### G1.  例（れい）: Ví\ndụ\n\n**Công thức:** N\n**Cách dùng:** dùng thử\n**Ví dụ:** 例\n---\n"
        entries = parse_grammar(block + sample * 2)["entries"]
        self.assertEqual([e["id"] for e in entries], ["N1-001", "N1-002"])
        self.assertEqual(entries[1]["meaning"], "Ví dụ")
        self.assertEqual(entries[1]["sections"][-1], ["Ví dụ", "例"])
        with self.assertRaises(ValueError):
            parse_grammar(block + sample)

    def test_extract_assigned_json_and_clean_markers(self) -> None:
        raw = 'window.N2DATA = window.N2DATA || {};\nwindow.N2DATA["k"] = {"a": 1, "b": "ok"};'
        self.assertEqual(extract_assigned_json(raw), {"a": 1, "b": "ok"})
        single = 'window.X = {"a": 1, "b": "ok"};'
        self.assertEqual(extract_assigned_json(single), {"a": 1, "b": "ok"})
        self.assertEqual(
            clean_studio_markers("コロナ禍を**きっかけに**[1]、**のびのび**[2]働く。"),
            "コロナ禍をきっかけに、のびのび働く。",
        )

    def test_seed_from_sample_packs(self) -> None:
        schema_sql = SCHEMA_PATH.read_text(encoding="utf-8")
        with tempfile.TemporaryDirectory() as tmp:
            for pack_id in ("ja", "en"):
                seed_path = ROOT_DIR / "packs" / pack_id / "sample_seed.json"
                seed = json.loads(seed_path.read_text(encoding="utf-8"))
                conn = sqlite3.connect(Path(tmp) / f"{pack_id}.sqlite")
                conn.executescript(schema_sql)
                seed_from_json(conn, seed)
                v_cnt = conn.execute("SELECT COUNT(*) FROM vocab_items").fetchone()[0]
                a_cnt = conn.execute("SELECT COUNT(*) FROM articles").fetchone()[0]
                e_cnt = conn.execute("SELECT COUNT(*) FROM exams").fetchone()[0]
                conn.close()
                self.assertGreater(v_cnt, 0)
                self.assertGreater(a_cnt, 0)
                self.assertGreater(e_cnt, 0)

    def test_curated_quality_readings_and_clean_sources(self) -> None:
        sources_text = (ROOT_DIR / "packs" / "ja" / "sources.json").read_text(encoding="utf-8")
        self.assertNotIn("nhk", sources_text.lower())
        q_path = ROOT_DIR / "content-tools" / "quality_readings_ja.json"
        schema_sql = SCHEMA_PATH.read_text(encoding="utf-8")
        with tempfile.TemporaryDirectory() as tmp:
            conn = sqlite3.connect(Path(tmp) / "ja.sqlite")
            conn.executescript(schema_sql)
            imported = import_quality_readings(q_path, conn)
            m_cnt = conn.execute("SELECT COUNT(*) FROM media_items").fetchone()[0]
            ft_cnt_imported = import_fixed_terms(conn)
            ft_cnt = conn.execute("SELECT COUNT(*) FROM fixed_terms").fetchone()[0]
            conn.close()
            self.assertGreaterEqual(imported, 15)
            self.assertEqual(m_cnt, imported)
            self.assertEqual(ft_cnt_imported, 1427)
            self.assertEqual(ft_cnt, 1427)

    def test_n1_papers_and_web_export(self) -> None:
        def question(n: int) -> dict:
            return dict(id=n, question_text_plain=f"{n}. Test", choices_plain=["1) A", "2) B"],
                        correct_answer_index=1, correct_answer_number=2)

        data = {
            "exam": {"year": 2024, "month": "07"},
            "gengo_chishiki_dokkai": {"mondais": [
                dict(format="reading_medium", title_plain="Read", questions=[question(i) for i in (1, 2, 3)],
                     reading_passages=[
                         dict(id=10, display_above_question_id=1, content_plain="A", content_vi="<p>One</p>"),
                         dict(id=11, display_above_question_id=3, content_plain="B"),
                     ], supplementary_content=[dict(id=12, content_plain="<table><tr><td>C</td></tr></table>")]),
            ]},
            "chokai": {"mondais": [
                dict(format="task_comprehension", title_plain="Listen", local_audio_path="audio/m1.mp3",
                     questions=[question(4), question(5)]),
            ]},
        }
        db = sqlite3.connect(":memory:")
        db.executescript(SCHEMA_PATH.read_text(encoding="utf-8"))
        seed_from_json(db, {"exams": build_n1_papers(data)})
        with tempfile.TemporaryDirectory() as folder:
            export_web(db, Path(folder))
            papers = json.loads((Path(folder) / "exams-N1.json").read_text(encoding="utf-8"))
            qs = papers[0]["sections"][0]["groups"][0]["questions"]
            self.assertEqual([q["passage_html"] for q in qs], ["A<br><br>C", "A<br><br>C", "B<br><br>C"])
            self.assertEqual(qs[0]["passage_vi"].strip(), "One")
            self.assertEqual(qs[0]["answer_index"], 2)
            self.assertEqual(qs[0]["options"][1]["text"], "B")
            self.assertEqual(papers[1]["id"], "n1-2024-07-listen")
            audio_qs = papers[1]["sections"][0]["groups"][0]["questions"]
            self.assertEqual({q["audio_ref"] for q in audio_qs}, {"audio/n1/2024-07/audio/m1.mp3"})
        db.close()

    def test_tettei_preserves_original_numbers_examples_and_repeat_import(self) -> None:
        db = sqlite3.connect(":memory:")
        db.executescript(SCHEMA_PATH.read_text(encoding="utf-8"))
        with tempfile.TemporaryDirectory() as folder:
            src = Path(folder) / "book.md"
            src.write_text("\n".join(
                f"| {i} | 字{i} | じ{i} | meaning{i} | HV | phrase | sentence | translation |"
                for i in [1, 3, 4, 5, 7]
            ), encoding="utf-8")
            for _ in range(2):
                self.assertEqual(import_tettei(src, db), 5)
            self.assertEqual(db.execute("SELECT COUNT(*) FROM vocab_quizzes").fetchone()[0], 10)
            extra = db.execute("SELECT extra_json FROM vocab_items WHERE id='ja-tettei-0007'").fetchone()
            self.assertEqual(json.loads(extra[0]), ["sentence", "translation"])
        db.close()

    def test_normalize_exam_text(self) -> None:
        raw = "練習問題を \ue000 \ue000 \ue001 \ue000 終わった。<u>Ex<u>"
        norm = normalize_exam_text(raw)
        self.assertEqual(norm, "練習問題を ＿＿ ＿＿ ＿★＿ ＿＿ 終わった。<u>Ex</u>")


if __name__ == "__main__":
    unittest.main()
