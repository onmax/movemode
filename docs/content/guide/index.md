---
title: Introduction to movemode
description: How movemode lets reviewers edit a rendered page in the browser and send changes to a coding agent.
navigation:
  order: 1
  title: Introduction
icon: i-lucide-book-open
---

movemode lets a reviewer move, place, edit, and delete elements on a rendered page. Nothing is saved to the source. Your app reads each change as data and as text for a coding agent.

## What it produces

| Reviewer action       | Agent output                                   |
| --------------------- | ---------------------------------------------- |
| Drag onto a drop line | `Moved`, with the new position and neighbors   |
| Drag into open space  | `Placed freely`, with snapped edges and offset |
| Edit text             | `Text`, with old and new text                  |
| Delete                | `Removed`                                      |

Each edited element produces one change compared against the published page, even after multiple drags.

## Package exports

| Export                | Purpose                                                                                          | Guide                                      |
| --------------------- | ------------------------------------------------------------------------------------------------ | ------------------------------------------ |
| `mountMove(options)`  | Mounts the tool on the current page in its own shadow root                                       | [Installation](/guide/installation)        |
| `createMoveTool(env)` | Core tool for custom setups or sandboxed frames; you pass the layer and naming helpers           | [Sandboxed frames](/guide/frames)          |
| `createTargets()`     | Generates element selectors and labels, and finds them in a later version of the page            | [Sandboxed frames](/guide/frames)          |
| `MOVE_CSS`            | Styles for outlines, alignment guides, and the selected element's toolbar                        | [Installation](/guide/installation#colors) |
| `movemode/change`     | `MoveChangeSchema`, `formatMoveChange`, and `MOVE_GUIDE`; runs without a DOM, suited for servers | [Changes](/guide/changes)                  |

## What it does not do

- It does not edit your source. Your coding agent applies changes from the text output.
- It has no host toolbar, only a small toolbar on the selected element. You build your own Move toggle and change list, as in the [playground](/playground).
- It does not save changes. Reloading restores the published page.
- It does not resize elements or change their styles.

Start with [Installation](/guide/installation), then read [Gestures](/guide/gestures) and [Changes](/guide/changes).
