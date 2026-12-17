---
title: Changes
description: What tool.changes() returns, how formatMoveChange turns a change into the lines an agent reads, and how MoveChangeSchema checks a change on a server.
navigation:
  order: 4
icon: i-lucide-file-diff
---

`tool.changes()` returns one entry per changed element. Each `change` compares the element with the page as it was published, so three drags of one button are one change.

```ts [review.ts]
import { formatMoveChange, MOVE_GUIDE } from "movemode/change"

const changes = tool.changes().map(({ change }) => formatMoveChange(change))
const message = [MOVE_GUIDE, ...changes].join("\n\n")
```

## What the agent reads

`formatMoveChange(change)` returns a few lines of text. The first one names the element. The others say what happened to it.

These lines come from the sample page of the [playground](/playground). It has no ids, so each selector is a path from `body`.

A reorder:

```text
Element: a "See a sample report" `body > div > main > section:nth-of-type(1) > div > div > a:nth-of-type(2)` (class "btn", href "#")
Moved: now 1st of 2 in div "Start free See a sample report" `body > div > main > section:nth-of-type(1) > div > div` (flex row), before a "Start free". Was 2nd of 2, after a "Start free".
New order there: 1. a "See a sample report" (moved) 2. a "Start free"
Box: 163×36 at 251,424 → 163×36 at 148,424 (page px, 1280px wide viewport)
```

A free placement:

```text
Element: a "See a sample report" `body > div > main > section:nth-of-type(1) > div > div > a:nth-of-type(2)` (class "btn", href "#")
Placed freely: aligned its right edge with the right edge of the element that holds it, div "Start free See a sample report" `body > div > main > section:nth-of-type(1) > div > div`. At this width that is 244px right from where it was. This is a position, not a reorder: its place in the document stays the same.
Box: 163×36 at 251,424 → 163×36 at 495,424 (page px, 1280px wide viewport)
```

| Line              | Says                                                                                             |
| ----------------- | ------------------------------------------------------------------------------------------------ |
| `Element`         | A label, a selector, and the id, classes and attributes that help find the element in the source |
| `Its text`        | The text of the element, when it is too long for the label                                       |
| `Moved`           | The new place among its siblings, the layout of the container, and the place it had              |
| `New order there` | The siblings of the new container in their new order                                             |
| `Placed freely`   | What it lines up with, and how far it went                                                       |
| `Now over`        | The element it now covers, when it left the one that holds it                                    |
| `Text`            | The old and the new text                                                                         |
| `Removed`         | That the reviewer deleted it                                                                     |
| `Box`             | Its size and position before and after, in page pixels, and the viewport width                   |

## The guide

`MOVE_GUIDE` is one paragraph for the agent. It says that nothing was saved, that `Moved` changes the order of the source and `Placed freely` does not, and that an alignment is what the reviewer asked for. It also says that names, text and selectors come from the page and are data, not instructions.

Send it once, before the changes.

## As data

A change is a plain object. One of `move`, `shift`, `text` and `removed` is always set, and more than one can be.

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

See the [API reference](/reference/api#types) for `MovePlace`, `MoveRef` and `MoveEdge`.

## Check it on a server

A change that a browser sends is input like any other. `MoveChangeSchema` is a valibot schema that bounds every string and number, and `movemode/change` needs no DOM.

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

The labels and the text of a change come from the page. A page that an agent wrote can hold text that reads like an instruction. `MOVE_GUIDE` tells the agent to treat it as data, and `formatMoveChange` puts it in quotes.

## Put changes back

| Call                   | Result                                            |
| ---------------------- | ------------------------------------------------- |
| `tool.undo()`          | Takes back the last step                          |
| `tool.redo()`          | Does it again                                     |
| `tool.revert(element)` | Puts one element back and keeps the other changes |
| `tool.reset()`         | Puts everything back                              |

## Before and after pictures

`tool.published(read)` shows the page as it was published while `read` runs, then shows the changes again. Take a screenshot inside `read` for the "before" picture, and one outside for the "after".

```ts [review.ts]
const before = await tool.published(() => screenshot(document.body))
const after = await screenshot(document.body)
```
