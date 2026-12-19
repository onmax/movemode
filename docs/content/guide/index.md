---
title: Introduction to movemode
description: Move, edit, and delete elements on a rendered page and hand structured changes to a coding agent.
navigation:
  order: 1
  title: Introduction
icon: i-lucide-book-open
---

Reviewers move, edit, and delete elements on a rendered page without touching the source. Your app reads each change as data and plain text for a coding agent.

## What it produces

| Action                | Agent output                                   |
| --------------------- | ---------------------------------------------- |
| Drag onto a drop line | `Moved`, with new position and neighbors       |
| Drag into open space  | `Placed freely`, with snapped edges and offset |
| Drag a selected group | `Placed freely` for each item, keeping spacing |
| Edit text             | `Text`, with old and new text                  |
| Delete                | `Removed`                                      |

Multiple edits to the same element collapse into one change against the published page.

## Package exports

| Export                | Purpose                                                                               | Guide                                      |
| --------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------ |
| `mountMove(options)`  | Mounts the tool on the page inside its own shadow root                                | [Installation](/guide/installation)        |
| `createMoveTool(env)` | Core tool for custom hosts or sandboxed frames; you pass the layer and naming helpers | [Sandboxed frames](/guide/frames)          |
| `createTargets()`     | Builds selectors and labels, and finds elements in later page versions                | [Sandboxed frames](/guide/frames)          |
| `MOVE_CSS`            | Styles for outlines, alignment guides, and the selection toolbar                      | [Installation](/guide/installation#colors) |
| `movemode/change`     | DOM-free `MoveChangeSchema`, `formatMoveChange`, and `MOVE_GUIDE` for servers         | [Changes](/guide/changes)                  |

## What it does not do

- It never writes to your source files. Your coding agent applies the text output.
- It ships the toolbar on a selected element and an optional dock with Design, Undo, Redo and Reset. Build your own change list, like the [playground](/playground).
- It does not persist edits. Reloading restores the published page.
- It does not resize elements, edit styles, or reorder a multi-selection.

Next: [Installation](/guide/installation), [Gestures](/guide/gestures), and [Changes](/guide/changes).
