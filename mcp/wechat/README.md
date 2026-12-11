# WeChat MCP 0.1.2

Windows-only WeChat text, image, and file messaging through the signed-in desktop client.

After opening a chat, version 0.1.2 reuses the focused message editor for
pasting. If the focus needs to move, it checks the chat heading and locates the
typing area above the toolbar at the current display scale. If the window or
focus changes before submission, the tool stops and reports the affected step.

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

Tools: `get_wechat_status`, `send_wechat_message`, `send_wechat_files`,
`schedule_wechat_message`.
Use exact contact/group names and keep WeChat logged in. Sends use the foreground
desktop; do not operate the mouse or keyboard while a send is in progress.
Delayed text sends exist only while the MCP process is running.

For File Transfer Assistant, the server locates the exact result under Functions
and checks the opened chat heading. It does not press Enter on the first web
suggestion. This uses local Windows OCR through the Windows PowerShell included
with the OS; screenshots are not uploaded. If that result cannot be identified,
the operation stops.

`send_wechat_files` accepts 1–9 existing absolute local file paths, including
images. It places native file objects on the Windows clipboard, pastes them into
an empty composer, and selects Send only after recognizing the recipient and
the attachment confirmation. WeChat determines the image/file presentation.
Folders, URLs, network shares, and duplicate files are rejected. Existing drafts
are preserved. If the preview cannot be confirmed, the tool reports
`needs_manual_confirmation`; inspect the draft before another attempt.

Example tool arguments (replace the paths with actual files):

```json
{
  "contact_name": "文件传输助手",
  "file_paths": ["C:\\Users\\you\\Pictures\\photo.png", "C:\\Users\\you\\Documents\\report.pdf"]
}
```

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
