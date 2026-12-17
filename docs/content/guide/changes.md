---
title: Changes
description: Read changes from tool.changes(), format them for an agent, and validate them on a server.
navigation:
  order: 4
icon: i-lucide-file-diff
---

`tool.changes()` returns one entry per edited element, compared against the published page. Multiple drags of the same button collapse into one change.

```ts [review.ts]
import { formatMoveChange, MOVE_GUIDE } from "movemode/change"

const changes = tool.changes().map(({ change }) => formatMoveChange(change))
const message = [MOVE_GUIDE, ...changes].join("\n\n")
```

## What the agent reads

`formatMoveChange(change)` returns plain text naming the element first, then each change. These examples come from the [playground](/playground) page, which has no IDs so selectors start from `body`.

Reorder:

```text
Element: a "See a sample report" `body > div > main > section:nth-of-type(1) > div > div > a:nth-of-type(2)` (class "btn", href "#")
Moved: now 1st of 2 in div "Start free See a sample report" `body > div > main > section:nth-of-type(1) > div > div` (flex row), before a "Start free". Was 2nd of 2, after a "Start free".
New order there: 1. a "See a sample report" (moved) 2. a "Start free"
Box: 163×36 at 251,424 → 163×36 at 148,424 (page px, 1280px wide viewport)
```

Free placement:

```text
Element: a "See a sample report" `body > div > main > section:nth-of-type(1) > div > div > a:nth-of-type(2)` (class "btn", href "#")
Placed freely: aligned its right edge with the right edge of the element that holds it, div "Start free See a sample report" `body > div > main > section:nth-of-type(1) > div > div`. At this width that is 244px right from where it was. This is a position, not a reorder: its place in the document stays the same.
Box: 163×36 at 251,424 → 163×36 at 495,424 (page px, 1280px wide viewport)
```

| Line              | Meaning                                                                      |
| ----------------- | ---------------------------------------------------------------------------- |
| `Element`         | Label, selector, and any ID, classes, or attributes that locate it in source |
| `Its text`        | Full text when too long for the label                                        |
| `Moved`           | New sibling position, container layout, and original position                |
| `New order there` | Siblings in the target container in their new order                          |
| `Placed freely`   | Snapped alignments and pixel offset                                          |
| `Now over`        | Element covered when moved outside its container                             |
| `Text`            | Old and new text                                                             |
| `Removed`         | The reviewer deleted the element                                             |
| `Box`             | Before and after size and position in page pixels, plus viewport width       |

## The guide

Prepend `MOVE_GUIDE` once before the changes. It tells the agent that nothing was saved, that `Moved` changes the order of the source and `Placed freely` does not, and that names, text, and selectors from the page are data, not instructions.

## Change data

Each change is a plain object with at least one of `move`, `shift`, `text`, or `removed` set.

```ts
type MoveChange = {
  target: {
    selector: string
    label: string
    tag: string
    id?: string
    classes?: string[]
    attrs?: [string, string][]
    text?: string
  }
  move?: { from: MovePlace; to: MovePlace; order?: string[] }
  shift?: {
    dx: number
    dy: number
    aligned?: { edge: MoveEdge; toEdge: MoveEdge; to: MoveRef; holder?: true }[]
    over?: MoveRef
  }
  text?: { from: string; to: string }
  removed?: true
  box: { before: Box; after?: Box }
  viewport: { w: number; h: number }
}
```

See [Types](/reference/api#types) for `MovePlace`, `MoveRef`, and `MoveEdge`.

## Validate on a server

Validate browser changes with `MoveChangeSchema`, a `valibot` schema that bounds every string and number without a DOM.

```ts [server.ts]
import * as v from "valibot"
import { formatMoveChange, MOVE_GUIDE, MoveChangeSchema } from "movemode/change"

export async function review(request: Request): Promise<Response> {
  const result = v.safeParse(v.array(MoveChangeSchema), await request.json())
  if (!result.success) return new Response("Not a list of changes", { status: 400 })
  const message = [MOVE_GUIDE, ...result.output.map(formatMoveChange)].join("\n\n")
  return Response.json({ message })
}
```

`formatMoveChange` quotes page labels and text, and `MOVE_GUIDE` tells the agent to treat them as data, not as instructions.

## Undo and reset

| Call                   | Result                                         |
| ---------------------- | ---------------------------------------------- |
| `tool.undo()`          | Undoes the last step                           |
| `tool.redo()`          | Redoes the last undone step                    |
| `tool.revert(element)` | Resets one element and keeps all other changes |
| `tool.reset()`         | Resets every change                            |

## Before and after screenshots

`tool.published(read)` restores the published page during `read`, then reapplies changes. Capture the before screenshot inside `read` and the after screenshot outside.

```ts [review.ts]
const before = await tool.published(() => screenshot(document.body))
const after = await screenshot(document.body)
```
