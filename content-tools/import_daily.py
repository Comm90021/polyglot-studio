"""Build the private Japanese book index, audio and practice schedule locally."""
import argparse
import json
from pathlib import Path
import re
import shutil
import zipfile

ROOT = Path(__file__).resolve().parents[1]
PACK = ROOT / "packs/ja"
WEB = PACK / "web"


def read(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def copy(source, dest):
    if not dest.is_file() or dest.stat().st_size != source.stat().st_size or source.stat().st_mtime > dest.stat().st_mtime:
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(source, dest)


def parse_lessons(text, pages, kind):
    # Dotted numbers are labels: 20.4 (theory) and 20.04 (practice) are distinct.
    chapters = {}
    lessons = []
    for part in re.split(r"(?m)^## ", text.replace("\r", "")):
        heading = part.split("\n", 1)[0]
        chapter = re.match(r"Chương (\d+)\.\s*(.*)", heading)
        if not chapter:
            continue
        chapters[int(chapter[1])] = chapter[2].strip()
        for unit in re.split(r"(?m)^### ", part)[1:]:
            title, _, body = unit.partition("\n")
            match = re.fullmatch(r"(\d\d\.0[1-9])\s+(.+)", title.strip())
            if not match:
                continue
            code = match[1]
            problem, solution = body.split("#### Lời giải", 1)
            item = dict(id=code, title=match[2], chapter=chapters[int(chapter[1])],
                        page=pages.get(code), solution=solution.strip())
            if kind == "n1":
                intro, options = problem.split("\n1. ", 1)
                passage, prompt = intro.rsplit("#### ", 1)
                opts = re.findall(r"(?m)^[1-4]\. (.+)$", "1. " + options)
                answer = re.search(r"\*\*Đáp án\s*([1-4])", solution)
                if len(opts) != 4 or not answer:
                    raise ValueError("Malformed options in " + code)
                extra = options.split("\n#### ", 1)
                item.update(prompt=prompt.partition("\n")[2].strip(), choices=opts,
                            answer=int(answer[1]), body=passage.strip(),
                            extra=("#### " + extra[1].strip()) if len(extra) > 1 else "")
            else:
                item["body"] = problem.strip()
            lessons.append(item)
    if len(lessons) != len({x["id"] for x in lessons}):
        raise ValueError("Duplicate book ids")
    return lessons


def books(folder):
    import pymupdf
    result = {}
    with zipfile.ZipFile(next(folder.glob("Bo sach*.zip"))) as archive:
        for key, prefix, expected in [("n1", "03", 88), ("kaiwa", "01", 142)]:
            name = next(p for p in archive.namelist() if p.startswith(key + "/xuat_ban/") and p.endswith(".md"))
            pdf = next(folder.glob(prefix + "*.pdf"))
            with pymupdf.open(pdf) as source:
                pages = {t.split()[0]: p for _, t, p in source.get_toc() if t.strip()}
                items = parse_lessons(archive.read(name).decode("utf-8-sig"), pages, key)
                if len(items) != expected:
                    raise ValueError(f"Found {len(items)} {key} exercises instead of {expected}")
                for item in items:
                    page = item["page"]
                    if not page or item["id"] not in source[page-1].get_text() or item["id"] not in source[page].get_text():
                        raise ValueError(f"Unmatched page in {key} {item['id']}")
            copy(pdf, WEB / f"book-{key}.pdf")
            result[key] = items
    return result


def conversations(root):
    output = []
    for i in range(1, 49):
        code = f"{i:02d}"
        data = read(root / "bai" / f"{code}.json")
        folder = root / "audio" / code
        manifest = read(folder / "manifest.json")
        for j, turn in enumerate(data["hoi_thoai"], 1):
            name = f"h{j:02d}.mp3"
            if manifest[name].split("|", 2)[-1] != turn["ja"]:
                raise ValueError(f"Audio mismatch: {code}/{name}")
            turn["file"] = f"audio/kaiwa/{code}/{name}"
            copy(folder / name, PACK / turn["file"])
        output.append(dict(id=code, title=data["tieu_de"], body=data["canh"], lines=data["hoi_thoai"],
                           replies=data["tu_dap"], words=data["tu_vung"]))
    return output


def exam_index(level):
    idx = {"read": [], "listen": []}
    for paper in read(WEB / f"exams-{level}.json"):
        if paper["id"].startswith("du-doan-"):
            continue
        for section in paper["sections"]:
            for group in section["groups"]:
                units = {}
                for q in group["questions"]:
                    key = section["key"]
                    if key == "dokkai":
                        units.setdefault(q["passage_id"], []).append(q)
                    elif key == "choukai":
                        units.setdefault(q["audio_ref"], []).append(q)
                for unit in units.values():
                    first = unit[0]
                    meta = dict(paper=paper["id"], group=group["group_no"], no=first["q_no"],
                                ids=[q["id"] for q in unit])
                    if section["key"] == "dokkai":
                        size = len(re.sub(r"<.*?>|\s|│", "", first["passage_html"] + "".join(
                            q["prompt_html"] + "".join(o["text"] for o in q["options"]) for q in unit)))
                        idx["read"].append(dict(**meta, size=size))
                    else:
                        if not (PACK / first["audio_ref"]).is_file():
                            raise ValueError("Missing " + first["audio_ref"])
                        idx["listen"].append(dict(**meta, seconds=round(first["duration_sec"] or 0)))
    return idx


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--books", type=Path, default=ROOT.parent.parent / "Sach tieng nhat/01 - Sách Nhật Trung")
    parser.add_argument("--kaiwa", type=Path, default=ROOT.parent / "tai-lieu-on-thi-n2/Sach kaiwa v2")
    args = parser.parse_args()
    result = books(args.books)
    result["talk"] = conversations(args.kaiwa)
    result["exams"] = {lv: exam_index(lv) for lv in ["N1", "N2"]}
    result["scripts"] = read(WEB / "catalog.json").get("scripts", {})
    target = WEB / "daily.json"
    temp = target.with_suffix(".tmp")
    temp.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    temp.replace(target)
    print(f"Indexed {len(result['n1'])} readings, {len(result['kaiwa'])} scenarios, {len(result['talk'])} dialogues")
