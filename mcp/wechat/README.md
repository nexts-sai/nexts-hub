# WeChat MCP 0.1.0

Windows-only WeChat text messaging through the signed-in desktop client.

Install from the Nexts MCP catalog using a client with native Python MCP package
support. Its single `mcp.json` manifest declares `runtime.engine: "python"` and
`runtime.entrypoint: "server.py"`; no separate `runtime.json` is needed.
Nexts launches its managed `python.exe` directly over MCP stdio, with no Node
launcher or project-level Node dependency. The ZIP includes the Python scripts
and dependencies; installation and startup do not run pip or clone source.
The package targets managed CPython 3.12 x64, including runtime bundle 1.0.3.
Older clients that only accept `server.mjs` packages need a client update.

This directory contains the maintained integration. Building or using it does
not require a separate upstream checkout.

Tools: `get_wechat_status`, `send_wechat_message`, `schedule_wechat_message`.
Use exact contact/group names and keep WeChat logged in. Sends use the foreground
desktop; do not operate the mouse or keyboard while a send is in progress.
Delayed sends exist only while the MCP process is running.

The File Transfer Assistant search may put web suggestions before the system
function. If search opens another window, the send stops and reports an error.
Successful keyboard submission is not independent delivery verification. Check
the target chat when confirmation matters, and never blindly retry after an
ambiguous outcome.

Install WeChat from the Nexts MCP catalog. Nexts downloads the package and starts
the server automatically with its managed Python. The resolved launch command is:

```powershell
& "$env:LOCALAPPDATA\NextsAI\nextsai-runtimes\nexts-primary-runtime\dependencies\python\python.exe" -I -S -B -u "<installed-package>\server.py"
```

`<installed-package>` is the package directory selected by the Nexts installer,
including its bundled `runtime/python` dependencies. This command documents the
MCP stdio process; users do not need to run it manually or install Node.

For maintainers building and publishing release archives, see the
[Hub packaging instructions](../README.md#packaged-python-mcp-servers). Packaging
is a development step; installation and startup never run the packaging tool or pip.
