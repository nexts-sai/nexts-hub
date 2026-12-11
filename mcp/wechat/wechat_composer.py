"""Locate the outlined WeChat composer and its toolbar in a window snapshot."""
from contextlib import contextmanager
import ctypes
from ctypes import wintypes
from dataclasses import dataclass
from itertools import groupby
import time

from PIL import ImageChops, ImageFilter, ImageGrab

import wechat_ui


def _bands(projection):
    """Return half-open runs of nonzero pixels in a row or column projection."""
    offset = 0
    for present, group in groupby(projection, bool):
        end = offset + sum(1 for _ in group)
        if present:
            yield offset, end
        offset = end


def _horizontal_borders(edges):
    width, height = edges.size
    pixels = edges.tobytes()
    probe = width * 3 // 4
    borders = []
    for y in range(2, height - 2):
        row = pixels[y * width:(y + 1) * width]
        if not row[probe]:
            continue
        left = row.rfind(b"\0", 0, probe) + 1
        right = row.find(b"\0", probe)
        if right < 0:
            right = width
        if right - left < width * 0.3 or right < width * 0.87:
            continue
        if borders and y == borders[-1][1] and abs(left - borders[-1][2]) <= width * 0.025:
            top, _, old_left, old_right = borders[-1]
            borders[-1] = top, y + 1, min(left, old_left), max(right, old_right)
        else:
            borders.append((y, y + 1, left, right))
    return borders


