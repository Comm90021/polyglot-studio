"""Fetch, verify and attach the offline Japanese library from the pinned v0.3.2 Android APK."""
from hashlib import sha256, file_digest
import argparse
import io
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import tarfile
import tempfile
import zipfile

SOURCE_APK_URL = "https://github.com/Comm90021/polyglot-studio/releases/download/v0.3.2/PolyglotStudio-0.3.2-Android-Full.apk"
SOURCE_APK_SHA = "4691dd2b13168d376686517be188d58a32ddf2805d1b06e29f58e8a565bef3be"
MANIFEST_SHA = "a34040fbba7a6a0c7ff88787edd12ea10877504c1d3d1f7640099a3acd5b7dde"
COUNT = 2139
PREFIX = "assets/packs/ja/"
MTIME = 1765670400


class _Hashing:
    """File-like wrapper that computes sha256 of everything read through it."""

    def __init__(self, fileobj):
        self.fileobj = fileobj
        self.digest = sha256()

    def read(self, size=-1):
        data = self.fileobj.read(size)
        self.digest.update(data)
        return data


def download(url, dest):
    subprocess.run(["curl", "--fail", "--silent", "--show-error", "--location",
                    "--proto", "=https", "--proto-redir", "=https", "--retry", "4",
                    "--output", str(dest), url], check=True)


def fetch(output):
    """Download the pinned v0.3.2 APK, verify it, and write its offline library to a tar at output.

    Only the lesson assets (content.sqlite, web/, audio/) are kept, plus a checksums.json
    member. The temporary APK is deleted afterwards and the tar is checked with validate().
    """
    output = Path(output)
    fd, apk_name = tempfile.mkstemp(dir=output.parent, suffix=".apk")
    os.close(fd)
    apk = Path(apk_name)
    try:
        download(SOURCE_APK_URL, apk)
        with apk.open("rb") as src:
            if file_digest(src, "sha256").hexdigest() != SOURCE_APK_SHA:
                raise ValueError("Unverified Android source")
        hashes = {}
        with zipfile.ZipFile(apk) as app, tarfile.open(output, "w") as tar:
            for entry in app.infolist():
                if entry.is_dir() or not entry.filename.startswith(PREFIX):
                    continue
                name = entry.filename[len(PREFIX):]
                if name != "content.sqlite" and not name.startswith(("web/", "audio/")):
                    continue
                if "\\" in name or ":" in name or ".." in name or name.startswith("/") or name in hashes:
                    raise ValueError(name)
                info = tarfile.TarInfo(name)
                info.size = entry.file_size
                info.mtime = MTIME
                info.mode = 0o644
                with app.open(entry) as src:
                    stream = _Hashing(src)
                    tar.addfile(info, stream)
                hashes[name] = stream.digest.hexdigest()
            data = json.dumps(hashes, sort_keys=True).encode()
            info = tarfile.TarInfo("checksums.json")
            info.size = len(data)
            info.mtime = MTIME
            info.mode = 0o644
            tar.addfile(info, io.BytesIO(data))
    finally:
        apk.unlink(missing_ok=True)
    validate(output)


def validate(path):
    """Check the study tar against the pinned manifest and return its {name: sha256} mapping."""
    path = Path(path)
    with tarfile.open(path, "r:") as source:
        hashes = json.load(source.extractfile("checksums.json"))
        assert len(hashes) == COUNT
        assert set(source.getnames()) == set(hashes) | {"checksums.json"}
        if sha256(json.dumps(hashes, sort_keys=True, separators=(",", ":")).encode()).hexdigest() != MANIFEST_SHA:
            raise ValueError("Unexpected study pack")
        for name, expected in hashes.items():
            member = source.getmember(name)
            assert member.isfile()
            with source.extractfile(member) as src:
                if file_digest(src, "sha256").hexdigest() != expected:
                    raise ValueError("Corrupt study file: " + name)
    return hashes


def attach(path, apk):
    hashes = validate(path)
    with zipfile.ZipFile(apk, "a", allowZip64=False) as app, tarfile.open(path, "r:") as source:
        existing = set(app.namelist())
        assert not any(name.startswith("META-INF/") and name.endswith(".RSA") for name in existing)
        for name in hashes:
            key = PREFIX + name
            assert key not in existing and ".." not in name and not name.startswith("/")
            entry = source.getmember(name)
            assert entry.isfile()
            # Store media as individual Android assets. No extra archive or unpack step.
            item = zipfile.ZipInfo(key, (2026, 12, 14, 0, 0, 0))
            item.compress_type = zipfile.ZIP_STORED
            with source.extractfile(entry) as src, app.open(item, "w") as output:
                shutil.copyfileobj(src, output, length=1024*1024)
    print("Embedded", len(hashes), "individual lesson assets")


def check(path, apk):
    hashes = validate(path)
    with zipfile.ZipFile(apk) as app:
        entries = set(app.namelist())
        assert len(entries) == len(app.namelist())
        assert all(not n.endswith((".tar", ".keystore", ".jks", "progress.sqlite")) for n in entries)
        for abi in ("arm64-v8a", "x86_64"):
            assert f"lib/{abi}/libpolyglot_studio_lib.so" in entries, [n for n in entries if n.endswith(".so")]
        for name, expected in hashes.items():
            with app.open(PREFIX + name) as src:
                assert file_digest(src, "sha256").hexdigest() == expected, name
        grammar = json.loads(app.read(PREFIX + "web/grammar.json"))["entries"]
        assert len({e["id"] for e in grammar}) == 842
        daily = json.loads(app.read(PREFIX + "web/daily.json"))
        assert [len(daily[k]) for k in ["n1", "kaiwa", "talk"]] == [88, 142, 48]
        assert all(line["file"] in hashes for dialogue in daily["talk"] for line in dialogue["lines"])
        with tempfile.TemporaryDirectory() as folder:
            db_path = Path(folder) / "content.sqlite"
            db_path.write_bytes(app.read(PREFIX + "content.sqlite"))
            with sqlite3.connect(db_path.as_uri()+"?mode=ro", uri=True) as db:
                assert db.execute("PRAGMA quick_check").fetchone() == ("ok",)
                refs = {row[0] for row in db.execute("SELECT audio_ref FROM exam_questions WHERE audio_ref!=''")}
                assert refs <= hashes.keys(), list(refs - hashes.keys())[:3]
                ids = {row[0] for row in db.execute("SELECT id FROM exam_questions")}
                for lv in ["N1", "N2"]:
                    for kind in ["read", "listen"]:
                        sections = daily["exams"][lv][kind]
                        assert sections and all(k in ids for s in sections for k in s["ids"])
            db.close()
        print("APK verified:", len(hashes), "assets, 842 grammar cards, all daily lessons, N1/N2, Kaiwa")
        print("ABIs:", [n for n in sorted(entries) if n.startswith("lib/") and n.endswith(".so")])


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("action", choices=["fetch", "attach", "check"])
    cli.add_argument("library", type=Path)
    cli.add_argument("apk", nargs="?", type=Path)
    args = cli.parse_args()
    if args.action == "fetch":
        fetch(args.library)
    else:
        {"attach": attach, "check": check}[args.action](args.library, args.apk)
