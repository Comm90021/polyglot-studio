"""One-shot CLI script to consolidate all local Japanese study data into packs/ja/content.sqlite."""

from __future__ import annotations

import argparse
import shutil
from pathlib import Path

from export_web import export_web
from import_fixed_terms import import_fixed_terms
from import_n1 import import_n1_exam, import_tettei
from import_n2_exams import import_listening_exam_file, import_reading_exam_file
from import_n2_vocab import import_n2_vocab
from import_quality_readings import import_quality_readings
from import_studio import import_studio_articles, import_studio_dict
from pack_builder import ROOT_DIR, open_content_db


WORKSPACE = ROOT_DIR.parent


def local_source(folder: str, legacy: str) -> Path:
    local = WORKSPACE / folder
    return local if local.exists() else Path(legacy)


def sync_media(src: Path, dest: Path) -> int:
    copied = 0
    for item in src.rglob("*"):
        rel = item.relative_to(src)
        if not item.is_file() or "mock" in rel.parts:
            continue
        target = dest / rel
        target.parent.mkdir(parents=True, exist_ok=True)
        if (not target.exists() or target.stat().st_size != item.stat().st_size
                or item.stat().st_mtime_ns != target.stat().st_mtime_ns):
            shutil.copy2(item, target)
            copied += 1
    return copied


def main() -> None:
    parser = argparse.ArgumentParser(description="Build packs/ja/content.sqlite from local repos")
    parser.add_argument("--n2-dir", type=Path, default=local_source("tai-lieu-on-thi-n2", r"D:\N2"))
    parser.add_argument("--studio-dir", type=Path, default=local_source("nihongo-doc-nghe-studio", r"D:\JLPT n2 ôn thi"))
    parser.add_argument("--n1-dir", type=Path, default=WORKSPACE / "N1")
    parser.add_argument("--tettei-dir", type=Path, default=WORKSPACE / "taitei 3000 N1")
    parser.add_argument("--scripts", type=Path, default=next(WORKSPACE.glob("*Script*Nghe*N1*.pdf"), None))
    parser.add_argument("--reset", action="store_true", help="Recreate content.sqlite from scratch")
    args = parser.parse_args()

    if not any(p.is_dir() for p in (args.n2_dir, args.studio_dir, args.n1_dir, args.tettei_dir)):
        parser.error("No local collections found. Check the source directories.")
    conn = open_content_db("ja", reset=args.reset)
    pack_dir = ROOT_DIR / "packs" / "ja"

    tuvung_js = args.n2_dir / "Tu vung N2" / "data" / "tuvung.js"
    tracnghiem_js = args.n2_dir / "Tu vung N2" / "data" / "tracnghiem.js"
    if tuvung_js.exists():
        v_count, q_count = import_n2_vocab(tuvung_js, conn, tracnghiem_js if tracnghiem_js.exists() else None)
        print(f"[vocab] {v_count} items, {q_count} quizzes")

    exam_data_dir = args.n2_dir / "JLPT N2 - 32 đề web" / "data"
    if exam_data_dir.exists():
        r_files = sorted(exam_data_dir.glob("n2-*.js"))
        ddc_r = exam_data_dir / "du-doan-chot.js"
        if ddc_r.exists():
            r_files.append(ddc_r)
        r_total = sum(import_reading_exam_file(f, conn) for f in r_files)
        l_dir = exam_data_dir / "nghe"
        l_files = sorted(l_dir.glob("n2-*.js")) if l_dir.exists() else []
        ddc_l = l_dir / "du-doan-chot.js"
        if ddc_l.exists():
            l_files.append(ddc_l)
        l_total = sum(import_listening_exam_file(f, conn) for f in l_files)
        print(f"[exams] {r_total} reading/grammar Qs, {l_total} listening items")

    n1_files = sorted(args.n1_dir.glob("????-??/exam.json"))
    if n1_files:
        total = sum(import_n1_exam(path, conn) for path in n1_files)
        print(f"[N1] {len(n1_files)} exams, {total} questions")
    tettei = next(args.tettei_dir.glob("Tettei_N1_*tu_vung*.md"), None)
    if tettei:
        print(f"[Tettei] {import_tettei(tettei, conn)} items")

    studio_js = args.studio_dir / "data.js"
    if studio_js.exists():
        a_total = import_studio_articles(studio_js, conn)
        print(f"[articles] {a_total} passages")

    studio_db = args.studio_dir / "app-doc-nhat" / "data" / "app.db"
    if studio_db.exists():
        d_total = import_studio_dict(studio_db, conn)
        print(f"[dict] {d_total} entries")

    quality_json = ROOT_DIR / "content-tools" / "quality_readings_ja.json"
    if quality_json.exists():
        q_total = import_quality_readings(quality_json, conn)
        print(f"[media/readings] {q_total} curated short readings")

    ft_total = import_fixed_terms(conn)
    print(f"[fixed_terms] {ft_total} expressions")

    audio_src = args.n2_dir / "JLPT N2 - 32 đề web" / "audio"
    copied = sync_media(audio_src, pack_dir / "audio")
    for path in n1_files:
        for folder in ("audio", "images"):
            copied += sync_media(path.parent / folder, pack_dir / "audio" / "n1" / path.parent.name / folder)
    print(f"[media] synced {copied} new/updated files")
    export_web(conn, pack_dir / "web", args.scripts)
    conn.close()
    print("Done -> packs/ja/content.sqlite + packs/ja/web/")


if __name__ == "__main__":
    main()
