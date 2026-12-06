#!/usr/bin/env python3
"""
微信控制器
处理微信自动化发送消息功能。
仅支持 NT 架构（WeChat 4.0+）；低于 4.0 的版本直接跳过。
"""

import asyncio
import logging
import time
from typing import Any, Dict, Optional

import psutil
import pyautogui
import win32api
import win32con
import win32gui
import win32clipboard
import win32process
from wechat_clipboard import ClipboardLease, validate_file_paths
import wechat_ui

class WeChatController:
    """微信自动化操作控制器（仅 NT 版本）。"""

    def __init__(self):
        # 设置日志级别为DEBUG
        logging.basicConfig(level=logging.DEBUG, format='%(asctime)s - %(name)s - %(levelname)s - %(message)s')
        self.logger = logging.getLogger(__name__)
        self.logger.setLevel(logging.DEBUG)

        pyautogui.FAILSAFE = True
        pyautogui.PAUSE = 0.3

        self.wechat_version: Optional[str] = None
        self.is_nt_version: bool = False
        self._last_window_kind: Optional[str] = None
        self._detect_wechat_version()

    def _detect_wechat_version(self) -> Optional[str]:
        try:
            hwnd = self._find_wechat_window()
            if hwnd is None:
                self.wechat_version = None
                self.is_nt_version = False
                return None
            # Read the executable that owns the main window. WeChatAppEx is a
            # web/miniprogram helper, not the Weixin desktop client's version.
            pid = win32process.GetWindowThreadProcessId(hwnd)[1]
            exe = psutil.Process(pid).exe()
            info = win32api.GetFileVersionInfo(exe, "\\")
            major = info['FileVersionMS'] >> 16
            self.wechat_version = f"{major}.{info['FileVersionMS'] & 0xFFFF}.{info['FileVersionLS'] >> 16}.{info['FileVersionLS'] & 0xFFFF}"
            self.is_nt_version = major >= 4
            return self.wechat_version
        except Exception as e:
            self.logger.error(f"Error detecting WeChat version: {e}")
            self.wechat_version = None
            self.is_nt_version = False
            return None

    def _find_wechat_window(self) -> Optional[int]:
        import re

        nt_windows = []
        legacy_windows = []

        def enum_windows_callback(hwnd, _):
            if not win32gui.IsWindowVisible(hwnd):
                return True
            try:
                pid = win32process.GetWindowThreadProcessId(hwnd)[1]
                if psutil.Process(pid).name().lower() not in {"weixin.exe", "wechat.exe"}:
                    return True
            except (psutil.Error, OSError):
                return True
            class_name = win32gui.GetClassName(hwnd)
            window_text = win32gui.GetWindowText(hwnd)

            # 优先匹配主窗口类名
            if class_name == "WeChatMainWndForPC":
                nt_windows.insert(0, hwnd) # 插入到最前面
                return True

            nt_class_patterns = [
                r"ChatWnd",
                r"Qt\d+QWindowIcon",
            ]
            for pattern in nt_class_patterns:
                if re.match(pattern, class_name):
                    # 只有标题包含 WeChat 或 微信 才认为是有效窗口，防止误匹配其他 Qt 应用
                    if "WeChat" in window_text or "微信" in window_text:
                        nt_windows.append(hwnd)
                        return True

            if "微信" in window_text or "WeChat" in window_text:
                legacy_windows.append(hwnd)
            return True

        win32gui.EnumWindows(enum_windows_callback, None)
        if nt_windows:
            self._last_window_kind = "nt"
            return nt_windows[0]
        if legacy_windows:
            self._last_window_kind = "legacy"
            return legacy_windows[0]
        self._last_window_kind = None
        return None

    def _ensure_modifiers_released(self):
        """确保所有修饰键都已释放"""
        import ctypes
        keys = [0x10, 0x11, 0x12] # Shift, Ctrl, Alt
        for key in keys:
            if ctypes.windll.user32.GetKeyState(key) & 0x8000:
                ctypes.windll.user32.keybd_event(key, 0, 0x0002, 0) # Key up

    def _activate_window(self, hwnd: int) -> bool:
        try:
            self._ensure_modifiers_released()

            # 1. 强制恢复窗口（解决最小化问题）
            if win32gui.IsIconic(hwnd):
                win32gui.ShowWindow(hwnd, win32con.SW_RESTORE)

            # 2. 尝试标准置顶
            try:
                win32gui.SetForegroundWindow(hwnd)
            except Exception:
                pass  # 可能会因为 Windows 限制而失败

            # 3. 检查是否已经置顶
            if win32gui.GetForegroundWindow() == hwnd:
                return True

            # 4. 如果标准置顶失败，使用 AttachThreadInput 大法
            # 这是官方推荐的绕过 Foreground Lock 的方法，比模拟按键更安全
            try:
                import win32process
                import ctypes
                from ctypes import windll

                foreground_hwnd = win32gui.GetForegroundWindow()
                if foreground_hwnd != 0:
                    foreground_thread_id = win32process.GetWindowThreadProcessId(foreground_hwnd)[0]
                    current_thread_id = windll.kernel32.GetCurrentThreadId()

                    if foreground_thread_id != current_thread_id:
                        # 附加输入上下文
                        windll.user32.AttachThreadInput(current_thread_id, foreground_thread_id, True)
                        # 再次尝试置顶
                        try:
                            win32gui.SetForegroundWindow(hwnd)
                            win32gui.SetFocus(hwnd)
                        except Exception:
                            pass
                        # 解除附加
                        windll.user32.AttachThreadInput(current_thread_id, foreground_thread_id, False)
            except Exception as e:
                self.logger.error(f"AttachThreadInput failed: {e}")

            # 5. 等待并验证置顶结果
            for _ in range(10): # 最多等待 1 秒
                if win32gui.GetForegroundWindow() == hwnd:
                    return True
                time.sleep(0.1)
                try:
                    win32gui.SetForegroundWindow(hwnd)
                except Exception:
                    pass

            # 6. 最终检查：如果没有获得焦点，绝对不要继续
            if win32gui.GetForegroundWindow() != hwnd:
                self.logger.error("Failed to bring WeChat window to foreground. Operation aborted to prevent mis-clicks.")
                return False

            return True
        except Exception as e:
            self.logger.error(f"Failed to activate window: {e}")
            return False

    def _find_and_click_input_box(self) -> bool:
        try:
            hwnd = self._find_wechat_window()
            if not hwnd:
                self.logger.error("WeChat window not found")
                return False

            rect = win32gui.GetWindowRect(hwnd)
            window_left, window_top, window_right, window_bottom = rect
            window_width = window_right - window_left

            input_positions = [
                (window_left + window_width // 2, window_bottom - 80),
                (window_left + window_width // 2, window_bottom - 120),
                (window_left + window_width // 3, window_bottom - 100),
                (window_left + window_width * 2 // 3, window_bottom - 100),
                (pyautogui.size()[0] // 2, int(pyautogui.size()[1] * 0.85)),
            ]

            for click_x, click_y in input_positions:
                try:
                    pyautogui.click(int(click_x), int(click_y))
                    time.sleep(0.4)
                    return True
                except Exception:
                    continue

            self.logger.error("All input box positions failed")
            return False
        except Exception as e:
            self.logger.error(f"Failed to locate input box: {e}")
            return False

    def _paste_text_via_clipboard(self, text: str) -> ClipboardLease:
        lease = ClipboardLease(win32clipboard)
        lease.set_text(text)
        try:
            pyautogui.hotkey('ctrl', 'a')
            time.sleep(0.12)
            pyautogui.press('delete')
            time.sleep(0.25)
            pyautogui.hotkey('ctrl', 'v')
            time.sleep(0.6)
            return lease
        except Exception:
            self._restore_clipboard(lease)
            raise

    def _restore_clipboard(self, original_data: Optional[ClipboardLease]) -> None:
        try:
            if original_data is not None:
                original_data.restore()
        except Exception:
            return

    def _input_text_via_clipboard(self, text: str) -> bool:
        try:
            original_data = self._paste_text_via_clipboard(text)
            self._restore_clipboard(original_data)
            return True
        except Exception as e:
            self.logger.error(f"Failed to input text via clipboard: {e}")
            return False

    def _search_contact_nt(self, contact_name: str) -> bool:
        # Double check focus before typing
        hwnd = self._find_wechat_window()
        if not hwnd or win32gui.GetForegroundWindow() != hwnd:
             self.logger.error("WeChat not focused, aborting search")
             return False

        original_data = None
        self._last_search_error = None
        try:
            pyautogui.hotkey('ctrl', 'f')
            time.sleep(1.0)
            pyautogui.hotkey('ctrl', 'a')
            time.sleep(0.2)
            pyautogui.press('delete')
            time.sleep(0.2)

            original_data = self._paste_text_via_clipboard(contact_name)

            if wechat_ui.is_file_transfer(contact_name):
                return self._select_file_transfer_function(hwnd)
            pyautogui.press('enter')
            time.sleep(1.0)
            # File Transfer Assistant can resolve to a web-search result. Never
            # type a message into that popup or another foreground application.
            if win32gui.GetForegroundWindow() != hwnd:
                self.logger.error("Search did not remain in the WeChat main window")
                return False
            return True
        except Exception as e:
            self.logger.error(f"Failed to search contact in NT: {e}")
            return False
        finally:
            self._restore_clipboard(original_data)

    def _click_ocr_result(self, snapshot, line):
        hwnd = snapshot["hwnd"]
        if win32gui.GetForegroundWindow() != hwnd or tuple(win32gui.GetWindowRect(hwnd)) != tuple(snapshot["bounds"]):
            return False
        pyautogui.click(*wechat_ui.screen_point(snapshot, line))
        return True

    def _select_file_transfer_function(self, hwnd):
        try:
            if win32gui.GetForegroundWindow() != hwnd:
                return False
            snapshot = wechat_ui.read_window(hwnd)
            result = wechat_ui.find_file_transfer_function(snapshot)
            if result is None or not self._click_ocr_result(snapshot, result):
                self._last_search_error = "file_transfer_function_not_found"
                return False
            time.sleep(0.8)
            if win32gui.GetForegroundWindow() != hwnd:
                return False
            opened = wechat_ui.read_window(hwnd)
            if not wechat_ui.file_transfer_chat_visible(opened, result["right"]):
                self._last_search_error = "file_transfer_chat_not_confirmed"
                return False
            return True
        except Exception as exc:
            self._last_search_error = "file_transfer_function_unavailable"
            self.logger.error("Cannot select the File Transfer function: %s", exc)
            return False

    def _is_owned_wechat_window(self, window, main_window):
        if not window or win32process.GetWindowThreadProcessId(window)[1] != win32process.GetWindowThreadProcessId(main_window)[1]:
            return False
        for _ in range(8):
            if window == main_window:
                return True
            window = win32gui.GetWindow(window, win32con.GW_OWNER)
            if not window:
                break
        return False

    def _input_is_empty(self, hwnd):
        lease = ClipboardLease(win32clipboard)
        lease.set_text("")
        try:
            if win32gui.GetForegroundWindow() != hwnd:
                return False
            pyautogui.hotkey('ctrl', 'a')
            pyautogui.hotkey('ctrl', 'c')
            time.sleep(0.2)
            if win32gui.GetForegroundWindow() != hwnd:
                return False
            win32clipboard.OpenClipboard()
            try:
                # This change was made by our copy gesture; restore it afterwards.
                lease.sequence = win32clipboard.GetClipboardSequenceNumber()
                allowed = {win32clipboard.CF_UNICODETEXT, win32clipboard.CF_TEXT,
                           win32clipboard.CF_OEMTEXT, win32clipboard.CF_LOCALE}
                format_id = win32clipboard.EnumClipboardFormats(0)
                while format_id:
                    if format_id not in allowed:
                        return False
                    format_id = win32clipboard.EnumClipboardFormats(format_id)
                for format_id in (win32clipboard.CF_HDROP, win32clipboard.CF_DIB):
                    if win32clipboard.IsClipboardFormatAvailable(format_id):
                        return False
                if win32clipboard.IsClipboardFormatAvailable(win32clipboard.CF_UNICODETEXT):
                    return not bool(win32clipboard.GetClipboardData(win32clipboard.CF_UNICODETEXT))
                return True
            finally:
                win32clipboard.CloseClipboard()
        finally:
            self._restore_clipboard(lease)

    def _send_files_nt(self, contact_name, paths, hwnd):
        outcome = {"ok": False, "stage": "prepare_files", "draft_left_open": False,
                   "submission_attempted": False}
        lease = ClipboardLease(win32clipboard)
        try:
            if win32gui.GetForegroundWindow() != hwnd or not self._find_and_click_input_box():
                return {**outcome, "reason": "wechat_not_focused"}
            if not self._input_is_empty(hwnd):
                return {**outcome, "reason": "existing_draft_or_focus_changed"}
            lease.set_files(paths)
            if win32gui.GetForegroundWindow() != hwnd:
                return {**outcome, "reason": "focus_changed_before_paste"}
            pyautogui.hotkey('ctrl', 'v')
            outcome.update(stage="confirm_files", draft_left_open=True)
            time.sleep(0.6)
            for _ in range(3):
                foreground = win32gui.GetForegroundWindow()
                if not self._is_owned_wechat_window(foreground, hwnd):
                    return {**outcome, "reason": "focus_changed_after_paste"}
                snapshot = wechat_ui.read_window(foreground)
                button = wechat_ui.find_attachment_send_button(snapshot, contact_name)
                if button is not None:
                    # Exactly one submission attempt; never try Enter as a fallback.
                    outcome["submission_attempted"] = True
                    if not self._click_ocr_result(snapshot, button):
                        return {**outcome, "submission_attempted": False, "reason": "preview_changed"}
                    time.sleep(0.6)
                    return {**outcome, "ok": True, "stage": "send_files", "draft_left_open": False}
                time.sleep(0.3)
            return {**outcome, "reason": "attachment_preview_not_confirmed"}
        except Exception as exc:
            return {**outcome, "reason": str(exc)}
        finally:
            self._restore_clipboard(lease)

    async def send_files_message(self, contact_name, file_paths):
        paths = validate_file_paths(file_paths)
        result = {"ok": False, "contact_name": contact_name, "file_paths": paths,
                  "delivery_verified": False, "submission_attempted": False}
        version = self._detect_wechat_version()
        if not self.is_nt_version:
            return {**result, "stage": "version_check", "reason": "non_nt_version_skipped", "wechat_version": version}
        hwnd = self._find_wechat_window()
        if not hwnd or not self._activate_window(hwnd):
            return {**result, "stage": "activate_window", "reason": "wechat_not_available"}
        if not self._search_contact_nt(contact_name):
            return {**result, "stage": "search_contact", "reason": getattr(self, "_last_search_error", None) or "search_failed"}
        return {**result, **self._send_files_nt(contact_name, paths, hwnd)}

    def _send_text_nt(self, message: str) -> bool:
        try:
            hwnd = self._find_wechat_window()
            if not hwnd or win32gui.GetForegroundWindow() != hwnd:
                return False
            if not self._find_and_click_input_box():
                # 尝试再次寻找
                time.sleep(0.5)
                if not self._find_and_click_input_box():
                    return False

            if win32gui.GetForegroundWindow() != hwnd:
                return False
            original_data = self._paste_text_via_clipboard(message)
            if win32gui.GetForegroundWindow() != hwnd:
                self._restore_clipboard(original_data)
                return False

            try:
                pyautogui.press('enter')
                time.sleep(0.6)
                # 尝试恢复剪贴板，但失败不影响发送结果
                try:
                    self._restore_clipboard(original_data)
                except Exception:
                    pass
                return True
            except Exception:
                try:
                    pyautogui.hotkey('ctrl', 'enter')
                    time.sleep(0.6)
                    # 尝试恢复剪贴板，但失败不影响发送结果
                    try:
                        self._restore_clipboard(original_data)
                    except Exception:
                        pass
                    return True
                except Exception:
                    try:
                        pyautogui.hotkey('alt', 's')
                        time.sleep(0.6)
                        # 尝试恢复剪贴板，但失败不影响发送结果
                        try:
                            self._restore_clipboard(original_data)
                        except Exception:
                            pass
                        return True
                    except Exception:
                        return False
        except Exception as e:
            self.logger.error(f"Failed to send text in NT: {e}")
            return False

    async def send_text_message(self, contact_name: str, message: str) -> Dict[str, Any]:
        """向指定联系人发送文本消息。"""
        result: Dict[str, Any] = {
            "ok": False,
            "contact_name": contact_name,
            "wechat_version": None,
            "is_nt_framework": False,
            "stage": None,
            "reason": None,
            "retry_used": None,
        }
        try:
            version = self._detect_wechat_version()
            result["wechat_version"] = version
            result["is_nt_framework"] = self.is_nt_version

            if not self.is_nt_version:
                result["stage"] = "version_check"
                result["reason"] = "non_nt_version_skipped"
                return result

            hwnd = self._find_wechat_window()
            if not hwnd:
                result["stage"] = "find_window"
                result["reason"] = "wechat_window_not_found"
                return result

            if not self._activate_window(hwnd):
                result["stage"] = "activate_window"
                result["reason"] = "failed_to_activate_window"
                return result
            if not self._search_contact_nt(contact_name):
                result["stage"] = "search_contact"
                result["reason"] = getattr(self, "_last_search_error", None) or "search_failed"
                return result

            if self._send_text_nt(message):
                result["ok"] = True
                result["stage"] = "send_text"
                result["reason"] = None
                return result

            result["stage"] = "send_text"
            result["reason"] = "send_failed"
            return result

        except Exception as e:
            self.logger.error(f"Error sending message: {e}")
            result["stage"] = result["stage"] or "exception"
            result["reason"] = str(e)
            return result

    async def schedule_message(self, contact_name: str, message: str, delay_seconds: float) -> bool:
        """安排在延迟后发送消息。"""
        try:
            self.logger.info(f"Scheduling message to {contact_name} in {delay_seconds} seconds")

            async def delayed_send():
                await asyncio.sleep(delay_seconds)
                # 调用异步函数
                try:
                    await self.send_text_message(contact_name, message)
                except Exception as e:
                    self.logger.error(f"Error in delayed send: {e}")

            # 创建异步任务
            asyncio.create_task(delayed_send())

            return True

        except Exception as e:
            self.logger.error(f"Error scheduling message: {e}")
            return False

    def get_status(self) -> Dict[str, Any]:
        """获取微信控制器的当前状态。"""
        try:
            version = self._detect_wechat_version()
            hwnd = self._find_wechat_window()
            return {
                "wechat_available": hwnd is not None,
                "window_handle": hwnd,
                "wechat_version": version,
                "is_nt_framework": self.is_nt_version,
                "supported": self.is_nt_version,
                "framework_type": "NT framework (4.0+)" if self.is_nt_version else "Legacy (<4.0, skipped)"
            }
        except Exception as e:
            self.logger.error(f"Error checking status: {e}")
            return {
                "wechat_available": False,
                "error": str(e)
            }
