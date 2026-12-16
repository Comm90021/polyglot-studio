"""Build the current Windows app from the exact same offline assets as the signed Android release."""
from hashlib import file_digest, sha256
from pathlib import Path
from zipfile import ZipFile
import argparse
import json
import shutil
import sqlite3
import struct

APK_SHA = "4691dd2b13168d376686517be188d58a32ddf2805d1b06e29f58e8a565bef3be"
MANIFEST_SHA = "a34040fbba7a6a0c7ff88787edd12ea10877504c1d3d1f7640099a3acd5b7dde"
ROOT = Path(__file__).resolve().parents[1]
PREFIX = "assets/packs/ja/"


def check_manifest(mapping):
    payload = json.dumps(mapping, sort_keys=True, separators=(",", ":")).encode()
    if len(mapping) != 2139 or sha256(payload).hexdigest() != MANIFEST_SHA:
        raise ValueError(f"Unexpected library, found {len(mapping)} files")


def stage(apk, manifest):
    with apk.open("rb") as f:
        if file_digest(f, "sha256").hexdigest() != APK_SHA:
            raise ValueError("Unverified Android source")
    meta = {}
    dest = ROOT / "src-tauri/packs"
    for lang in ("ja", "en"):
        d = dest / lang
        d.mkdir(parents=True, exist_ok=True)
        for f in (ROOT / "packs" / lang).glob("*.json"):
            shutil.copyfile(f, d / f.name)
    with ZipFile(apk) as z:
        for entry in z.infolist():
            if entry.is_dir() or not entry.filename.startswith(PREFIX):
                continue
            name = entry.filename[len(PREFIX):]
            if name != "content.sqlite" and not name.startswith(("web/", "audio/")):
                continue
            if "\\" in name or ":" in name or ".." in name or name in meta:
                raise ValueError(name)
            target = dest / "ja" / name
            target.parent.mkdir(parents=True, exist_ok=True)
            with z.open(entry) as src, target.open("xb") as out:
                shutil.copyfileobj(src, out, length=1024 * 1024)
            with target.open("rb") as f:
                meta[name] = file_digest(f, "sha256").hexdigest()
    check_manifest(meta)
    manifest.write_text(json.dumps(meta), encoding="utf8")
    conf = ROOT / "src-tauri/tauri.conf.json"
    bundle = json.loads(conf.read_text(encoding="utf8"))
    if bundle["version"] != json.loads((ROOT / "package.json").read_text(encoding="utf8"))["version"]:
        raise ValueError("Unexpected source version")
    bundle["bundle"].update(targets=["nsis"], resources=["packs/**/*"], windows={
        "nsis": {"compression": "zlib"},
        "webviewInstallMode": {"type": "offlineInstaller", "silent": True}
    })
    conf.write_text(json.dumps(bundle, indent=2), encoding="utf8")
    print("Staged 2139 assets, matching the original offline library", flush=True)


def verify(install, manifest):
    meta = json.loads(manifest.read_text(encoding="utf8"))
    check_manifest(meta)
    ja = install / "packs/ja"
    for name, expected in meta.items():
        with (ja / name).open("rb") as f:
            if file_digest(f, "sha256").hexdigest() != expected:
                raise ValueError("Invalid payload: " + name)
    with (install / "polyglot-studio.exe").open("rb") as exe:
        exe.seek(60)
        exe.seek(struct.unpack("<I", exe.read(4))[0])
        assert exe.read(6) == b"PE\0\0\x64\x86"
    grammar = json.loads((ja / "web/grammar.json").read_text(encoding="utf8"))["entries"]
    daily = json.loads((ja / "web/daily.json").read_text(encoding="utf8"))
    assert len({v["id"] for v in grammar}) == 842
    assert [len(daily[k]) for k in ("n1", "kaiwa", "talk")] == [88, 142, 48]
    assert all(line["file"] in meta for item in daily["talk"] for line in item["lines"])
    db = sqlite3.connect((ja / "content.sqlite").resolve().as_uri() + "?mode=ro", uri=True)
    try:
        assert db.execute("PRAGMA quick_check").fetchone() == ("ok",)
        refs = {r[0] for r in db.execute("SELECT audio_ref FROM exam_questions WHERE audio_ref!=''")}
        assert refs <= meta.keys() and len(refs) == 1094
        questions = {r[0] for r in db.execute("SELECT id FROM exam_questions")}
        for lv in ("N1", "N2"):
            for kind in ("read", "listen"):
                groups = daily["exams"][lv][kind]
                assert groups and all(q in questions for g in groups for q in g["ids"])
    finally:
        db.close()
    print("Windows x64 installed. All 2139 hashes match. Database, audio, 842 grammar forms, N1/N2, Kaiwa OK.")


if __name__ == "__main__":
    p = argparse.ArgumentParser()
    p.add_argument("action", choices=("stage", "verify"))
    p.add_argument("source", type=Path)
    p.add_argument("manifest", type=Path)
    args = p.parse_args()
    {"stage": stage, "verify": verify}[args.action](args.source, args.manifest)
