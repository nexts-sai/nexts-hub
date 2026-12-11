"""Local Windows OCR and conservative selectors for WeChat's rendered UI."""
import base64
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile


def normalized(text):
    return re.sub(r"\s+", "", text).casefold()


FILE_TRANSFER_NAMES = frozenset(map(normalized, (
    "文件传输助手", "File Transfer", "File Transfer Assistant", "File Transfer Helper",
)))
FEATURE_HEADERS = frozenset(map(normalized, ("功能", "Functions", "Features")))
SECTION_HEADERS = FEATURE_HEADERS | frozenset(map(normalized, (
    "收藏", "联系人", "群聊", "聊天记录", "搜索网络结果", "公众号", "小程序",
    "Favorites", "Contacts", "Groups", "Chat History", "Search the web",
)))


def is_file_transfer(name):
    return normalized(name) in FILE_TRANSFER_NAMES


def find_file_transfer_function(snapshot):
    """Match an exact result below Functions, bounded by the next section."""
    lines = snapshot["lines"]
    matches = []
    for header in lines:
        if normalized(header["text"]) not in FEATURE_HEADERS or header["left"] > snapshot["width"] * 0.45:
            continue
        row_height = max(10, header["bottom"] - header["top"])
        same_column = lambda item: abs(item["left"] - header["left"]) <= row_height * 6
        following = [item["top"] for item in lines if item["top"] > header["bottom"]
                     and same_column(item) and normalized(item["text"]) in SECTION_HEADERS]
        section_end = min(min(following, default=snapshot["height"]), header["bottom"] + row_height * 8)
        matches.extend(item for item in lines if is_file_transfer(item["text"])
                       and same_column(item) and header["bottom"] < item["top"] < section_end)
    return matches[0] if len(matches) == 1 else None


def file_transfer_chat_visible(snapshot, result_left):
    # Search must be dismissed, and the opened chat heading must be to its right.
    if any(normalized(line["text"]) in FEATURE_HEADERS for line in snapshot["lines"]
           if line["left"] < snapshot["width"] * 0.45):
        return False
    return any(is_file_transfer(line["text"]) and line["left"] > result_left
               and line["top"] < snapshot["height"] * 0.2
               for line in snapshot["lines"])


def chat_heading_matches(snapshot, contact, editor_screen_left):
    """Match a heading aligned with the chat pane, excluding the search/sidebar."""
    names = FILE_TRANSFER_NAMES if is_file_transfer(contact) else {normalized(contact)}
    left = (editor_screen_left - snapshot["bounds"][0]) * snapshot["scale"]
    for line in sorted(snapshot["lines"], key=lambda item: item["top"]):
        height = max(1, line["bottom"] - line["top"])
        if line["top"] > min(snapshot["height"] * 0.15, height * 6) or abs(line["left"] - left) > height * 2:
            continue
        text = normalized(line["text"])
        return text in names or re.sub(r"[（(]\d+[)）]$", "", text) in names
    return False


def find_attachment_send_button(snapshot, contact):
    """Require a recipient-labelled confirmation with both Send and Cancel."""
    target = normalized(contact)
    names = FILE_TRANSFER_NAMES if is_file_transfer(contact) else {target}
    texts = {normalized(line["text"]).replace("：", ":") for line in snapshot["lines"]}
    recipients = {prefix + name for name in names for prefix in ("", "发送给", "发送给:", "sendto", "sendto:")}
    if not texts.intersection(recipients) or not texts.intersection({"取消", "cancel", "取消(c)", "cancel(c)"}):
        return None
    buttons = [line for line in snapshot["lines"]
               if normalized(line["text"]) in {"发送", "send", "发送(s)", "send(s)"}
               and line["top"] > snapshot["height"] * 0.5]
    return buttons[0] if len(buttons) == 1 else None


def recognize_image(path):
    # Use the OS OCR engine locally; no screenshot or message is uploaded.
    script = Path(__file__).with_name("wechat_ocr.ps1").read_text(encoding="utf-8")
    encoded = base64.b64encode(script.encode("utf-16le")).decode("ascii")
    powershell = Path(os.environ["SystemRoot"]) / "System32/WindowsPowerShell/v1.0/powershell.exe"
    result = subprocess.run(
        [str(powershell), "-NoProfile", "-NonInteractive", "-EncodedCommand", encoded],
        env={**os.environ, "NEXTS_WECHAT_OCR_IMAGE": str(Path(path).resolve())},
        capture_output=True, text=True, encoding="utf-8", timeout=12,
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    if result.returncode:
        raise RuntimeError("Windows OCR could not read the WeChat window. Check installed OCR language support.")
    return json.loads(result.stdout.lstrip("\ufeff"))


def read_window(hwnd):
    import win32con
    import win32gui
    import win32ui

    bounds = win32gui.GetWindowRect(hwnd)
    left, top, right, bottom = bounds
    width, height = right - left, bottom - top
    if width <= 0 or height <= 0:
        raise RuntimeError("WeChat window has no visible area")
    scale = min(1.0, 2000 / max(width, height))
    target_width, target_height = round(width * scale), round(height * scale)
    screen_handle = win32gui.GetDC(0)
    screen = win32ui.CreateDCFromHandle(screen_handle)
    memory = screen.CreateCompatibleDC()
    bitmap = win32ui.CreateBitmap()
    bitmap.CreateCompatibleBitmap(screen, target_width, target_height)
    previous = memory.SelectObject(bitmap)
    try:
        memory.StretchBlt((0, 0), (target_width, target_height), screen, (left, top),
                          (width, height), win32con.SRCCOPY)
        with tempfile.TemporaryDirectory(prefix="nexts-wechat-ocr-") as directory:
            path = Path(directory) / "window.bmp"
            bitmap.SaveBitmapFile(memory, str(path))
            result = recognize_image(path)
    finally:
        memory.SelectObject(previous)
        win32gui.DeleteObject(bitmap.GetHandle())
        memory.DeleteDC()
        screen.DeleteDC()
        win32gui.ReleaseDC(0, screen_handle)
    result.update(hwnd=hwnd, bounds=bounds, scale=result["width"] / width)
    return result


def screen_point(snapshot, line):
    return (round(snapshot["bounds"][0] + (line["left"] + line["right"]) / (2 * snapshot["scale"])),
            round(snapshot["bounds"][1] + (line["top"] + line["bottom"]) / (2 * snapshot["scale"])))
