"""Nexts WeChat MCP 0.1.1. Desktop actions remain local to this process."""
import asyncio
import json
import logging
import math
import os
from pathlib import Path
import site
import struct
import sys

ROOT = Path(__file__).resolve().parent
VERSION = "0.1.1"
PROTOCOL = "2025-03-26"
LOG = logging.getLogger("nexts.wechat")
_dll_directories = []


def prepare_runtime():
    if sys.platform != "win32" or struct.calcsize("P") != 8:
        raise RuntimeError("WeChat MCP requires Windows x64.")
    if sys.version_info[:2] != (3, 12):
        raise RuntimeError(f"WeChat MCP {VERSION} requires the Nexts managed Python 3.12 runtime.")
    dependencies = ROOT / "runtime" / "python"
    if not dependencies.is_dir():
        raise RuntimeError("The WeChat MCP package is incomplete: bundled Python dependencies are missing.")
    sys.path.insert(0, str(ROOT))
    # pywin32 includes extension DLLs and a .pth bootstrap. Keep the DLL search
    # handle alive for the full server lifetime; never run a system installer.
    dlls = dependencies / "pywin32_system32"
    if dlls.is_dir():
        _dll_directories.append(os.add_dll_directory(str(dlls)))
    site.addsitedir(str(dependencies))
    for stream in (sys.stdin, sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8")
    sys.stdout.reconfigure(line_buffering=True)


def default_controller():
    from wechat_controller import WeChatController
    return WeChatController()


def tool_result(data, error=False):
    return {"content": [{"type": "text", "text": json.dumps(data, ensure_ascii=False)}], "isError": error}


class MCPServer:
    def __init__(self, controller_factory=default_controller):
        self.initialized = False
        self.factory = controller_factory
        self.controller = None
        self.desktop_lock = asyncio.Lock()
        self.tasks = set()
        self.tools = self._tools()

    def _tools(self):
        # Catalog schemas are packaged with the server so discovery cannot drift.
        definition = json.loads((ROOT / "mcp.json").read_text(encoding="utf-8"))
        return [{
            "name": operation["name"], "description": operation["description"],
            "inputSchema": operation["input_schema"],
            "annotations": {"readOnlyHint": operation["access"] == "read",
                            "destructiveHint": False,
                            "idempotentHint": operation["access"] == "read",
                            "openWorldHint": True},
        } for operation in definition["operations"]]

    def _controller(self):
        if self.controller is None:
            self.controller = self.factory()
        return self.controller

    async def _send(self, contact, message):
        async with self.desktop_lock:
            def send():
                return asyncio.run(self._controller().send_text_message(contact, message))
            outcome = await asyncio.to_thread(send)
        ok = outcome is True or (isinstance(outcome, dict) and outcome.get("ok") is True)
        return tool_result({
            "status": "submitted" if ok else "failed",
            "contact_name": contact,
            "delivery_verified": False,
            "details": outcome,
            "message": ("The keyboard send action completed; check the target chat to verify delivery."
                        if ok else "The send did not complete. Inspect WeChat before retrying."),
        }, error=not ok)

    async def _delayed_send(self, contact, message, delay):
        await asyncio.sleep(delay)
        try:
            result = await self._send(contact, message)
            LOG.info("Delayed WeChat submission completed; isError=%s", result["isError"])
        except Exception:
            LOG.exception("Delayed WeChat submission failed")

    async def _send_files(self, contact, paths):
        async with self.desktop_lock:
            def send():
                return asyncio.run(self._controller().send_files_message(contact, paths))
            outcome = await asyncio.to_thread(send)
        ok = isinstance(outcome, dict) and outcome.get("ok") is True
        pending = isinstance(outcome, dict) and outcome.get("draft_left_open") and not outcome.get("submission_attempted")
        return tool_result({
            "status": "submitted" if ok else "needs_manual_confirmation" if pending else "failed",
            "contact_name": contact, "file_paths": paths, "delivery_verified": False,
            "details": outcome,
            "message": ("The attachment send action completed; check the target chat to verify delivery." if ok
                        else "Inspect the WeChat draft or preview before retrying; no automatic retry is safe."),
        }, error=not ok)

    async def _call(self, params):
        name = params.get("name")
        tool = next((item for item in self.tools if item["name"] == name), None)
        if tool is None:
            raise ValueError("Unknown tool")
        arguments = params.get("arguments", {})
        if not isinstance(arguments, dict):
            raise ValueError("arguments must be an object")
        schema = tool["inputSchema"]
        if set(arguments) - set(schema["properties"]):
            raise ValueError("Unexpected arguments")
        if name == "get_wechat_status":
            async with self.desktop_lock:
                status = await asyncio.to_thread(lambda: self._controller().get_status())
            status["pending_scheduled_sends"] = len(self.tasks)
            return tool_result(status)
        contact = arguments.get("contact_name")
        if not isinstance(contact, str) or not contact.strip():
            raise ValueError("contact_name must be a nonempty string")
        if name == "send_wechat_files":
            from wechat_clipboard import validate_file_paths
            return await self._send_files(contact, validate_file_paths(arguments.get("file_paths")))
        message = arguments.get("message")
        if not all(isinstance(value, str) and value.strip() for value in (contact, message)):
            raise ValueError("contact_name and message must be nonempty strings")
        if name == "send_wechat_message":
            return await self._send(contact, message)
        delay = arguments.get("delay_seconds")
        if (isinstance(delay, bool) or not isinstance(delay, (int, float))
                or not math.isfinite(delay) or not 0 <= delay <= 604800):
            raise ValueError("delay_seconds must be a finite number between 0 and 604800")
        task = asyncio.create_task(self._delayed_send(contact, message, delay))
        self.tasks.add(task)
        task.add_done_callback(self.tasks.discard)
        return tool_result({"status": "scheduled", "delay_seconds": delay,
                            "persistent": False, "delivery_verified": False})

    async def handle_request(self, request):
        if not isinstance(request, dict) or not isinstance(request.get("method"), str):
            return {"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "Invalid request"}}
        # JSON-RPC notifications never have responses. In particular, an
        # initialized notification must not generate an id-less error object.
        if "id" not in request:
            return None
        response = {"jsonrpc": "2.0", "id": request["id"]}
        method = request["method"]
        params = request.get("params", {})
        if not isinstance(params, dict):
            return {**response, "error": {"code": -32602, "message": "params must be an object"}}
        if method == "initialize":
            self.initialized = True
            return {**response, "result": {"protocolVersion": PROTOCOL,
                "serverInfo": {"name": "nexts-wechat", "version": VERSION},
                "capabilities": {"tools": {}},
                "instructions": "Send only user-requested text, images, or files to exact contact names. Use send_wechat_files with existing absolute local paths for attachments. Desktop operations require visible signed-in WeChat. If a preview needs manual confirmation, stop and let the user inspect it. Submission is not verified delivery; do not automatically retry uncertain sends. Delayed text sends are lost on process exit."}}
        if method == "ping":
            return {**response, "result": {}}
        if not self.initialized:
            return {**response, "error": {"code": -32002, "message": "Server not initialized"}}
        if method == "tools/list":
            return {**response, "result": {"tools": self.tools}}
        if method != "tools/call":
            return {**response, "error": {"code": -32601, "message": "Method not found"}}
        try:
            return {**response, "result": await self._call(params)}
        except ValueError as exc:
            return {**response, "error": {"code": -32602, "message": str(exc)}}
        except Exception as exc:
            LOG.exception("WeChat tool failed")
            return {**response, "result": tool_result({"status": "failed", "error": str(exc)}, error=True)}

    async def close(self):
        tasks = list(self.tasks)
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)


async def main():
    prepare_runtime()
    logging.basicConfig(level=logging.INFO, stream=sys.stderr)
    server = MCPServer()
    try:
        while line := await asyncio.to_thread(sys.stdin.readline):
            try:
                response = await server.handle_request(json.loads(line))
            except json.JSONDecodeError:
                response = {"jsonrpc": "2.0", "id": None,
                            "error": {"code": -32700, "message": "Parse error"}}
            if response is not None:
                print(json.dumps(response, ensure_ascii=False, separators=(",", ":")), flush=True)
    finally:
        await server.close()


if __name__ == "__main__":
    asyncio.run(main())
