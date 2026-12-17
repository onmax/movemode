---
title: Introduction to movemode
description: movemode lets a reviewer move, place, reword and delete elements on a rendered page, and describes each change so a coding agent can make it in the source.
navigation:
  order: 1
  title: Introduction
icon: i-lucide-book-open
---

An agent wrote a page, and the button sits in the wrong place. Saying where it should go takes a sentence that the agent can still misread. Dragging it there takes a second.

movemode gives the page that drag. The reviewer moves things in the browser, and nothing is saved. Your app reads what changed as data and as text, and sends it to the agent that owns the source.

## What it does

| The reviewer                 | The agent reads                                                   |
| ---------------------------- | ----------------------------------------------------------------- |
| Drags an element onto a line | `Moved`, with its new place and the elements before and after it  |
| Drags it into open space     | `Placed freely`, with the edges it lines up with and the distance |
| Changes its text             | `Text`, with the old and the new text                             |
| Deletes it                   | `Removed`                                                         |

One element gets one change, however many times it moved. Each change compares the element with the page as it was published.

## The pieces

| Piece                 | What it does                                                                         |
| --------------------- | ------------------------------------------------------------------------------------ |
| `mountMove(options)`  | Puts the tool on the current page, in a shadow root of its own                       |
| `createMoveTool(env)` | The tool alone. You give it the layer to draw in and the way to name elements        |
| `createTargets()`     | Names elements with a selector and a label, and finds them again in a later version  |
| `MOVE_CSS`            | The styles of the outlines, the guides and the small toolbar of the selected element |
| `movemode/change`     | `MoveChangeSchema`, `formatMoveChange` and `MOVE_GUIDE`. It runs without a DOM       |

## Which one you need

| You have                                         | Use                                       | Page                                |
| ------------------------------------------------ | ----------------------------------------- | ----------------------------------- |
| Your own page, or a preview in the same document | `mountMove`                               | [Installation](/guide/installation) |
| A preview in a sandboxed frame                   | `createMoveTool` and `createTargets`      | [Sandboxed frames](/guide/frames)   |
| A server that receives changes from a browser    | `MoveChangeSchema` and `formatMoveChange` | [Changes](/guide/changes)           |

## What it leaves out

These choices are deliberate:

- It does not write to your source. The agent does, from the description.
- It has no toolbar of its own, apart from the small one on the selected element. You decide where the Move button and the list of changes go. The [playground](/playground) shows one way.
- It does not save anything. A reload shows the published page again.
- It does not resize elements or change their styles.

## Next

Read [Installation](/guide/installation), then [Gestures](/guide/gestures) and [Changes](/guide/changes).
