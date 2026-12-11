"""Controller regressions with all desktop APIs replaced by mocks."""
import importlib.util
import logging
from pathlib import Path
import sys
import unittest
from unittest.mock import Mock, patch, call

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))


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
        focus = patch.object(self.module.wechat_composer, "focus_editor")
        self.focus_editor = focus.start()
        self.addCleanup(focus.stop)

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
            self.assertFalse(self.controller._search_contact_nt("文件传输助手", 123))
        self.controller._restore_clipboard.assert_called_once_with("previous")

    def test_focus_loss_before_paste_does_not_submit_text(self):
        self.focus_editor.side_effect = self.module.wechat_composer.ComposerUnavailable("wechat_not_focused")
        result = self.controller._send_text_nt("contact", "hello", 123)
        self.assertEqual(result, {"ok": False, "stage": "focus_input", "reason": "wechat_not_focused"})
        self.controller._paste_text_via_clipboard.assert_not_called()
        self.modules["pyautogui"].press.assert_not_called()

    def test_text_pastes_into_the_focused_editor_and_submits_once(self):
        del self.controller._paste_text_via_clipboard
        with patch.object(self.module, "ClipboardLease") as lease, patch.object(self.module.time, "sleep"):
            result = self.controller._send_text_nt("contact", "hello", 123)
        self.assertTrue(result["ok"])
        lease.return_value.set_text.assert_called_once_with("hello")
        self.assertEqual(self.modules["pyautogui"].hotkey.call_args_list, [call("ctrl", "a"), call("ctrl", "v")])
        self.modules["pyautogui"].press.assert_called_once_with("enter")
        self.modules["pyautogui"].click.assert_not_called()
        self.controller._restore_clipboard.assert_called_once_with(lease.return_value)

    def test_focus_lost_after_paste_leaves_the_draft_unsubmitted(self):
        self.focus_editor.return_value.focused.return_value = False
        result = self.controller._send_text_nt("contact", "hello", 123)
        self.assertEqual(result["reason"], "focus_changed_before_submit")
        self.modules["pyautogui"].press.assert_not_called()
        self.controller._restore_clipboard.assert_called_once_with("previous")

    def test_focus_lost_before_ctrl_v_restores_clipboard_without_pasting(self):
        del self.controller._paste_text_via_clipboard
        self.focus_editor.return_value.focused.side_effect = [True, False]
        with patch.object(self.module, "ClipboardLease") as lease:
            result = self.controller._send_text_nt("contact", "hello", 123)
        self.assertEqual(result["reason"], "focus_changed_before_paste")
        self.controller._restore_clipboard.assert_any_call(lease.return_value)
        self.assertNotIn(call("ctrl", "v"), self.modules["pyautogui"].hotkey.call_args_list)
        self.modules["pyautogui"].press.assert_not_called()

    def test_file_transfer_search_selects_functions_without_pressing_enter(self):
        self.modules["win32gui"].GetForegroundWindow.return_value = 123
        self.controller._select_file_transfer_function = Mock(return_value=True)
        with patch.object(self.module.time, "sleep"):
            self.assertTrue(self.controller._search_contact_nt("文件传输助手", 123))
        self.controller._select_file_transfer_function.assert_called_once_with(123)
        self.assertNotIn(call("enter"), self.modules["pyautogui"].press.call_args_list)

    def test_unknown_function_result_does_not_click(self):
        self.modules["win32gui"].GetForegroundWindow.return_value = 123
        with patch.object(self.module.wechat_ui, "read_window", return_value={"width": 500, "height": 500, "lines": []}):
            self.assertFalse(self.controller._select_file_transfer_function(123))
        self.modules["pyautogui"].click.assert_not_called()

    def test_ordinary_contact_search_still_uses_enter(self):
        self.modules["win32gui"].GetForegroundWindow.return_value = 123
        with patch.object(self.module.time, "sleep"):
            self.assertTrue(self.controller._search_contact_nt("safran", 123))
        self.assertIn(call("enter"), self.modules["pyautogui"].press.call_args_list)

    def prepare_file_send(self):
        self.modules["win32gui"].GetForegroundWindow.return_value = 123
        self.controller._input_is_empty = Mock(return_value=True)
        self.controller._is_owned_wechat_window = Mock(return_value=True)
        self.controller._click_ocr_result = Mock(return_value=True)

    def test_files_use_one_paste_and_one_recipient_checked_confirmation(self):
        self.prepare_file_send()
        with patch.object(self.module, "ClipboardLease") as lease, patch.object(self.module.time, "sleep"), \
                patch.object(self.module.wechat_ui, "read_window", return_value={"fixture": True}), \
                patch.object(self.module.wechat_ui, "find_attachment_send_button", return_value={"button": True}) as find:
            result = self.controller._send_files_nt("safran", ["C:\\图片.png"], 123)
        self.assertTrue(result["ok"])
        lease.return_value.set_files.assert_called_once_with(["C:\\图片.png"])
        find.assert_called_once_with({"fixture": True}, "safran")
        self.modules["pyautogui"].hotkey.assert_called_once_with("ctrl", "v")
        self.modules["pyautogui"].press.assert_not_called()
        self.controller._click_ocr_result.assert_called_once()
        self.controller._restore_clipboard.assert_called_once_with(lease.return_value)

    def test_files_leave_unknown_preview_for_manual_inspection(self):
        self.prepare_file_send()
        with patch.object(self.module, "ClipboardLease"), patch.object(self.module.time, "sleep"), \
                patch.object(self.module.wechat_ui, "read_window", return_value={}), \
                patch.object(self.module.wechat_ui, "find_attachment_send_button", return_value=None):
            result = self.controller._send_files_nt("safran", ["C:\\test.txt"], 123)
        self.assertFalse(result["ok"])
        self.assertTrue(result["draft_left_open"])
        self.assertFalse(result["submission_attempted"])
        self.controller._click_ocr_result.assert_not_called()

    def test_files_stop_if_another_app_gets_focus_after_paste(self):
        self.prepare_file_send()
        self.controller._is_owned_wechat_window.return_value = False
        with patch.object(self.module, "ClipboardLease"), patch.object(self.module.time, "sleep"), \
                patch.object(self.module.wechat_ui, "read_window") as read:
            result = self.controller._send_files_nt("safran", ["C:\\test.txt"], 123)
        self.assertFalse(result["ok"])
        self.assertEqual(result["reason"], "focus_changed_after_paste")
        read.assert_not_called()
        self.controller._click_ocr_result.assert_not_called()

    def test_existing_draft_is_not_replaced_or_sent(self):
        self.prepare_file_send()
        self.controller._input_is_empty.return_value = False
        with patch.object(self.module, "ClipboardLease") as lease:
            result = self.controller._send_files_nt("safran", ["C:\\test.txt"], 123)
        self.assertFalse(result["ok"])
        lease.return_value.set_files.assert_not_called()
        self.modules["pyautogui"].hotkey.assert_not_called()


if __name__ == "__main__":
    unittest.main()
