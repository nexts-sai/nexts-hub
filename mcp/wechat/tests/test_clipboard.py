import struct
import sys
from pathlib import Path
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from wechat_clipboard import ClipboardLease, encode_file_drop


class FakeClipboard:
    CF_UNICODETEXT, CF_DIB, CF_HDROP = 13, 8, 15

    def __init__(self):
        self.data = {13: "previous", 8: b"bitmap fixture", 15: ("C:\\original.txt",)}
        self.sequence = 1

    def OpenClipboard(self): pass
    def CloseClipboard(self): pass
    def GetClipboardSequenceNumber(self): return self.sequence
    def IsClipboardFormatAvailable(self, key): return key in self.data
    def RegisterClipboardFormat(self, name): return 49152

    def EnumClipboardFormats(self, current):
        keys = list(self.data)
        index = keys.index(current) + 1 if current else 0
        return keys[index] if index < len(keys) else 0

    def GetClipboardData(self, key):
        value = self.data[key]
        if key == self.CF_HDROP and isinstance(value, bytes):
            return tuple(value[20:].decode("utf-16le").rstrip("\0").split("\0"))
        return value

    def EmptyClipboard(self):
        self.data = {}
        self.sequence += 1

    def SetClipboardData(self, key, value):
        self.data[key] = value
        self.sequence += 1


class ClipboardTests(unittest.TestCase):
    def test_unicode_file_payload_uses_dropfiles_instead_of_plain_text(self):
        paths = ["C:\\图片 中文.png", "D:\\a b.txt"]
        payload = encode_file_drop(paths)
        self.assertEqual(struct.unpack("<IiiII", payload[:20]), (20, 0, 0, 0, 1))
        self.assertEqual(payload[20:].decode("utf-16le"), "\0".join(paths) + "\0\0")
        with self.assertRaises(ValueError): encode_file_drop(["C:\\bad\0file"])

    def test_file_clipboard_restores_text_images_and_files(self):
        clipboard = FakeClipboard()
        lease = ClipboardLease(clipboard)
        lease.set_files(["C:\\new.png"])
        self.assertEqual(clipboard.GetClipboardData(15), ("C:\\new.png",))
        self.assertNotIn(13, clipboard.data)
        self.assertEqual(clipboard.data[49152], struct.pack("<I", 1))
        lease.restore()
        self.assertEqual(clipboard.data[13], "previous")
        self.assertEqual(clipboard.data[8], b"bitmap fixture")
        self.assertEqual(clipboard.GetClipboardData(15), ("C:\\original.txt",))

    def test_new_user_clipboard_content_is_not_overwritten(self):
        clipboard = FakeClipboard()
        lease = ClipboardLease(clipboard)
        lease.set_text("search name")
        clipboard.EmptyClipboard()
        clipboard.SetClipboardData(13, "new user content")
        lease.restore()
        self.assertEqual(clipboard.data, {13: "new user content"})
