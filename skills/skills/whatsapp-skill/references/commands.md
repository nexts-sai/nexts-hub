# Command reference

Run `node whatsapp_skill.js COMMAND ...` inside the skill directory. Tables below omit this prefix. `node whatsapp_skill.js COMMAND --help` returns the command's arguments and whether it changes WhatsApp.

All commands support `--session NAME` (alias `-s`). Result limits use `--limit N` (`-l`), defaulting to 20 with a range of 1-1000; `contacts`, `groups`, and `channels` return complete lists. `--timeout SECONDS` bounds connection and operation waits separately: 60 seconds by default, 120 for `auth`, and a maximum of 600. `listen` has a separate reception duration.

Identifiers: use an international phone number or `...@c.us` / `...@lid` for a person, `...@g.us` for a group, and `...@newsletter` for a channel. Phone numbers may contain `+`, spaces, parentheses, or hyphens. Do not substitute a person's name for a number. Resolve unknown recipients through `contacts`, `chats`, or `groups` rather than guessing. Every `MESSAGE_ID` must be the full `serializedId` from message output.

## Authentication and reading

| Command | Purpose |
| --- | --- |
| `auth` | Link and save the current session by scanning a QR code |
| `status` | Check the current session and return `authenticated` |
| `logout` | Log out of the current session |
| `chats` | List recent chats by last activity |
| `messages CHAT` | Read chat or channel messages |
| `search QUERY [--chat CHAT] [--page N]` | Search messages; defaults to page 1 |
| `contacts` | List saved personal contacts |
| `contact CONTACT` | Get contact information, about text, profile picture URL, and common groups |
| `profile-picture CONTACT_OR_GROUP` | Get the profile picture URL, or null when unavailable |
| `blocked` | List blocked contacts |

Messages include body, type, sender, timestamp, `hasMedia`, `location`, `vCards`, mentions, and poll fields when present. Search results use the actual conversation as `chatId`, including for outgoing messages.

## Messages and media

| Command | Arguments and behavior |
| --- | --- |
| `send DESTINATION [MESSAGE]` | Send text to a person, group, or channel; preserves the original phone-number interface |
| `send-group GROUP [MESSAGE]` | Send group text; the `@g.us` suffix may be omitted |
| `send-media CHAT FILE` | Send a local image, audio file, video, or document |
| `send-sticker CHAT FILE` | Convert an image or video to a sticker |
| `send-contact CHAT CONTACT...` | Send one or more WhatsApp contact cards |
| `send-location CHAT LATITUDE LONGITUDE` | Send a location; optional `--name`, `--address`, and `--url` |
| `reply MESSAGE_ID [TEXT]` | Reply to a specific message |
| `download MESSAGE_ID OUTPUT` | Download to a specified file; existing files are not overwritten |
| `listen [--seconds N] [--chat CHAT] [--download-dir DIR] [--include-self]` | Receive live events for 60 seconds by default, up to 86400 seconds; optionally filter a chat, download media, or include outgoing messages |

The text commands `send`, `send-group`, `reply`, and `channel-send` accept `--message-file FILE` instead of positional text. The file is read as UTF-8; do not provide both sources. File content is never executed by a shell. Prefer this option for complex or multiline messages.

Options for `send-media` and `send-sticker`:

- `--caption TEXT`: image or video caption.
- `--document`: send as a document, preserving file content.
- `--voice`: send audio as a voice message.
- `--gif`: send video in GIF-style form.
- `--hd`: send high-definition media.
- `--view-once`: send a view-once photo or video.
- `--sticker-name NAME` and `--sticker-author AUTHOR`: sticker metadata.

Document, voice, GIF, and sticker modes are mutually exclusive. Channels do not accept documents, contact cards, locations, or view-once content. WhatsApp determines which other media combinations are allowed. Use Google Chrome for video; animated stickers may also require FFmpeg.

Send results include `messageId` (the compatible short ID), `serializedId`, `to`, and `timestamp`. A successful API result does not mean the recipient has read the message.

### Mentions

The commands `send`, `send-group`, `reply`, `channel-send`, `send-media`, and `send-sticker` support mentions:

```sh
node whatsapp_skill.js send-group 120363123456789012@g.us 'Please review this, @14155551234' --mentions 14155551234
```

`--mentions` accepts comma-separated phone numbers or personal IDs. Include the corresponding `@number` in the body for readable mention text. For group mentions, use `--mention-groups FILE` with a JSON file such as:

```json
[{ "id": "120363123456789012@g.us", "subject": "Project group" }]
```

### Live reception

`listen` emits a `listening` event, then `message` or `vote` events, and finally `complete`. Each line is a separate JSON object. A `message` event contains the same message structure as `messages`. With `--download-dir`, it also includes the media path or an individual download error. By default, only newly received messages are included; use `--include-self` for outgoing messages. The command does not mark messages as read or reply automatically.

## Contacts and chat settings

