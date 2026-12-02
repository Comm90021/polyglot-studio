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

from import_fixed_terms import import_fixed_terms
from import_n2_exams import normalize_exam_text
from import_quality_readings import import_quality_readings
from pack_builder import ROOT_DIR, SCHEMA_PATH, clean_studio_markers, extract_assigned_json, seed_from_json


class PackBuilderTest(unittest.TestCase):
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

    def test_normalize_exam_text(self) -> None:
        raw = "練習問題を \ue000 \ue000 \ue001 \ue000 終わった。<u>Ex<u>"
        norm = normalize_exam_text(raw)
        self.assertEqual(norm, "練習問題を ＿＿ ＿＿ ＿★＿ ＿＿ 終わった。<u>Ex</u>")


if __name__ == "__main__":
    unittest.main()
