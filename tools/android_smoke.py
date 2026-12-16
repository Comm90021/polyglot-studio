"""Check first launch of the actual signed APK on a fresh offline Android emulator."""
from pathlib import Path
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET

PACKAGE = "com.comm90021.polyglotstudio"
SHOTS = Path("smoke")
SHOTS.mkdir(exist_ok=True)


def adb(*args, timeout=60):
    return subprocess.check_output(["adb", *args], timeout=timeout)


def screenshot(name):
    (SHOTS / (name + ".png")).write_bytes(adb("exec-out", "screencap", "-p"))


def screen():
    adb("shell", "uiautomator", "dump", "/sdcard/ui.xml", timeout=18)
    tree = ET.fromstring(adb("exec-out", "cat", "/sdcard/ui.xml"))
    return [(e.get("text") or e.get("content-desc", ""), e.get("bounds", "")) for e in tree.iter("node")]


def wait_for(word, name, seconds=45):
    deadline = time.monotonic() + seconds
    nodes = []
    while time.monotonic() < deadline:
        try:
            nodes = screen()
        except (ET.ParseError, subprocess.SubprocessError):
            time.sleep(1)
            continue
        if any(word in t for t, _ in nodes):
            screenshot(name)
            print(f"{name}: found {word}", flush=True)
            return nodes
        time.sleep(2)
    screenshot(name + "-timeout")
    print("Visible labels", [t[:70] for t, _ in nodes if t][:28])
    raise RuntimeError("Did not find " + word)


def tap(nodes, word):
    choices = [(t, b) for t, b in nodes if word in t and b]
    text, bounds = min(choices, key=lambda pair: len(pair[0]))
    x1, y1, x2, y2 = map(int, re.findall(r"-?\d+", bounds))
    adb("shell", "input", "tap", str((x1+x2)//2), str((y1+y2)//2))
    time.sleep(1)


try:
    adb("shell", "svc", "wifi", "disable")
    adb("shell", "svc", "data", "disable")
    print(adb("install", "-r", sys.argv[1], timeout=300).decode(), flush=True)
    adb("shell", "am", "start", "-W", "-n", PACKAGE + "/.MainActivity", timeout=80)
    home = wait_for("Nhiệm vụ ngày", "01-today", 60)
    for title in ("Hôm nay", "Từ vựng", "Ngữ pháp", "Luyện đề", "Thêm"):
        assert any(title in t for t, _ in home), title
    # The four daily activities now follow the vocabulary hub.
    for _ in range(5):
        if all(any(title in t for t, _ in home) for title in ("Đọc hiểu", "Luyện nghe", "Kaiwa", "Ôn từ")):
            break
        adb("shell", "input", "swipe", "540", "1740", "540", "1060", "450")
        time.sleep(1)
        home = screen()
    for title in ("Đọc hiểu", "Luyện nghe", "Kaiwa", "Ôn từ"):
        assert any(title in t for t, _ in home), title
    tap(home, "Thêm")
    drawer = wait_for("Kho học liệu", "01-drawer")
    tap(drawer, "Kho học liệu")
    shelf = wait_for("Ngữ pháp N5", "02-library")
    tap(shelf, "Ngữ pháp N5")
    grammar = wait_for("Tất cả", "03-grammar")
    labels = [(text, bounds) for text, bounds in grammar if text == "Tất cả"]
    if labels:
        tap([min(labels, key=lambda it: int(re.findall(r"\d+", it[1])[1]))], "Tất cả")
    else:
        tap(grammar, "Tất cả")
    wait_for("842", "04-all")
    print("Fresh offline installation: four daily tasks and 842 grammar cards. No import.")
finally:
    try:
        screenshot("last")
        (SHOTS / "device.log").write_bytes(adb("logcat", "-d", "-t", "700"))
    except subprocess.SubprocessError:
        pass
