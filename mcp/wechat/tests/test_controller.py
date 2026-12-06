"""Controller regressions with all desktop APIs replaced by mocks."""
import importlib.util
import logging
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock, patch


class ControllerTests(unittest.TestCase):
    def setUp(self):
        names = ["psutil", "pyautogui", "win32api", "win32con", "win32gui", "win32clipboard", "win32process"]
        self.modules = {name: Mock() for name in names}
        self.modules["psutil"].Error = RuntimeError
        spec = importlib.util.spec_from_file_location("wechat_controller_fake_desktop", Path(__file__).resolve().parents[1] / "wechat_controller.py")
        self.module = importlib.util.module_from_spec(spec)
        with patch.dict(sys.modules, self.modules):
            spec.loader.exec_module(self.module)
        self.controller = self.module.WeChatController.__new__(self.module.WeChatController)
        self.controller.logger = logging.getLogger("test.fake_wechat")
        self.controller._find_wechat_window = Mock(return_value=123)
        self.controller._paste_text_via_clipboard = Mock(return_value="previous")
        self.controller._restore_clipboard = Mock()

    def test_version_comes_from_the_main_windows_process(self):
        self.modules["win32process"].GetWindowThreadProcessId.return_value = (0, 42)
        self.modules["win32api"].GetFileVersionInfo.return_value = {
            "FileVersionMS": (4 << 16) | 2, "FileVersionLS": (1 << 16) | 11}
        self.assertEqual(self.controller._detect_wechat_version(), "4.2.1.11")
        self.modules["psutil"].Process.assert_called_once_with(42)
        self.assertTrue(self.controller.is_nt_version)

    def test_search_popup_is_failure_not_permission_to_type_a_message(self):
        self.modules["win32gui"].GetForegroundWindow.side_effect = [123, 999]
        with patch.object(self.module.time, "sleep"):
            self.assertFalse(self.controller._search_contact_nt("文件传输助手"))
        self.controller._restore_clipboard.assert_called_once_with("previous")

    def test_focus_loss_before_paste_does_not_submit_text(self):
        self.modules["win32gui"].GetForegroundWindow.side_effect = [123, 999]
        self.controller._find_and_click_input_box = Mock(return_value=True)
        self.assertFalse(self.controller._send_text_nt("hello"))
        self.controller._paste_text_via_clipboard.assert_not_called()
        self.modules["pyautogui"].press.assert_not_called()


if __name__ == "__main__":
    unittest.main()
