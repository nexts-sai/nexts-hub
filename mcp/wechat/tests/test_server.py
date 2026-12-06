import asyncio
import importlib.util
import json
from pathlib import Path
import unittest

SOURCE = Path(__file__).resolve().parents[1] / "server.py"
SPEC = importlib.util.spec_from_file_location("wechat_mcp_under_test", SOURCE)
MODULE = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(MODULE)


class FakeController:
    def __init__(self):
        self.sent = []
        self.outcome = {"ok": True, "stage": "send_text"}

    async def send_text_message(self, contact, message):
        self.sent.append((contact, message))
        return self.outcome

    def get_status(self):
        return {"wechat_available": True, "wechat_version": "4.2.1.11"}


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
        self.assertEqual((await self.request("initialize"))["result"]["serverInfo"]["version"], "0.1.0")

    async def test_status_and_tool_discovery_do_not_send(self):
        tools = (await self.request("tools/list"))["result"]["tools"]
        self.assertEqual(len(tools), 3)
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


if __name__ == "__main__":
    unittest.main()
