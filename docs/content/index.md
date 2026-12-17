---
title: movemode
description: Move elements on a rendered page and get a description a coding agent can apply to the source.
layout: home
seo:
  title: movemode · Move it on the page, the agent gets the change
---

::movemode-hero

# Move it on the page. The agent gets the change.

A reviewer drags a button to the right edge of its row. The page changes only in their browser, and your app gets a validated object and a few lines for the agent that owns the source.

::

## What your app gets

The reviewer placed the second button of a row at its right edge. `formatMoveChange` wrote this for the agent:

```text
Element: a "See a sample report" `body > div > main > section:nth-of-type(1) > div > div > a:nth-of-type(2)` (class "btn", href "#")
Placed freely: aligned its right edge with the right edge of the element that holds it, div "Start free See a sample report" `body > div > main > section:nth-of-type(1) > div > div`. At this width that is 244px right from where it was. This is a position, not a reorder: its place in the document stays the same.
Box: 163×36 at 251,424 → 163×36 at 495,424 (page px, 1280px wide viewport)
```

A reorder says which place the element has now and what sits before and after it. A free placement says what it lines up with, so the agent writes a layout rule that holds at any width and uses the pixels only to check the result.

Read [Changes](/guide/changes) for each line and for the schema that checks a change on a server.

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

`mountMove` draws in a shadow root of its own, so the page's styles and yours stay apart. See [Installation](/guide/installation).

## What a reviewer can do

Drag an element onto a line to reorder it, or into open space to place it there. It snaps to the edges and centers around it, and Shift keeps it on a straight line. A double-click edits the text, and Backspace deletes the element. Every step can be undone.

Read [Gestures](/guide/gestures) for the full list.

## Made for sandboxed previews

`createMoveTool` uses nothing outside its own function body. A host that shows untrusted HTML in a sandboxed frame writes the function into the frame as text. The page at the top and the [playground](/playground) run in a sandboxed frame.

Read [Sandboxed frames](/guide/frames).
