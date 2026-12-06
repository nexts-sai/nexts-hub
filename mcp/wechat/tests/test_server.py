import asyncio
import importlib.util
import json
from pathlib import Path
import sys
import tempfile
import unittest

SOURCE = Path(__file__).resolve().parents[1] / "server.py"
sys.path.insert(0, str(SOURCE.parent))
SPEC = importlib.util.spec_from_file_location("wechat_mcp_under_test", SOURCE)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class FakeController:
    def __init__(self):
        self.sent = []
        self.files_sent = []
        self.outcome = {"ok": True, "stage": "send_text"}

    async def send_text_message(self, contact, message):
        self.sent.append((contact, message))
        return self.outcome

    def get_status(self):
        return {"wechat_available": True, "wechat_version": "4.2.1.11"}

    async def send_files_message(self, contact, paths):
        self.files_sent.append((contact, paths))
        return self.outcome


class ServerTests(unittest.IsolatedAsyncioTestCase):
    async def asyncSetUp(self):
        self.controller = FakeController()
        self.server = MODULE.MCPServer(lambda: self.controller)
        await self.request("initialize")

    async def asyncTearDown(self):
        await self.server.close()

    async def request(self, method, params=None):
        return await self.server.handle_request({"jsonrpc": "2.0", "id": 1,
                                                 "method": method, "params": params or {}})

    async def call(self, name, arguments=None):
        return await self.request("tools/call", {"name": name, "arguments": arguments or {}})

    async def test_notifications_have_no_reply_and_ping_is_supported(self):
        self.assertIsNone(await self.server.handle_request({"jsonrpc": "2.0", "method": "notifications/initialized"}))
        self.assertEqual((await self.request("ping"))["result"], {})
        self.assertEqual((await self.request("initialize"))["result"]["serverInfo"]["version"], "0.1.1")

    async def test_status_and_tool_discovery_do_not_send(self):
        tools = (await self.request("tools/list"))["result"]["tools"]
        self.assertEqual(len(tools), 4)
        self.assertIn("send_wechat_files", [tool["name"] for tool in tools])
        result = (await self.call("get_wechat_status"))["result"]
        self.assertEqual(json.loads(result["content"][0]["text"])["wechat_version"], "4.2.1.11")
        self.assertEqual(self.controller.sent, [])

    async def test_failed_desktop_operation_is_a_tool_error(self):
        self.controller.outcome = {"ok": False, "stage": "search_contact", "reason": "search_failed"}
        result = (await self.call("send_wechat_message", {"contact_name": "test", "message": "hello"}))["result"]
        self.assertTrue(result["isError"])
        data = json.loads(result["content"][0]["text"])
        self.assertEqual(data["status"], "failed")
        self.assertFalse(data["delivery_verified"])

    async def test_submission_preserves_exact_text_without_claiming_delivery(self):
        text = " 中文 hello\nsecond line "
        result = (await self.call("send_wechat_message", {"contact_name": "test", "message": text}))["result"]
        self.assertEqual(self.controller.sent, [("test", text)])
        data = json.loads(result["content"][0]["text"])
        self.assertEqual(data["status"], "submitted")
        self.assertFalse(data["delivery_verified"])

    async def test_invalid_arguments_cannot_reach_desktop(self):
        for args in [{}, {"contact_name": "test", "message": 1},
                     {"contact_name": "test", "message": "hello", "extra": True}]:
            self.assertIn("error", await self.call("send_wechat_message", args))
        for delay in [True, -1, float("inf"), float("nan"), 604801, "1"]:
            self.assertIn("error", await self.call("schedule_wechat_message", {
                "contact_name": "test", "message": "hello", "delay_seconds": delay}))
        self.assertEqual(self.controller.sent, [])

    async def test_delayed_tasks_are_cancelled_at_shutdown(self):
        result = (await self.call("schedule_wechat_message", {
            "contact_name": "test", "message": "hello", "delay_seconds": 60}))["result"]
        self.assertFalse(json.loads(result["content"][0]["text"])["persistent"])
        self.assertEqual(len(self.server.tasks), 1)
        await self.server.close()
        self.assertEqual(self.controller.sent, [])
        self.assertEqual(len(self.server.tasks), 0)

    async def test_zero_delay_send_uses_the_same_dispatch(self):
        await self.call("schedule_wechat_message", {"contact_name": "test", "message": "hello", "delay_seconds": 0})
        await asyncio.gather(*list(self.server.tasks))
        self.assertEqual(self.controller.sent, [("test", "hello")])

    async def test_files_are_validated_before_dispatch_and_preserve_unicode_paths(self):
        with tempfile.TemporaryDirectory(prefix="wechat-files-test-") as directory:
            path = Path(directory) / "图片 test.png"
            path.write_bytes(b"fixture")
            result = (await self.call("send_wechat_files", {"contact_name": "test", "file_paths": [str(path)]}))["result"]
            self.assertFalse(result["isError"])
            self.assertEqual(self.controller.files_sent, [("test", [str(path.resolve())])])
            self.assertFalse(json.loads(result["content"][0]["text"])["delivery_verified"])
            for paths in [[], str(path), [str(path), str(path)], [directory], ["relative.png"],
                          [str(path) + ".missing"], [True], ["https://example.com/a.png"], ["\\\\server\\share\\a.png"]]:
                self.assertIn("error", await self.call("send_wechat_files", {"contact_name": "test", "file_paths": paths}))
            self.assertEqual(len(self.controller.files_sent), 1)

    async def test_unconfirmed_file_preview_is_reported_without_retry(self):
        self.controller.outcome = {"ok": False, "draft_left_open": True, "submission_attempted": False}
        with tempfile.TemporaryDirectory(prefix="wechat-preview-test-") as directory:
            path = Path(directory) / "test.txt"
            path.write_text("test")
            response = (await self.call("send_wechat_files", {"contact_name": "test", "file_paths": [str(path)]}))["result"]
        self.assertTrue(response["isError"])
        self.assertEqual(json.loads(response["content"][0]["text"])["status"], "needs_manual_confirmation")
        self.assertEqual(len(self.controller.files_sent), 1)

    async def test_text_and_files_share_one_desktop_lock(self):
        active = 0
        peak = 0
        async def delayed(*args):
            nonlocal active, peak
            active += 1
            peak = max(peak, active)
            await asyncio.sleep(0.05)
            active -= 1
            return {"ok": True}
        self.controller.send_text_message = delayed
        self.controller.send_files_message = delayed
        await asyncio.gather(self.server._send("test", "hello"), self.server._send_files("test", ["fixture"]))
        self.assertEqual(peak, 1)


if __name__ == "__main__":
    unittest.main()
