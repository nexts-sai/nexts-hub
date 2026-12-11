---
name: screen-context
description: Read what is on the user's screen to answer questions about the app, document or error they are looking at.
---

# Screen Context

Use these tools when the user refers to something on their screen ("this error",
"this page", "the document I have open", "how do I do this here") or when seeing
their current window would clearly improve the answer.

## Workflow

1. Call `read_screen` first. It returns the topmost application window as a
   compact tree such as `<Button id=4 name="Save"/>`. The element marked
   `origin` (usually also `focused`) is where the user is working.
   `textLength=shown/total` means the text was shortened; call again with
   `detail: "large"` if you need more of it.
2. If the user means a different window, call `list_windows` and pass its id.
3. Call `look_at_screen` only when the tree is empty or the content is visual
   (images, charts, canvas apps, games, video). It needs a vision model.
4. To show the user where to click or look ("where is…", "how do I…" in an
   app), call `point_at` with the element id from the latest `read_screen`
   (or x/y from 0 to 1000 on the latest `look_at_screen` image) and a short
   label in the user's language. Point at one step at a time and say in your
   answer what they should do there.
5. The screen changes between turns. Read it again instead of relying on an
   earlier result when the current state matters.

## Rules

- Answer about what you actually read. Do not mention the tree format, element
  ids or these tools unless the user asks.
- A result with `withheld` is a password manager or credential prompt. Tell the
  user you cannot look at that window; never ask them to paste secrets.
- These tools only read and point. `point_at` never moves the mouse. To click or type in an app, use the Computer Use
  plugin if it is enabled.
