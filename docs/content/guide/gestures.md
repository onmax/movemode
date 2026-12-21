---
title: Gestures
description: Pointer and keyboard controls for selecting, moving, editing, and deleting elements.
navigation:
  order: 3
icon: i-lucide-mouse-pointer-click
---

Pointer and keyboard controls while Design is on.

| Gesture                      | Result                                                    |
| ---------------------------- | --------------------------------------------------------- |
| Click                        | Select an element                                         |
| Drag from blank space        | Draw a selection box around whole elements                |
| Shift + click                | Add or remove an element from the selection               |
| Drag selected items          | Move the group together, keeping their spacing            |
| Drag onto a line             | Reorder or move into another container                    |
| Drag to open space           | Place freely and snap to nearby edges and centers         |
| Shift + drag                 | Lock to one axis, snap at 12px instead of 6px             |
| Alt + click                  | Duplicate the clicked element                             |
| Option/Alt + drag            | Drag a copy and leave the original in place               |
| Ctrl or ⌘ + drag             | Drop inside the element under the pointer                 |
| Arrow keys                   | Move one place. With Alt, nudge 1px, or 10px with Shift   |
| Ctrl or ⌘ + Alt + Arrow keys | Resize by 1px, or 10px with Shift                         |
| Tab or Shift + Tab           | Select the next or previous sibling                       |
| Enter                        | Edit text; on an element without text, select its child   |
| F6                           | Move focus between the page and the element's bar         |
| Double-click                 | Edit text where there is text, else select the parent     |
| Shift + Enter                | Select the parent                                         |
| Ctrl or ⌘ + D                | Duplicate the selection                                   |
| D                            | Turn Design on or off, with the dock                      |
| S                            | Open or close the style panel                             |
| Backspace or Delete          | Delete                                                    |
| Ctrl or ⌘ + Z                | Undo. Add Shift to redo                                   |
| Escape                       | Clear selection, or call `onLeave` if nothing is selected |

## Reorder or place

Near a gap between siblings, a drop line shows where the element lands. Dropping reorders it in the DOM, reported as `Moved`.

Away from a gap, the element follows the pointer. Dropping keeps its DOM order and shifts its position, reported as `Placed freely`.

Hold Option on Mac or Alt on Windows and Linux while dragging to move a copy. Release the pointer before the key to keep the copy. Press Escape to cancel. A single undo removes the whole copy, even for a group.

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

## The card

A selected element gets a dark floating card beside it. Its buttons are **Text**, **Style**, **Duplicate** and **Delete**, each with the shortcut above. A small tab under the card holds four more:

| Button  | Result                                                                            |
| ------- | --------------------------------------------------------------------------------- |
| Parent  | Select the element that holds this one (Shift + Enter or double-click)            |
| Child   | Go back to the element you climbed from, otherwise select the first child (Enter) |
| Earlier | Move one place earlier among the siblings (Arrow keys)                            |
| Later   | Move one place later among the siblings (Arrow keys)                              |

Tab and Shift + Tab only select the next or previous sibling; they move nothing.

## The style panel

**Style**, or `S`, opens a panel on the card. It edits the selection's display, flex direction, gap, justify and align, size, font size, weight, line height, tracking, text align, text color, background, opacity, and border color, width, style and radius. Fields that do not apply, such as text fields on an element without words, are left out. Colors can be picked from the colors the page already uses.

The selection also shows resize handles and its padding and margin as zones to drag, as Figma does. Equal sides move together; hold Alt to edit one side.

Each edit is one undo step and reaches the agent as a `Style` line with the old and new value. Pass `panel: false` to `mountMove` or `createMoveTool` to leave the panel and its button out and draw your own with `tool.setStyle(element, prop, value)`, which ignores a bad value, and `tool.styleOf(element)`, which returns the computed values the panel edits.

## Text editing

Enter or the **Text** button edits the words in place. The page's own handlers do not see the keys. Enter keeps the text and Escape cancels. Shift + Enter adds a line break in a block. Pasting inserts plain text.

A strip of formatting buttons appears while editing:

| Shortcut              | Result        |
| --------------------- | ------------- |
| Ctrl or ⌘ + B         | Bold          |
| Ctrl or ⌘ + I         | Italic        |
| Ctrl or ⌘ + U         | Underline     |
| Ctrl or ⌘ + Shift + X | Strikethrough |
| Ctrl or ⌘ + K         | Link          |

Link opens a field: paste an address, or leave it empty to remove the link. Formatting reaches the agent as a `Formatting` line in inline Markdown.

## Duplicate and delete

Ctrl or ⌘ + D, or **Duplicate**, puts a copy next to the original as one undo step. The copy and anything done to it reach the agent as `Duplicated`, with `On the copy` for edits to the copy. Deleting a copy leaves nothing to report. Backspace, Delete or **Delete** removes the element, reported as `Removed`.

## Keyboard and screen readers

With nothing selected, Enter selects the element that has the focus, or else the first element on the page. Use Shift + Enter to select a parent container, or Tab to walk the siblings. F6 moves the focus from the page into the selected element's bar and back, and says where it went.

Pass a `say` callback that writes to a live region so screen readers announce each step, such as `"Moved to 2 of 3 in div"`.
