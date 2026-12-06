# WeChat MCP 0.1.0

Windows-only WeChat text messaging through the signed-in desktop client.

Install from the Nexts MCP catalog using the existing built-in runtime. The
package keeps the `server.mjs` entrypoint accepted by current Nexts installers;
that small launcher starts Python from the Nexts primary runtime. The ZIP
includes the Python scripts and dependencies. Users do not install Python or
pip, clone GitHub, recompile Nexts, or download a separate WeChat-MCP application.
The package targets managed CPython 3.12 x64, including runtime bundle 1.0.3.

Tools: `get_wechat_status`, `send_wechat_message`, `schedule_wechat_message`.
Use exact contact/group names and keep WeChat logged in. Sends use the foreground
desktop; do not operate the mouse or keyboard while a send is in progress.
Delayed sends exist only while the MCP process is running.

The File Transfer Assistant search may put web suggestions before the system
function. If search opens another window, the send stops and reports an error.
Successful keyboard submission is not independent delivery verification. Check
the target chat when confirmation matters, and never blindly retry after an
ambiguous outcome.

Build on Windows using the existing Nexts managed Python interpreter:

```powershell
node scripts/package-mcp-servers.mjs --mcp wechat --python "$env:LOCALAPPDATA\NextsAI\nextsai-runtimes\nexts-primary-runtime\dependencies\python\python.exe"
```

The builder installs pinned dependencies into staging, excludes development-only
files, and emits `dist/extend/mcp/wechat/0.1.0/wechat-0.1.0.zip`. Installation and
startup never run pip. Use the normal MCP publishing command to upload a verified
archive and record its actual URL/hash; no unpublished URL is advertised.

Source and changes: [NOTICE.md](NOTICE.md). Tests do not send real messages.
