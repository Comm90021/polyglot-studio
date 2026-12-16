"""Create a local, offline Japanese library. Never includes progress or credentials."""
import argparse
import hashlib
import io
import json
from pathlib import Path
import sqlite3
import tarfile

BASE = Path(__file__).resolve().parents[1]
SOURCE = BASE / "packs/ja"


def build(output):
    if output.exists():
        raise FileExistsError(output)
    meta = json.loads((SOURCE / "web/daily.json").read_text(encoding="utf8"))
    files = ["content.sqlite", "web/daily.json", "web/book-n1.pdf", "web/book-kaiwa.pdf", "web/scripts-n1.pdf"]
    if (SOURCE / "web/grammar.json").is_file():
        files.append("web/grammar.json")
    files.extend(sorted(p.relative_to(SOURCE).as_posix() for p in (SOURCE / "web/vocab").glob("*.json") if p.is_file()))
    with sqlite3.connect((SOURCE / "content.sqlite").as_uri()+"?mode=ro", uri=True) as db:
        assert db.execute("pragma quick_check").fetchone() == ("ok",)
        available = set(v[0] for v in db.execute("select id from exam_questions"))
        for units in meta["exams"].values():
            for unit in units["read"] + units["listen"]:
                if not set(unit["ids"]) <= available:
                    raise ValueError("Missing questions: " + unit["paper"])
        for ref, in db.execute("select distinct audio_ref from exam_questions where audio_ref != ''"):
            if not (SOURCE / ref).is_file():
                raise FileNotFoundError(ref)
    files += sorted(p.relative_to(SOURCE).as_posix() for p in (SOURCE / 'audio').rglob('*')
                    if p.is_file() and p.suffix in ('.mp3','.m4a','.wav','.webp','.png','.jpg'))
    output.parent.mkdir(parents=True,exist_ok=True)
    temp = output.with_suffix('.partial')
    with tarfile.open(temp, "x", format=tarfile.USTAR_FORMAT) as archive:
        hashes = {}
        for name in files:
            path = SOURCE / name
            if path.is_symlink() or not path.resolve().is_relative_to(SOURCE.resolve()):
                raise ValueError(name)
            # The private library only permits lowercase vocabulary filenames.
            if name.startswith("web/vocab/"):
                name = name.lower()
                if name in hashes:
                    raise ValueError(name)
            header = tarfile.TarInfo(name)
            header.size = path.stat().st_size
            with path.open("rb") as stream:
                hashes[name] = hashlib.file_digest(stream, "sha256").hexdigest()
                stream.seek(0)
                archive.addfile(header, stream)
        checksum = json.dumps(hashes, sort_keys=True).encode()
        header = tarfile.TarInfo("checksums.json")
        header.size = len(checksum)
        archive.addfile(header, io.BytesIO(checksum))
    temp.rename(output)
    print(f"{len(files)} files, {output.stat().st_size:,} bytes: {output}")


if __name__ == '__main__':
    cli = argparse.ArgumentParser()
    cli.add_argument("output", type=Path)
    build(cli.parse_args().output)
