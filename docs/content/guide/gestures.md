---
title: Gestures
description: What a reviewer can do with the pointer and the keyboard while movemode is on, and how reordering, free placement and snapping decide where an element lands.
navigation:
  order: 3
icon: i-lucide-mouse-pointer-click
---

| Gesture                  | Result                                                           |
| ------------------------ | ---------------------------------------------------------------- |
| Click                    | Selects the element                                              |
| Drag onto a line         | Reorders the element, or moves it into another container         |
| Drag to open space       | Places it there and snaps to the edges and centers around it     |
| Shift while dragging     | Keeps to a straight line and snaps from 12px away instead of 6px |
| Alt while dragging       | Always places it, even over a sibling                            |
| Ctrl or ⌘ while dragging | Drops it inside what is under the pointer                        |
| Arrow keys               | Move it one place, or with Alt nudge it 1px (10px with Shift)    |
| Double-click, or Enter   | Edits its text                                                   |
| Backspace                | Deletes it                                                       |
| Shift Enter              | Selects the parent                                               |
| Ctrl or ⌘ Z              | Undoes. Add Shift to redo                                        |
| Escape                   | Clears the selection. With nothing selected, calls `onLeave`     |

## Reorder or place

A drag does one of two things, and the pointer decides which.

Near the gap between two siblings, a line shows where the element goes. A drop there reorders it: the element takes that place in the document, and its siblings make room. The agent reads this as `Moved`.

Away from any gap, the element follows the pointer. A drop there places it: the element keeps its place in the document and only sits somewhere else. The agent reads this as `Placed freely`.

Alt always places, for when the pointer is over a sibling and you don't want a reorder. Ctrl or ⌘ drops the element inside the container under the pointer.

## Snapping

A placed element snaps when one of its edges or its center comes within 6px of an edge or center of something around it: its siblings and the element that holds it. A pink guide shows what it lined up with.

The agent gets the alignment, not only the pixels. "Aligned its right edge with the right edge of the element that holds it" becomes a layout rule that holds at any width.

## Shift

Shift locks the drag to the axis it has moved along the most, so the other axis stays at exactly 0. Guides reach 12px instead of 6px, so an edge is easier to catch.

You can press or release Shift, Alt, Ctrl and ⌘ in the middle of a drag. They apply at once.

## Keyboard

Every pointer gesture has a key. Arrow keys move the selected element one place among its siblings. Alt with the arrow keys nudges it 1px, or 10px with Shift. Enter edits the text, and Shift Enter selects the parent, which is how you reach a whole group.

Give the tool a `say` function and write its text into a live region. A screen reader then announces each step, such as "Moved to 2 of 3 in div".
