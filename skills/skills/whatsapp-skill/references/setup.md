# Installation, sessions, and troubleshooting

Run `npm ci` inside the complete skill directory. Keep `package-lock.json` and all supporting files; copying only `SKILL.md` is insufficient. Run commands with `node whatsapp_skill.js ...`. No persistent service, API key, or additional plugin is required.

## Browser

The default browser is installed by Puppeteer. Sending video requires Google Chrome's codec support. To use an existing Chrome installation:

```powershell
$env:PUPPETEER_EXECUTABLE_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
node whatsapp_skill.js auth --session work
```

Verify that the executable exists. On macOS or Linux, set `PUPPETEER_EXECUTABLE_PATH` to the absolute path of an installed Chrome executable. To reuse an existing browser, set `PUPPETEER_SKIP_DOWNLOAD=true` before installing dependencies. Only skip the download when a usable browser is available.

If the browser download fails, check network and proxy settings. Retry from the skill directory with `npx --no-install puppeteer browsers install chrome`. Linux also requires Chromium's system libraries. Browser sandboxing is enabled by default. Set `WHATSAPP_SKILL_NO_SANDBOX=1` only when explicitly needed in a container that cannot support the sandbox.

Converting video to animated stickers requires FFmpeg. Set `WHATSAPP_FFMPEG_PATH` to its executable if needed. Video and animated sticker delivery also depend on the source codecs and WhatsApp restrictions.

## Accounts and data

Use `auth --session personal` and `auth --session work` to link separate accounts. Session names are case-insensitive and contain 1-64 letters, digits, underscores, or hyphens, beginning with a letter or digit. The default name is `default`.

Default data roots:

| Platform | Path |
| --- | --- |
| Windows | `%LOCALAPPDATA%\NextsAI\whatsapp-skill` (falls back to `%APPDATA%`) |
| macOS | `~/Library/Application Support/NextsAI/whatsapp-skill` |
| Linux | `${XDG_STATE_HOME:-~/.local/state}/nexts/whatsapp-skill` |

`WHATSAPP_SKILL_DATA_DIR` overrides the entire data root. `sessions/session-<name>` contains credentials, and `cache/<name>` contains the WhatsApp Web cache. Keep both outside Hub source directories and skill packages. Separate installations can reuse accounts through the same default data root.

When no local session exists, `status` does not launch a browser. For an existing session, it connects to validate authentication. An expired session returns `authenticated: false` without implicitly prompting for a QR scan. Network failures return errors and must not be interpreted as a confirmed logout.

`logout --session NAME` calls WhatsApp's logout API, and LocalAuth removes that session's local credentials. On network failure, it preserves local data and reports failure. To revoke access while the computer is offline, remove the corresponding device under Linked Devices on the phone. If the user requests local cleanup, first verify that the session's process has stopped, then remove only its `session-NAME` directory.

## Troubleshooting

- `DEPENDENCY_MISSING`: run `npm ci` inside the current skill directory.
- `AUTH_REQUIRED`: run `auth` for the same session and have the user scan the QR code.
- `TIMEOUT`: check network access, the Chrome path, and WhatsApp Web connectivity. Increase `--timeout` if appropriate. If a change may already have been submitted, verify the result before retrying.
- Browser profile already in use: stop another command or `listen` process for the same account. Do not terminate other accounts' or the user's browsers.
- Group or channel operation rejected: check admin or owner privileges and each participant's result.
- Media download failed: the file may have expired or not yet synchronized. Existing destination files are never overwritten; choose a new path.
- `listen --download-dir` creates filenames from a hash of the message ID and the actual MIME type, never from remote filenames or message text. Unknown types use `.bin`; results still include the MIME type.

Maintainers can run `npm test` without a WhatsApp account to validate command routing, inputs, data conversion, and lifecycle behavior. Real QR authentication, delivery, admin permissions, media codecs, and platform compatibility still require an authorized account.

The dependency audit is not clean. On 2026-12-06, npm reported 16 affected entries in the lockfile (11 high, 5 moderate), primarily inherited from Puppeteer and optional archive dependencies. These are dependency inventory alerts, not independently validated vulnerabilities in this skill. The package retains the browser dependency combination pinned by whatsapp-web.js; re-evaluate it when upstream publishes a compatible fix.
