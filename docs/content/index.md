---
title: movemode
description: Move elements on a rendered page and get a description a coding agent can apply to the source.
layout: home
seo:
  title: movemode · Move it on the page, the agent gets the change
---

::movemode-hero

# Move it on the page. The agent gets the change.

Reviewers move, edit, and delete elements in the browser. Nothing is saved to the source. Your app gets validated data and plain text for a coding agent.

::

## What your app gets

After a reviewer drags a button to the right edge of its row, `formatMoveChange` writes this text:

```text
Element: a "See a sample report" `body > div > main > section:nth-of-type(1) > div > div > a:nth-of-type(2)` (class "btn", href "#")
Placed freely: aligned its right edge with the right edge of the element that holds it, div "Start free See a sample report" `body > div > main > section:nth-of-type(1) > div > div`. At this width that is 244px right from where it was. This is a position, not a reorder: its place in the document stays the same.
Box: 163×36 at 251,424 → 163×36 at 495,424 (page px, 1280px wide viewport)
```

Reorders list the element's new position and neighbors. Free placements name the edges it snapped to, so the agent writes a responsive layout rule and uses the pixel box to verify the result. See [Changes](/guide/changes) for every line and the server validation schema.

## Put it on a page

```ts [review.ts]
import { mountMove } from "movemode"
import { formatMoveChange, MOVE_GUIDE } from "movemode/change"

const tool = mountMove({ onLeave: () => tool.stop() })
tool.start()

// When the reviewer is done:
const changes = tool.changes().map(({ change }) => formatMoveChange(change))
const message = [MOVE_GUIDE, ...changes].join("\n\n")
```

`mountMove` draws inside its own shadow root, keeping its styles separate from the page. See [Installation](/guide/installation).

## Gestures

Drag onto a drop line to reorder, or into open space to place with alignment snapping. Double-click to edit text, press Backspace to delete, and undo any step. See [Gestures](/guide/gestures) for every shortcut.

## Sandboxed previews

`createMoveTool` references nothing outside its own body, so you can write it as text into a sandboxed `srcdoc` frame for untrusted HTML. Both the demo above and the [playground](/playground) run in sandboxed frames. See [Sandboxed frames](/guide/frames).
