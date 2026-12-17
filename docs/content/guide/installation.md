---
title: Installation
description: Install movemode, mount it on a page, turn it on, and read what the reviewer changed.
navigation:
  order: 2
icon: i-lucide-download
---

```sh pm
pnpm add movemode
```

Requirements and package details:

- ESM only.
- `movemode` runs in a browser and has no runtime dependency.
- `movemode/change` runs anywhere, on Node 22.12 or later. Its only dependency is valibot.
- The package is at 0.x, so the API can still change.

## Mount it

`mountMove` adds a `<move-mode>` element with a shadow root to the page, and returns the tool. The tool is off until you call `start()`.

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

While the tool is on, a click selects an element, and the page's own links and buttons do not fire. `stop()` turns it off and keeps the changes on the page. `unmount()` turns it off and removes the element.

## Follow what happens

`onChange` runs after every selection and every edit. `rev` grows only when the page changed, so compare it to know when to read the changes again.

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

## Read the changes

```ts [review.ts]
import { formatMoveChange, MOVE_GUIDE } from "movemode/change"

const changes = tool.changes().map(({ change }) => formatMoveChange(change))
const message = [MOVE_GUIDE, ...changes].join("\n\n")
```

`changes()` returns one `{ change, element }` entry per changed element. `change` is plain data that you can send to a server. `element` is the element on the page, for `tool.revert(element)` or `tool.select(element)`.

`MOVE_GUIDE` is one paragraph that tells the agent how to read the changes. Send it once, before them. See [Changes](/guide/changes).

## Colors

`mountMove` sets its own colors. To change them, set the custom properties on the element:

```css [review.css]
move-mode {
  --hi: oklch(0.6 0.2 300);
  --hi-fill: oklch(0.52 0.2 300);
}
```

| Property    | Colors                                           |
| ----------- | ------------------------------------------------ |
| `--hi`      | The outlines, the drop line and the focus ring   |
| `--hi-fill` | The background of the size and position tag      |
| `--guide`   | The alignment guides. Pink by default            |
| `--sf`      | The background of the selected element's toolbar |
| `--ink`     | The icons of that toolbar                        |
| `--float`   | Its shadow                                       |
