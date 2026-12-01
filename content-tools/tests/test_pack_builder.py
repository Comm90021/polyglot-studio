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


if __name__ == "__main__":
    unittest.main()
