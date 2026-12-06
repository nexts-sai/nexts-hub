import sys
from pathlib import Path
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from wechat_ui import find_attachment_send_button, find_file_transfer_function


def line(text, left, top, right=230, bottom=None):
    return {"text": text, "left": left, "top": top, "right": right, "bottom": bottom or top + 20}


class SelectorTests(unittest.TestCase):
    def test_function_result_wins_over_web_suggestion_and_favorites(self):
        function = line("文 件 传 输 助 手", 84, 314)
        snapshot = {"width": 780, "height": 1000, "lines": [
            line("搜索网络结果", 40, 65), line("文件传输助手", 80, 96),
            line("功 能", 40, 267), function, line("收 藏", 40, 370),
            line("文件传输助手", 84, 440),
        ]}
        self.assertEqual(find_file_transfer_function(snapshot), function)

    def test_web_only_or_ambiguous_results_are_not_selected(self):
        snapshot = {"width": 600, "height": 900, "lines": [line("文件传输助手", 80, 100)]}
        self.assertIsNone(find_file_transfer_function(snapshot))
        snapshot["lines"] = [line("功能", 40, 70), line("文件传输助手", 80, 110), line("文件传输助手", 80, 150)]
        self.assertIsNone(find_file_transfer_function(snapshot))

    def test_attachment_send_requires_exact_recipient_and_confirmation_controls(self):
        send = line("发送", 250, 350)
        snapshot = {"width": 400, "height": 400, "lines": [line("发送给：safran", 30, 20), line("取消", 100, 350), send]}
        self.assertEqual(find_attachment_send_button(snapshot, "safran"), send)
        self.assertIsNone(find_attachment_send_button(snapshot, "another contact"))
        snapshot["lines"].pop(1)
        self.assertIsNone(find_attachment_send_button(snapshot, "safran"))
