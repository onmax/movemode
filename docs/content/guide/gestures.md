---
title: Gestures
description: Pointer and keyboard controls for moving, placing, editing, and deleting elements.
navigation:
  order: 3
icon: i-lucide-mouse-pointer-click
---

Pointer and keyboard controls while movemode is on.

| Gesture               | Result                                                    |
| --------------------- | --------------------------------------------------------- |
| Click                 | Select the element                                        |
| Drag onto a line      | Reorder or move into another container                    |
| Drag to open space    | Place freely and snap to nearby edges and centers         |
| Shift + drag          | Lock to one axis, snap at 12px instead of 6px             |
| Alt + drag            | Place freely, even over a sibling                         |
| Ctrl or ⌘ + drag      | Drop inside the element under the pointer                 |
| Arrow keys            | Move one place. With Alt, nudge 1px, or 10px with Shift   |
| Double-click or Enter | Edit text                                                 |
| Backspace             | Delete                                                    |
| Shift + Enter         | Select parent                                             |
| Ctrl or ⌘ + Z         | Undo. Add Shift to redo                                   |
| Escape                | Clear selection, or call `onLeave` if nothing is selected |

## Reorder or place

Near a gap between siblings, a drop line shows where the element lands. Dropping there reorders it in the DOM, reported as `Moved`.

Away from any gap, the element follows the pointer. Dropping there keeps its DOM order and shifts its position, reported as `Placed freely`.

Shift, Alt, Ctrl, and ⌘ apply immediately when pressed or released mid-drag.

## Snapping

A placed element snaps when one of its edges or its center comes within 6px of an edge or center of an element around it, or within 12px of the element that holds it. A pink guide shows the match.

The agent gets the snapped alignment along with the pixels, so it can write a layout rule that holds at any width.

With Shift held, the drag locks to the axis it has moved along most, keeping the other axis at 0. Every guide then reaches 12px.

## Keyboard and screen readers

Every pointer action has a keyboard shortcut above. Use Shift + Enter to select a parent container.

Pass a `say` callback that writes to a live region so screen readers announce each step, such as `"Moved to 2 of 3 in div"`.