| Command | Purpose |
| --- | --- |
| `block CONTACT` | Block a contact |
| `unblock CONTACT` | Unblock a contact |
| `mute CHAT [--until ISO_DATE]` | Mute indefinitely by default; channel mute has no expiry option |
| `unmute CHAT` | Unmute a chat or channel |
| `set-status [TEXT]` | Set the account's about/status text; supports `--message-file FILE` |

## Groups

| Command | Purpose |
| --- | --- |
| `groups` | List groups and participant counts |
| `group-info GROUP` | Get metadata, owner, members, and admin status |
| `group-create TITLE [CONTACT...]` | Create a group without automatically inviting people who cannot be added |
| `group-join INVITE` | Join using an invitation code or `https://chat.whatsapp.com/...` URL |
| `group-invite-info INVITE` | Inspect an invitation |
| `group-invite GROUP` | Get the current invitation code and URL |
| `group-revoke-invite GROUP` | Revoke the current invitation |
| `group-subject GROUP TEXT` | Change the group name |
| `group-description GROUP TEXT` | Change the description; an empty string clears it |
| `group-settings GROUP SETTING MODE` | SETTING: `messages`, `info`, or `add-members`; MODE: `admins` or `all` |
| `group-add GROUP CONTACT... [--invite]` | Add members; only `--invite` permits sending additional invitations to people with privacy restrictions |
| `group-remove GROUP CONTACT...` | Remove members |
| `group-promote GROUP CONTACT...` | Promote members to admins |
| `group-demote GROUP CONTACT...` | Demote admins to ordinary members |
| `group-picture GROUP FILE` | Set the group picture |
| `group-delete-picture GROUP` | Remove the group picture |
| `group-requests GROUP` | List membership requests |
| `group-approve GROUP CONTACT...` | Approve requests from specific people |
| `group-reject GROUP CONTACT...` | Reject requests from specific people |
| `group-leave GROUP` | Leave the group as the current account |

Management operations require the appropriate privileges. Batch participant operations can partially succeed. Inspect each result instead of retrying the entire batch.

## Polls and reactions

| Command | Purpose |
| --- | --- |
| `react MESSAGE_ID EMOJI` | Add a reaction; an empty string removes it |
| `poll CHAT QUESTION OPTION... [--multiple]` | Create a poll with 2-12 distinct options; single-choice by default |
| `vote MESSAGE_ID [OPTION...]` | Vote using exact option text; omit options to withdraw the selection |
| `poll-votes MESSAGE_ID` | Retrieve voters and their selected options |

Example:

```sh
node whatsapp_skill.js poll 120363123456789012@g.us 'Which day works for the meeting?' 'Monday' 'Tuesday' --multiple
node whatsapp_skill.js vote false_120363123456789012@g.us_ABC 'Monday'
```

Replace example IDs with actual `serializedId` values. Voting validates that options exist, are distinct, and respect single-choice restrictions.

## Channels

| Command | Purpose |
| --- | --- |
| `channels` | List channels cached for the current account |
| `channel-search [QUERY] [--countries CN,US] [--view N] [--skip-subscribed]` | Search the directory; view: 0 recommended, 1 trending, 2 popular, 3 new. Results depend on region and account |
| `channel-info CHANNEL` | Get channel information |
| `channel-invite-info INVITE` | Inspect a channel by code or `https://whatsapp.com/channel/...` URL |
| `channel-create TITLE [--description TEXT] [--picture FILE]` | Create a channel and return its ID and invitation link |
| `channel-follow CHANNEL` | Subscribe |
| `channel-unfollow CHANNEL` | Unsubscribe |
| `channel-send CHANNEL [TEXT]` | Publish text; supports `--message-file` and user/group mentions |
| `channel-messages CHANNEL` | Read channel messages |
| `channel-subscribers CHANNEL` | Get subscribers who are in the contact list and their roles; upstream does not return all subscribers |
| `channel-set CHANNEL subject TEXT` | Change the channel name |
| `channel-set CHANNEL description TEXT` | Change the description |
| `channel-set CHANNEL reactions 0\|1\|2` | Configure reactions: 0 none, 1 basic, 2 all |
| `channel-picture CHANNEL FILE` | Set the channel picture |
| `channel-seen CHANNEL` | Mark the channel as read |
| `channel-admin-invite CHANNEL CONTACT [--comment TEXT]` | Invite a contact to become an admin |
| `channel-admin-accept CHANNEL` | Accept an admin invitation for the current account |
| `channel-admin-revoke CHANNEL CONTACT` | Revoke an admin invitation |
| `channel-admin-demote CHANNEL CONTACT` | Remove an admin role |
| `channel-transfer CHANNEL NEW_OWNER [--dismiss-self]` | Transfer ownership to an existing admin; optionally remove the current account's admin role |
| `channel-delete CHANNEL` | Delete a channel owned by the current account |

Use `send-media CHANNEL FILE` for channel media, `send-sticker` for stickers, `poll` for polls, `react` for reactions, and `mute` / `unmute` for notifications. WhatsApp determines read-only access, creation eligibility, and admin permissions.

## Unsupported features

There are no `send-buttons`, `send-list`, or community operations. Buttons and lists are deprecated upstream, and communities remain unimplemented in its supported-features table.
