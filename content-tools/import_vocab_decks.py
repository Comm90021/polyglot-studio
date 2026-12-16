# -*- coding: utf-8 -*-
"""Nhập 3 bộ từ vựng (egg N5-N1, 18.000 từ Nguyễn Văn Khang, sách luyện thi)
vào packs/ja/web/vocab và tạo gói gộp .vocab.json.gz để nhập vào điện thoại.

Chạy: py -I -X utf8 import_vocab_decks.py [--egg ...] [--khang ...] [--items ...]
      [--catalog ...] [--out-dir ...] [--bundle ...]
"""
import argparse
import datetime
import gzip
import html
import json
import re
import sys
from collections import Counter, OrderedDict
from pathlib import Path

HERE = Path(__file__).resolve()
ROOT = HERE.parents[1]      # ...\polyglot-studio
PARENT = ROOT.parent        # ...\thi jlpt

WARN = []
REMOVED_KHANG = []
EGG_EXPECT = OrderedDict([("N5", 807), ("N4", 757), ("N3", 1817), ("N2", 3215), ("N1", 4045)])
EGG_TOTAL = 10641
EGG_EX_TOTAL = 18191
KHANG_TOTAL = 18028


def warn(msg):
    WARN.append(msg)
    print("CANH BAO: " + msg)


def must(cond, msg):
    if not cond:
        print("LOI KIEM TRA: " + msg)
        sys.exit(1)


def clean(d):
    return {k: v for k, v in d.items() if v not in ("", [], None)}


def read_lines(p):
    """Đọc file md và giải mã thực thể HTML (&quot; -> ") ngay từ đầu."""
    text = Path(p).read_text(encoding="utf-8-sig")
    return [html.unescape(line) for line in text.splitlines()]


def unescape_obj(o):
    """Giải mã thực thể HTML cho mọi chuỗi trong JSON (đệ quy)."""
    if isinstance(o, str):
        return html.unescape(o)
    if isinstance(o, list):
        return [unescape_obj(x) for x in o]
    if isinstance(o, dict):
        return {k: unescape_obj(v) for k, v in o.items()}
    return o


def fmt_count(n):
    return f"{n:,}".replace(",", ".")


def has_jp(s):
    return re.search(r"[぀-ヿ一-鿿]", s) is not None


def chunk10(seq):
    """Cắt 10 từ/bài; bài cuối < 5 từ thì gộp vào bài trước."""
    chunks = [list(seq[i:i + 10]) for i in range(0, len(seq), 10)]
    if len(chunks) > 1 and len(chunks[-1]) < 5:
        tail = chunks.pop()
        chunks[-1] = chunks[-1] + tail
    return chunks


def lesson_title(ch):
    return " · ".join(it["w"] for it in ch[:3])


