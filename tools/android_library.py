"""Attach the verified offline library directly to an unsigned Android APK."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256, file_digest
import argparse
import json
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
import tarfile
import tempfile
import time
import zipfile

DIGEST = "c85cdbd945c3b3d1b1ad04b311302e9b590ce874b41a65c358c1e71b60186c7e"
PREFIX = "assets/packs/ja/"
INPUT = "repos/Comm90021/polyglot-studio/releases/481895198/assets?per_page=100"
PARTS = [f"study-{i:03d}.bin" for i in range(56)]


def fetch(output):
    """Only the short-lived draft with checksummed build inputs is used here."""
    for _ in range(80):
        response = subprocess.run(["gh", "api", INPUT], stdout=subprocess.PIPE)
        if response.returncode == 0:
            items = {r["name"]: r for r in json.loads(response.stdout) if r["state"] == "uploaded"}
            if set(items) == set(PARTS):
                break
        time.sleep(12)
    else:
        raise RuntimeError("Incomplete build inputs")

    def get(name):
        item = items[name]
        path = folder / name
        for _ in range(4):
            with path.open("wb") as dest:
                r = subprocess.run(["curl", "-fsSL", "--proto", "=https", "--proto-redir", "=https",
                                    "--connect-timeout", "15", "--max-time", "100", "-H", "Accept: application/octet-stream",
                                    "-H", "Authorization: Bearer " + os.environ["GH_TOKEN"],
                                    f"https://api.github.com/repos/Comm90021/polyglot-studio/releases/assets/{item['id']}"], stdout=dest)
            if not r.returncode and "sha256:" + sha256(path.read_bytes()).hexdigest() == item["digest"]:
                return path
            time.sleep(2)
        raise RuntimeError(name)

    with tempfile.TemporaryDirectory() as temp, output.open("wb") as dest:
        folder = Path(temp)
        with ThreadPoolExecutor(5) as pool:
            for path in pool.map(get, PARTS):
                with path.open("rb") as source:
                    shutil.copyfileobj(source, dest, length=1024*1024)
                path.unlink()
    validate(output)


def validate(path):
    with path.open("rb") as src:
        if file_digest(src, "sha256").hexdigest() != DIGEST:
            raise ValueError("Unexpected study pack")
    with tarfile.open(path, "r:") as source:
        hashes = json.load(source.extractfile("checksums.json"))
        assert len(hashes) == 2139
        assert set(source.getnames()) == set(hashes) | {"checksums.json"}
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
