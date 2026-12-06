"""Native file clipboard payloads and temporary clipboard ownership."""
from pathlib import Path
import struct
import time

MAX_FILES = 9


def validate_file_paths(value):
    if not isinstance(value, list) or not 1 <= len(value) <= MAX_FILES:
        raise ValueError(f"file_paths must contain between 1 and {MAX_FILES} local file paths")
    paths = []
    for item in value:
        if not isinstance(item, str) or not item or "\0" in item:
            raise ValueError("Each file path must be a nonempty string without NUL characters")
        path = Path(item)
        if not path.is_absolute() or item.startswith(("\\\\", "//")):
            raise ValueError("Use absolute local file paths, not URLs, relative paths, or network shares")
        try:
            path = path.resolve(strict=True)
        except (OSError, RuntimeError) as exc:
            raise ValueError(f"File is unavailable: {item}") from exc
        if not path.is_file() or str(path).startswith(("\\\\", "//")):
            raise ValueError(f"Not a local file: {item}")
        name = str(path)
        if name.casefold() in {existing.casefold() for existing in paths}:
            raise ValueError("file_paths must not contain duplicate files")
        paths.append(name)
    return paths


def encode_file_drop(paths):
    if not paths or any(not isinstance(path, str) or not path or "\0" in path for path in paths):
        raise ValueError("Invalid file clipboard paths")
    # DROPFILES: 20-byte header, Unicode file names, double NUL termination.
    return struct.pack("<IiiII", 20, 0, 0, 0, 1) + ("\0".join(paths) + "\0\0").encode("utf-16le")


class ClipboardLease:
    def __init__(self, clipboard=None):
        if clipboard is None:
            import win32clipboard as clipboard
        self.clipboard = clipboard
        self.original = []
        self.sequence = None

    def _open(self):
        for attempt in range(10):
            try:
                self.clipboard.OpenClipboard()
                return
            except Exception:
                if attempt == 9:
                    raise
                time.sleep(0.05)

    def _snapshot(self):
        formats = []
        current = 0
        while True:
            current = self.clipboard.EnumClipboardFormats(current)
            if not current or current in formats:
                break
            formats.append(current)
        # Windows can synthesize DIB data for a bitmap that is exposed as a handle.
        for extra in (self.clipboard.CF_UNICODETEXT, self.clipboard.CF_DIB, self.clipboard.CF_HDROP):
            if extra not in formats and self.clipboard.IsClipboardFormatAvailable(extra):
                formats.append(extra)
        saved = []
        for format_id in formats:
            try:
                data = self.clipboard.GetClipboardData(format_id)
                if format_id == self.clipboard.CF_HDROP:
                    data = encode_file_drop(data)
                if isinstance(data, (str, bytes)):
                    saved.append((format_id, data))
            except Exception:
                continue
        return saved

    def replace(self, formats):
        self._open()
        try:
            self.original = self._snapshot()
            self.clipboard.EmptyClipboard()
            try:
                for format_id, data in formats:
                    self.clipboard.SetClipboardData(format_id, data)
            except Exception:
                self.clipboard.EmptyClipboard()
                for format_id, data in self.original:
                    self.clipboard.SetClipboardData(format_id, data)
                raise
            self.sequence = self.clipboard.GetClipboardSequenceNumber()
        finally:
            self.clipboard.CloseClipboard()

    def set_text(self, text):
        self.replace([(self.clipboard.CF_UNICODETEXT, text)])

    def set_files(self, paths):
        effect = self.clipboard.RegisterClipboardFormat("Preferred DropEffect")
        self.replace([(self.clipboard.CF_HDROP, encode_file_drop(paths)), (effect, struct.pack("<I", 1))])

    def restore(self):
        if self.sequence is None:
            return
        self._open()
        try:
            # Do not overwrite something the user copied while WeChat was busy.
            if self.clipboard.GetClipboardSequenceNumber() != self.sequence:
                return
            self.clipboard.EmptyClipboard()
            for format_id, data in self.original:
                self.clipboard.SetClipboardData(format_id, data)
        finally:
            self.sequence = None
            self.clipboard.CloseClipboard()