def dump(obj):
    return json.dumps(obj, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


# ---------------------------------------------------------------- egg
def parse_egg(path):
    """Trả về OrderedDict: cấp -> OrderedDict(nhóm tần suất -> [item])."""
    lines = read_lines(path)
    recs = []
    level = None
    group = "Tất cả"
    cur = None
    ex = None
    for line in lines:
        if line.startswith("## "):
            level = line[3:].strip()
            group = "Tất cả"
            cur = None
            ex = None
            continue
        if line.startswith("### "):
            group = re.split(r" \(", line[4:].strip())[0].strip()
            cur = None
            ex = None
            continue
        mh = re.match(r"^#### (\d+)\. (.*)$", line)
        if mh:
            cur = {"level": level, "group": group, "head": mh.group(2).strip(), "examples": []}
            recs.append(cur)
            ex = None
            continue
        if cur is None:
            continue
        if line.startswith("  - "):
            if ex is None:
                continue
            body = line[4:]
            if body.startswith("Cách đọc:"):
                ex["fu"] = body[len("Cách đọc:"):].strip()
            elif body.startswith("Nghĩa:"):
                ex["vi"] = body[len("Nghĩa:"):].strip()
            continue
        mv = re.match(r"^- Ví dụ \d+(?: \[([^\]]*)\])?: (.*)$", line)
        if mv:
            ex = {"ja": mv.group(2).strip()}
            if mv.group(1):
                ex["t"] = mv.group(1).strip()
            cur["examples"].append(ex)
            continue
        mf = re.match(r"^- ([^:]+): ?(.*)$", line)
        if mf:
            ex = None
            k = mf.group(1).strip()
            v = mf.group(2).strip()
            if k == "Trọng âm":
                cur["acc"] = v
            elif k == "Từ loại":
                cur["pos"] = v
            elif k == "Nghĩa":
                cur["m"] = v
            elif k == "Bổ sung":
                cur["add"] = v
            elif k == "Order":
                mn = re.search(r"NoteID: `([^`]+)`", v)
                if mn:
                    cur["uuid"] = mn.group(1)
            # Âm thanh, Tags: bỏ

    uniq_cnt = Counter()
    out = OrderedDict()
    for r in recs:
        uuid = r.get("uuid")
        must(bool(uuid), f"mục egg thiếu NoteID: {r['head']}")
        base = "e:" + uuid
        uniq_cnt[base] += 1
        iid = base if uniq_cnt[base] == 1 else f"{base}-{uniq_cnt[base]}"

        mp = re.match(r"^(.*)（([^（）]*)）\s*$", r["head"])
        if mp:
            w = mp.group(1).strip()
            rd = mp.group(2).strip()
        else:
            w = r["head"].strip()
            rd = w

        parts_m = []
        seen = set()
        for s in r.get("m", "").split(";"):
            s = " ".join(s.split())
            if not s or s.casefold() in seen:
                continue
            seen.add(s.casefold())
            parts_m.append(s)
        m = "; ".join(parts_m)

        exs = []
        for e in r["examples"]:
            exs.append(clean({"ja": e.get("ja"), "fu": e.get("fu"), "vi": e.get("vi"), "t": e.get("t")}))
        it = clean({
            "id": iid, "w": w, "r": rd or w, "m": m,
            "pos": r.get("pos"), "acc": r.get("acc"), "add": r.get("add"),
            "lv": r["level"], "ex": exs,
        })
        if not it.get("m"):
            warn(f"egg m rỗng: {iid} ({w})")
        out.setdefault(r["level"], OrderedDict()).setdefault(r["group"], []).append(it)
    return out


# ---------------------------------------------------------------- khang
def pack_khang(items):
    """Đóng gói theo họ chữ (kj=1 mở họ mới). Trả về list các bài (list item)."""
    fams = []
    cur = None
    for it in items:
        if cur is None or it.get("kj") == 1:
            cur = []
            fams.append(cur)
        cur.append(it)
    lessons = []
    op = []
    for f in fams:
        if len(f) > 14:
            if op:
                lessons.append(op)
                op = []
            chs = chunk10(f)
            lessons.extend(chs[:-1])
            op = list(chs[-1])
        elif not op:
            op = list(f)
        elif len(op) + len(f) <= 14:
            op.extend(f)
        else:
            lessons.append(op)
            op = list(f)
    if op:
        lessons.append(op)
    return lessons


def khang_title(ch):
    kjs = [it["w"] for it in ch if it.get("kj") == 1]
    if kjs:
        return " · ".join(kjs[:4])
    return lesson_title(ch)


def parse_khang(path):
    lines = read_lines(path)
    chaps = OrderedDict()
    cur = None
    seen = set()
    bad = 0
    for line in lines:
        mc = re.match(r"^## Chap-(\d+)\s*$", line)
        if mc:
            cur = f"{int(mc.group(1)):02d}"
            chaps[cur] = []
            continue
        if cur is None or not line.startswith("|"):
            continue
        cells = line.split("|")
        if len(cells) != 8:
            bad += 1
            warn(f"khang dòng lỗi (không đủ 6 cột, {len(cells) - 2} cột): {line[:80]}")
            continue
        stt = cells[1].strip()
        if not stt.isdigit():
            continue  # dòng tiêu đề / dòng ---
        hanzi, hv, rd, mean = (c.strip() for c in cells[2:6])
        suf = ""
        while f"k:{stt}{suf}" in seen:
            suf = "b" if suf == "" else chr(ord(suf) + 1)
        iid = f"k:{stt}{suf}"
        seen.add(iid)
        if not hanzi:
            warn(f"khang {iid}: w rỗng trong nguồn, BỎ dòng")
            REMOVED_KHANG.append(iid)
            continue
        # Nghĩa nằm nhầm cột r: m rỗng, r không có kana, có chữ Latin
        if not mean and not re.search(r"[぀-ヿ]", rd) and re.search(r"[A-Za-z]", rd):
            warn(f"khang {iid}: nghĩa nằm nhầm cột r ('{rd}'), chuyển sang m")
            mean = rd
            rd = hanzi

        pos = ""
        m = mean
        mp = re.match(r"^\(([^()]*)\)\s*(.*)$", mean)
        if mp and len(mp.group(1)) <= 25:
            if mp.group(2).strip():
                pos = mp.group(1).strip()
                m = mp.group(2).strip()
            else:
                warn(f"khang {iid}: nghĩa chỉ có ngoặc, giữ nguyên ({hanzi})")
        kj = 1 if (not re.search(r"[぀-ゟ]", rd) or hanzi.startswith("(")) else None
        it = clean({"id": iid, "w": hanzi, "r": rd or hanzi, "m": m, "hv": hv,
                    "pos": pos, "kj": kj})
        if not it.get("m"):
            REMOVED_KHANG.append(iid)
            continue
        chaps[cur].append(it)
    if bad:
        warn(f"khang: tổng {bad} dòng bảng lỗi")
    print(f"khang: đọc {len(seen)} dòng dữ liệu, {bad} dòng lỗi")
    return chaps


def merge_short(lessons):
    """Gộp bài < 5 từ vào bài kề bên (bài đầu gộp vào bài sau; bài khác chọn bên ít từ hơn)."""
    lessons = [list(l) for l in lessons]
    while len(lessons) > 1:
        idx = next((i for i, l in enumerate(lessons) if len(l) < 5), None)
        if idx is None:
            break
        if idx == 0:
            a, b = 0, 1
        elif idx == len(lessons) - 1:
            a, b = idx - 1, idx
        else:
            a, b = (idx - 1, idx) if len(lessons[idx - 1]) <= len(lessons[idx + 1]) else (idx, idx + 1)
        lessons[a] = lessons[a] + lessons[b]
        del lessons[b]
    return lessons


# ---------------------------------------------------------------- assemble
def assemble(deck, pid, title, level, sections):
    """sections: list (tên nhóm, [(tên bài, [item])], hàm tên chủ điểm(nhóm, k))."""
    units = []
    lesson_no = 0
    unit_no = 0
    items = []
    for gname, lessons, utitle in sections:
        for k, start in enumerate(range(0, len(lessons), 10), 1):
            unit_no += 1
            ulessons = []
            for lt, its in lessons[start:start + 10]:
                lesson_no += 1
                ulessons.append({"id": f"{pid}-{lesson_no:03d}", "title": lt,
                                 "items": [it["id"] for it in its]})
                items.extend(its)
            units.append({"id": f"{pid}-u{unit_no:02d}", "title": utitle(gname, k),
                          "lessons": ulessons})
    return {"format": "polyglot-vocab-part-v1", "deck": deck, "id": pid,
            "title": title, "level": level, "units": units, "items": items}


def part_stats(p):
    n_lessons = sum(len(u["lessons"]) for u in p["units"])
    return {"items": len(p["items"]), "lessons": n_lessons, "units": len(p["units"])}


def check_part(p, global_ids=None, lo=1, hi=14):
    ids = [it["id"] for it in p["items"]]
    must(len(ids) == len(set(ids)), f"id trùng trong phần {p['id']}")
    iset = set(ids)
    lids = set()
    n_lessons = sum(len(u["lessons"]) for u in p["units"])
    for it in p["items"]:
        for k in ("id", "w", "r"):
            must(bool(it.get(k)), f"thiếu {k} ở {it.get('id')} trong {p['id']}")
        if not it.get("m"):
            warn(f"m rỗng (kiểm tra cuối): {it['id']} ({p['id']})")
        if global_ids is not None:
            must(it["id"] not in global_ids, f"id trùng toàn deck: {it['id']}")
            global_ids.add(it["id"])
    for u in p["units"]:
        must(len(u["lessons"]) >= 1, f"chủ điểm rỗng {u['id']}")
        for les in u["lessons"]:
            n = len(les["items"])
            if n_lessons == 1:
                must(1 <= n <= hi, f"bài {les['id']} có {n} từ")
            else:
                must(lo <= n <= hi, f"bài {les['id']} có {n} từ (cần {lo}-{hi})")
            must(les["id"] not in lids, f"trùng mã bài {les['id']}")
            lids.add(les["id"])
            for x in les["items"]:
                must(x in iset, f"bài {les['id']} tham chiếu id lạ {x}")


def main():
    ap = argparse.ArgumentParser(description="Nhập bộ từ vựng vào Polyglot Studio")
    ap.add_argument("--egg", default=str(PARENT / "JLPT_N5_N1_eggrolls_Tieng_Viet.md"))
    ap.add_argument("--khang", default=str(PARENT / "18000_Tu_Vung_Tieng_Nhat_Nguyen_Van_Khang.md"))
    ap.add_argument("--items", default=str(ROOT / "packs" / "ja" / "web" / "vocab_items.json"))
    ap.add_argument("--catalog", default=str(ROOT / "packs" / "ja" / "web" / "catalog.json"))
    ap.add_argument("--out-dir", default=str(ROOT / "packs" / "ja" / "web" / "vocab"))
    ap.add_argument("--bundle", default=str(PARENT / "Polyglot Studio 0.4.0" / "Tu-vung-Polyglot.vocab.json.gz"))
    a = ap.parse_args()

    today = datetime.date.today().isoformat()
    global_ids = set()

    # ---- egg
    egg_raw = parse_egg(a.egg)
    egg_parts = []
    egg_total = 0
    egg_ex_total = 0
    for level, groups in egg_raw.items():
        sections = []
        for gname, its in groups.items():
            lessons = [(lesson_title(ch), ch) for ch in chunk10(its)]
            sections.append((gname, lessons, lambda g, k: f"{g} · {k}"))
        p = assemble("egg", f"egg-{level}", level, level, sections)
        egg_parts.append(p)
        egg_total += len(p["items"])
        egg_ex_total += sum(len(it.get("ex", [])) for it in p["items"])
        must(len(p["items"]) == EGG_EXPECT.get(level, -1),
             f"egg {level}: {len(p['items'])} mục, cần {EGG_EXPECT.get(level)}")
    must(list(egg_raw.keys()) == list(EGG_EXPECT.keys()), f"egg cấp: {list(egg_raw.keys())}")
    must(egg_total == EGG_TOTAL, f"egg tổng {egg_total}, cần {EGG_TOTAL}")
    must(egg_ex_total == EGG_EX_TOTAL, f"egg ví dụ {egg_ex_total}, cần {EGG_EX_TOTAL}")
    for p in egg_parts:
        check_part(p, global_ids)
    print(f"egg: {egg_total} mục, {egg_ex_total} ví dụ")

    # ---- khang
    chaps = parse_khang(a.khang)
    khang_parts = []
    khang_hist = Counter()
    for chap, rows in chaps.items():
        lessons = merge_short(pack_khang(rows))
        for ch in lessons:
            khang_hist[len(ch)] += 1
        lessons = [(khang_title(ch), ch) for ch in lessons]
        sections = [("", lessons, lambda g, k: f"Chủ điểm {k}")]
        khang_parts.append(assemble("khang", f"khang-{chap}", f"Chương {int(chap)}", "", sections))
    khang_total = sum(len(p["items"]) for p in khang_parts)
    expect_khang = KHANG_TOTAL - len(REMOVED_KHANG)
    print(f"khang: đã bỏ {len(REMOVED_KHANG)} mục: {', '.join(REMOVED_KHANG)}")
    must(khang_total == expect_khang,
         f"khang tổng {khang_total}, cần {KHANG_TOTAL} - {len(REMOVED_KHANG)} = {expect_khang}")
    kg_ids = set()
    for p in khang_parts:
        check_part(p, kg_ids, lo=5, hi=24)
    print(f"khang: {khang_total} mục (= {KHANG_TOTAL} - {len(REMOVED_KHANG)} mục bỏ)")
    print("khang: phân bố số từ/bài (kích thước: số bài):")
    print("  " + ", ".join(f"{s}:{c}" for s, c in sorted(khang_hist.items())))

    # ---- sach
    with open(a.items, encoding="utf-8-sig") as f:
        vocab_items = unescape_obj(json.load(f))
    with open(a.catalog, encoding="utf-8-sig") as f:
        books = sorted(unescape_obj(json.load(f))["vocab_books"], key=lambda b: b["sort_order"])
    sach_parts = []
    for book in books:
        bid = book["id"]
        sel = []
        for it in vocab_items:
            for src in it.get("sources", []):
                if src[0] == bid:
                    sel.append((src[1], it))
                    break
        sel.sort(key=lambda x: x[0])
        items = []
        for _, it in sel:
            exs = []
            ext = it.get("extra") or []
            for i in range(0, len(ext) - 1, 2):
                ja, vi = str(ext[i]).strip(), str(ext[i + 1]).strip()
                if ja and vi and has_jp(ja) and not has_jp(vi):
                    exs.append({"ja": ja, "vi": vi})
            rec = clean({
                "id": it["id"], "w": it.get("word", ""),
                "r": it.get("reading") or it.get("word", ""),
                "m": it.get("meaning", ""), "hv": it.get("etymology", ""),
                "note": it.get("usage_note", ""), "syn": it.get("synonyms", ""),
                "ant": it.get("antonyms", ""), "lv": book["level"], "ex": exs,
            })
            if not rec.get("m"):
                warn(f"sách {bid}: m rỗng {rec['id']} ({rec.get('w')})")
            items.append(rec)
        lessons = [(lesson_title(ch), ch) for ch in chunk10(items)]
        sections = [("", lessons, lambda g, k: f"Chủ điểm {k}")]
        sach_parts.append(assemble("sach", f"sach-{bid}", book["name"], book["level"], sections))
    for p in sach_parts:
        check_part(p)
    print(f"sách: {sum(len(p['items']) for p in sach_parts)} mục (có thể trùng giữa các sách)")

    # ---- index + ghi file
    all_parts = egg_parts + khang_parts + sach_parts
    decks = []
    spec = [
        ("egg", f"JLPT N5–N1 · {fmt_count(egg_total)} từ",
         "eggrolls-JLPT10k v3.5 · bản tiếng Việt", "jlpt", egg_parts),
        ("khang", f"{fmt_count(khang_total)} từ · Nguyễn Văn Khang",
         "18000 Từ vựng tiếng Nhật · GS. Nguyễn Văn Khang", "kanji", khang_parts),
        ("sach", "Sách luyện thi", "Mimikara, Tango, Goi Tettei, từ trong 32 đề", "book", sach_parts),
    ]
    for did, title, source, kind, plist in spec:
        entries = []
        for p in plist:
            st = part_stats(p)
            entries.append({"id": p["id"], "title": p["title"], "level": p["level"],
                            "file": p["id"] + ".json", "items": st["items"],
                            "lessons": st["lessons"], "units": st["units"]})
        decks.append({"id": did, "title": title, "source": source, "kind": kind, "parts": entries})
    index = {"format": "polyglot-vocab-v1", "built": today, "decks": decks}

    out = Path(a.out_dir)
    out.mkdir(parents=True, exist_ok=True)
    for old in out.glob("*.json"):
        old.unlink()
    index_bytes = dump(index)
    (out / "index.json").write_bytes(index_bytes)
    sizes = {}
    for p in all_parts:
        b = dump(p)
        (out / (p["id"] + ".json")).write_bytes(b)
        sizes[p["id"]] = len(b)

    bundle = {"format": "polyglot-vocab-bundle-v1", "index": index,
              "parts": {p["id"]: p for p in all_parts}}
    gz = gzip.compress(dump(bundle), compresslevel=9, mtime=0)
    bpath = Path(a.bundle)
    bpath.parent.mkdir(parents=True, exist_ok=True)
    bpath.write_bytes(gz)

    # ---- bảng thống kê
    print()
    print(f"{'phần':<11}{'từ':>8}{'bài':>7}{'chủ điểm':>10}{'file (KB)':>12}")
    for p in all_parts:
        st = part_stats(p)
        print(f"{p['id']:<11}{st['items']:>8}{st['lessons']:>7}{st['units']:>10}"
              f"{sizes[p['id']] / 1024:>12.1f}")
    print(f"index.json: {len(index_bytes) / 1024:.1f} KB")
    print(f"gói gộp .gz: {bpath} = {len(gz) / 1024 / 1024:.2f} MB ({len(gz)} byte)")
    print(f"cảnh báo: {len(WARN)}")

    # ---- mẫu
    print("\n=== MẪU 2 item mỗi deck ===")
    for did in ("egg", "khang", "sach"):
        p = next(x for x in all_parts if x["deck"] == did)
        print(f"--- {did} ({p['id']}) ---")
        print(json.dumps(p["items"][:2], ensure_ascii=False, indent=1))
    print("\nXONG.")


if __name__ == "__main__":
    main()
