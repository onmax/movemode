---
title: Gestures
description: Pointer and keyboard controls for selecting, moving, editing, and deleting elements.
navigation:
  order: 3
icon: i-lucide-mouse-pointer-click
---

Pointer and keyboard controls while movemode is on.

| Gesture               | Result                                                    |
| --------------------- | --------------------------------------------------------- |
| Click                 | Select an element                                         |
| Drag from blank space | Draw a selection box around whole elements                |
| Shift + click         | Add or remove an element from the selection               |
| Drag selected items   | Move the group together, keeping their spacing            |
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

Near a gap between siblings, a drop line shows where the element lands. Dropping reorders it in the DOM, reported as `Moved`.

Away from a gap, the element follows the pointer. Dropping keeps its DOM order and shifts its position, reported as `Placed freely`.

Shift, Alt, Ctrl, and ⌘ apply right away when pressed or released mid-drag.

## Multi-select

Drag from blank space to draw a selection box around whole elements, or Shift-click to toggle members in and out. Drag any selected item to translate the group together while keeping their spacing, or use the Arrow keys to nudge the group by 1px (10px with Shift).

- A group drag counts as one undo step.
- Escape clears the selection.
- A parent and its descendant cannot be selected together.
- Groups do not reorder; dragging a group only shifts positions.

When one element is selected, every single-element gesture works as before.

## Snapping

A placed element snaps when an edge or center comes within 6px of a nearby element, or within 12px of its container. A pink guide shows the match.

Pass `snap` to `mountMove` (or to `createMoveTool`) to change those 6px. A page for quick drafts, where nothing needs to line up to the pixel, can use `snap: 2` so only an almost exact match pulls; a design tool can keep the default or go higher, and `snap: 0` turns snapping off. The container's reach and Shift's reach stay at twice the number.

The agent receives both the snapped alignment and the pixel offset, so it can write a layout rule that holds at any width.

Hold Shift to lock to the axis you moved along most, keeping the other at 0, and extend every guide to 12px.

## Keyboard and screen readers

Use Shift + Enter to select a parent container.

Pass a `say` callback that writes to a live region so screen readers announce each step, such as `"Moved to 2 of 3 in div"`.
