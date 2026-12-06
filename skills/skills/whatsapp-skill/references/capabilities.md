# Upstream feature mapping

This table maps the [whatsapp-web.js supported features](https://github.com/wwebjs/whatsapp-web.js#supported-features) to this skill. The runtime dependency is pinned to **1.34.8**. Support means that the skill exposes the corresponding interface; account permissions, WhatsApp restrictions, media codecs, and live network conditions still apply.

| Upstream feature | Skill entry point |
| --- | --- |
| Multi-device | `auth` with LocalAuth; `--session` isolates accounts |
| Send messages | `send`, `send-group`, `channel-send` |
| Receive messages | `messages`, `search`, `listen` |
| Send images, audio, and documents | `send-media`; `--document` for documents and `--voice` for voice messages |
| Send video | `send-media`, requires Google Chrome; use `--gif` for GIF-style delivery |
| Send stickers | `send-sticker`, with author/name metadata; animated stickers may require FFmpeg |
| Receive images, audio, video, and documents | `download`, `listen --download-dir` |
| Send contact cards | `send-contact`, including multiple cards |
| Send locations | `send-location` |
| Send buttons | Deprecated upstream; no sending command is exposed |
| Send lists | Deprecated upstream; no sending command is exposed |
| Receive locations | The `location` field in `messages`, `search`, and `listen` |
| Reply to messages | `reply`, using the full `serializedId` |
| Join groups by invitation | `group-join`; inspect invitations with `group-invite-info` |
| Get group invitations | `group-invite`; revoke with `group-revoke-invite` |
| Modify group subject and description | `group-subject`, `group-description` |
| Modify group messaging and editing permissions | `group-settings` with `messages` or `info`; also supports `add-members` |
| Add group participants | `group-add`; explicitly use `--invite` to send invitations when needed |
| Remove group participants | `group-remove` |
| Promote or demote group admins | `group-promote`, `group-demote` |
| Mention users | `--mentions` on sending commands |
| Mention groups | `--mention-groups` with a JSON file |
| Mute or unmute chats | `mute`, `unmute`; also supports channels |
| Block or unblock contacts | `block`, `unblock`; list with `blocked` |
| Get contact information | `contacts`, `contact` |
| Get profile pictures | `profile-picture` and `contact` return URLs |
| Set account status text | `set-status` |
| React to messages | `react`; an empty string removes the reaction |
| Create polls | `poll`, with optional `--multiple` |
| Channels | List, search, follow, unfollow, create, publish, read, configure, set pictures, mute, manage admins, transfer ownership, and delete; see commands.md |
| Vote in polls | `vote`; omit options to withdraw a vote. `poll-votes` retrieves results, and `listen` receives vote updates |
| Communities | Listed as future support upstream; not implemented in this skill |

Additional group operations include creation, member details, profile pictures, leaving, and listing, approving, or rejecting membership requests.

The [reference skill](https://github.com/idanbeck/claude-skills/tree/main/whatsapp-skill) commands remain available: `auth`, `status`, `logout`, `send`, `send-group`, `chats`, `messages`, `search`, `contacts`, and `groups`. Core JSON fields are preserved, with full message IDs, media/location/poll fields, and diagnostic errors added.