def _editor_above_toolbar(edges, left, top, right, bottom):
    width, height = right - left, bottom - top
    inset = max(3, round(min(width * 0.015, height * 0.08)))
    if height < 3 * inset or width < 6 * inset:
        return None
    inside = edges.crop((left + inset, top + inset, right - inset, bottom - inset))
    iw, ih = inside.size
    side_margin = max(2, round(width * 0.02))
    icons = inside.crop((side_margin, 0, iw // 2, ih))
    for start, end in reversed(list(_bands(icons.getprojection()[1]))):
        if start < ih * 0.4 or end - start < 3:
            continue
        icon_columns = icons.crop((0, start, icons.width, end)).getprojection()[0]
        action = inside.crop((iw * 3 // 4, start, iw - side_margin, end))
        if len(list(_bands(icon_columns))) >= 3 and action.getbbox():
            return left + inset, top + inset, right - inset, top + inset + start
    return None


def editor_bounds(image):
    """Find matching upper/lower outlines enclosing a row of tools and a send action."""
    width, height = image.size
    gray = image.convert("L")
    contrast = ImageChops.subtract(gray.filter(ImageFilter.MaxFilter(5)), gray.filter(ImageFilter.MinFilter(5)))
    edges = contrast.point(lambda n: 255 if n >= 9 else 0)
    borders = _horizontal_borders(edges)
    for index in range(len(borders) - 1, 0, -1):
        bottom, _, left, right = borders[index]
        if bottom < height * 0.84:
            break
        for _, top, x0, x1 in reversed(borders[:index]):
            if abs(x0 - left) + abs(x1 - right) > (right - left) * 0.055:
                continue
            if top < height * 0.1 and bottom - top > width * 0.4:
                continue  # Exclude the outline of the whole application window.
            editor = _editor_above_toolbar(edges, max(x0, left), top, min(x1, right), bottom)
            if editor:
                return editor
    return None


def _caret_shape(box):
    if not box:
        return False
    left, top, right, bottom = box
    return bottom - top >= max(5, (right - left) * 4)


def has_colored_caret(editor):
    red, green, blue = editor.convert("RGB").split()
    accent = ImageChops.darker(ImageChops.subtract(green, red), ImageChops.subtract(green, blue))
    return _caret_shape(accent.point(lambda n: 255 if n > 45 else 0).getbbox())


def caret_blinked(before, after):
    if before.size != after.size:
        return False
    changed = ImageChops.difference(before, after).convert("L").point(lambda n: 255 if n > 20 else 0)
    return _caret_shape(changed.getbbox())


class ComposerUnavailable(Exception):
    """The desktop no longer identifies the requested editable target."""


@contextmanager
def physical_pixels():
    # A managed Python worker can move between monitors with different DPIs.
    # Match ImageGrab's physical desktop coordinates for Win32 and mouse input.
    set_context = ctypes.windll.user32.SetThreadDpiAwarenessContext
    set_context.argtypes = [ctypes.c_void_p]
    set_context.restype = ctypes.c_void_p
    previous = set_context(-4)  # DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2
    if not previous:
        raise ComposerUnavailable("window_dpi_context_unavailable")
    try:
        yield
    finally:
        set_context(previous)


def _grab(bounds):
    try:
        return ImageGrab.grab(bbox=bounds, include_layered_windows=True, all_screens=True)
    except OSError as exc:
        raise ComposerUnavailable("composer_capture_unavailable") from exc


class _GuiThreadInfo(ctypes.Structure):
    _fields_ = [
        ("cbSize", wintypes.DWORD), ("flags", wintypes.DWORD),
        ("hwndActive", wintypes.HWND), ("hwndFocus", wintypes.HWND),
        ("hwndCapture", wintypes.HWND), ("hwndMenuOwner", wintypes.HWND),
        ("hwndMoveSize", wintypes.HWND), ("hwndCaret", wintypes.HWND), ("rcCaret", wintypes.RECT),
    ]


@dataclass(frozen=True)
class EditorTarget:
    hwnd: int
    window: tuple
    area: tuple  # physical screen coordinates of the typing area, excluding the toolbar

    def point(self):
        left, top, right, bottom = self.area
        return (left + right) // 2, (top + bottom) // 2

    def current(self):
        import win32gui
        if win32gui.GetForegroundWindow() != self.hwnd or win32gui.GetWindowRect(self.hwnd) != self.window:
            return False
        hit = win32gui.WindowFromPoint(self.point())
        return hit == self.hwnd or bool(hit and win32gui.IsChild(self.hwnd, hit))

    def native_caret_inside(self):
        import win32gui
        import win32process
        info = _GuiThreadInfo()
        info.cbSize = ctypes.sizeof(info)
        thread, _ = win32process.GetWindowThreadProcessId(self.hwnd)
        if not ctypes.windll.user32.GetGUIThreadInfo(thread, ctypes.byref(info)) or not info.hwndCaret:
            return False
        if not info.hwndFocus or (info.hwndFocus != self.hwnd and not win32gui.IsChild(self.hwnd, info.hwndFocus)):
            return False
        if info.hwndFocus != info.hwndCaret and not win32gui.IsChild(info.hwndFocus, info.hwndCaret):
            return False
        x, y = win32gui.ClientToScreen(info.hwndCaret, (info.rcCaret.left, (info.rcCaret.top + info.rcCaret.bottom) // 2))
        left, top, right, bottom = self.area
        return left <= x < right and top <= y < bottom

    def focused(self, first=None):
        if not self.current():
            return False
        if self.native_caret_inside():
            return self.current()
        first = _grab(self.area) if first is None else first
        if has_colored_caret(first):
            return self.current()
        # A monochrome caret can be dark or in its invisible blink phase.
        interval = ctypes.windll.user32.GetCaretBlinkTime()
        time.sleep(min(max(interval, 100), 650) / 1000)
        if not self.current():
            return False
        second = _grab(self.area)
        return self.current() and (has_colored_caret(second) or caret_blinked(first, second))


def locate_editor(hwnd):
    import win32gui
    if win32gui.GetForegroundWindow() != hwnd:
        raise ComposerUnavailable("wechat_not_focused")
    window = win32gui.GetWindowRect(hwnd)
    image = _grab(window)
    box = editor_bounds(image)
    if box is None:
        raise ComposerUnavailable("composer_not_found")
    x, y = window[:2]
    left, top, right, bottom = box
    target = EditorTarget(hwnd, window, (left + x, top + y, right + x, bottom + y))
    if not target.current():
        raise ComposerUnavailable("composer_window_changed")
    return target, image.crop(box)


def focus_editor(hwnd, contact, click):
    target, first = locate_editor(hwnd)
    if target.focused(first):
        return target
    # An unresolved search can still show the previous chat behind its results.
    # Before moving focus, identify the recipient in the actual chat heading.
    try:
        snapshot = wechat_ui.read_window(hwnd)
    except Exception as exc:
        raise ComposerUnavailable("chat_heading_unavailable") from exc
    if not wechat_ui.chat_heading_matches(snapshot, contact, target.area[0]):
        raise ComposerUnavailable("chat_heading_not_confirmed")
    latest, first = locate_editor(hwnd)
    if latest != target:
        raise ComposerUnavailable("composer_layout_changed")
    if not has_colored_caret(first):
        if not target.current():
            raise ComposerUnavailable("composer_window_changed")
        click(*target.point())
    if not target.focused():
        raise ComposerUnavailable("composer_focus_unconfirmed")
    return target
