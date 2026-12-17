---
title: Installation
description: Install movemode, mount it on a page, turn it on, and read what the reviewer changed.
navigation:
  order: 2
icon: i-lucide-download
---

Install `movemode` on a page you control.

```sh pm
pnpm add movemode
```

- ESM only.
- The package is at 0.x, so the API can still change.
- `movemode` runs in the browser with no runtime dependencies.
- `movemode/change` runs on Node 22.12+ with no DOM and depends only on `valibot`.

## Mount the tool

`mountMove` appends `<move-mode>` with its own shadow root and returns the tool. The tool is off until you call `start()`.

```ts [review.ts]
import { mountMove } from "movemode"

const tool = mountMove({
  // Your own interface on the page, so that it can't be selected or moved.
  ignore: (element) => !!element.closest("#review-toolbar"),
  // Escape with nothing selected.
  onLeave: () => tool.stop(),
})

document.querySelector("#move")?.addEventListener("click", () => tool.start())
```

While on, clicks select elements instead of firing page links and buttons. `stop()` turns it off and keeps edits on the page; `unmount()` stops it and removes `<move-mode>`.

## Track state

`onChange` runs on every selection and edit. Compare `state.rev` to call `tool.changes()` only when the page changes.

```ts [review.ts]
import { mountMove, type MoveState } from "movemode"

let rev = 0
const tool = mountMove({
  onChange(state: MoveState) {
    undoButton.disabled = !state.undo
    redoButton.disabled = !state.redo
    if (state.rev === rev) return
    rev = state.rev
    countBadge.textContent = String(tool.changes().length)
  },
  // What just happened, for a live region.
  say: (text) => (liveRegion.textContent = text),
})
```

## Read changes

```ts [review.ts]
import { formatMoveChange, MOVE_GUIDE } from "movemode/change"

const changes = tool.changes().map(({ change }) => formatMoveChange(change))
const message = [MOVE_GUIDE, ...changes].join("\n\n")
```

`changes()` returns one `{ change, element }` per edited element. Send `change` to a server, or pass `element` to `tool.revert()` or `tool.select()`. Prepend `MOVE_GUIDE` once before the list. See [Changes](/guide/changes).

## Colors

Override colors with CSS custom properties on `move-mode`:

```css [review.css]
move-mode {
  --hi: oklch(0.6 0.2 300);
  --hi-fill: oklch(0.52 0.2 300);
}
```

| Property    | Controls                            |
| ----------- | ----------------------------------- |
| `--hi`      | Outlines, drop line, and focus ring |
| `--hi-fill` | Size and position tag background    |
| `--guide`   | Alignment guides, pink by default   |
| `--sf`      | Element toolbar background          |
| `--ink`     | Element toolbar icons               |
| `--float`   | Element toolbar shadow              |
