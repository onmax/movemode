---
title: Installation
description: Install movemode, mount it on a page, and read changes for a coding agent.
navigation:
  order: 2
icon: i-lucide-download
---

Add `movemode` to a page you control.

```sh pm
pnpm add movemode
```

- ESM only.
- Pre-1.0 (`0.x`): the API can still change.
- `movemode` runs in the browser with no runtime dependencies.
- `movemode/change` runs on Node 22.12+ without a DOM and depends only on `valibot`.

## Mount the tool

`mountMove` appends `<move-mode>` with its own shadow root and stays off until you call `start()`.

```ts [review.ts]
import { mountMove } from "movemode"

const tool = mountMove({
  // Your own interface on the page, so that it can't be selected or moved.
  ignore: (element) => !!element.closest("#review-toolbar"),
  // Escape with nothing selected.
  onLeave: () => tool.stop(),
})

document.querySelector("#design")?.addEventListener("click", () => tool.start())
```

While on (Design), clicks select elements instead of firing page links and buttons. `stop()` turns it off while keeping edits on the page; `unmount()` stops it and removes `<move-mode>`.

## Add the dock

If you do not want to build a toggle, pass `dock`:

```ts [review.ts]
const tool = mountMove({ dock: true })
// or: mountMove({ dock: { at: "bottom", document: frame.contentDocument } })
```

| Option       | Meaning                                                                      |
| ------------ | ---------------------------------------------------------------------------- |
| `dock: true` | The dock with its default placement                                          |
| `at`         | `"top"` or `"bottom"` of the page                                            |
| `document`   | The document the dock goes in and listens for keys on, for a page in a frame |

The dock shows a **Design** toggle (key `D`). With a dock the tool starts off and the toggle starts and stops it; `start()` and `stop()` keep the toggle in sync, and Escape with nothing selected turns it off. While Design is on, **Undo**, **Redo** and **Reset** appear right next to the toggle, on the page side: below it when the dock is at the top, above it when it is at the bottom. Reset asks for confirmation.

## Rust engine

The tool's per-pointer-move geometry (snapping, box selection, drop-slot search, container hit-testing, resize/spacing zones, and card placement) runs in Rust compiled to WebAssembly. `mountMove` loads it by default and falls back to the identical JavaScript twin on pages where WebAssembly cannot start (such as a strict CSP).

```ts [review.ts]
const tool = mountMove() // uses the Rust WebAssembly engine by default
const jsOnly = mountMove({ engine: null }) // opt out and stay in JavaScript
```

`createMoveTool` accepts an `engine` created with `createEngine(ENGINE_WASM)` from `movemode/engine`, and `tool.useEngine(engine | null)` switches at any time. `createJsEngine()` is the standalone JavaScript twin.

## Add the dock

Pass `dock: true` for a ready-made toggle instead of your own. It floats 64px above the bottom of the window, centred, with a Design button that D also presses. While Design is on, Undo, Redo and Reset show beside it, on the page's side, and Reset asks before it puts everything back.

```ts [review.ts]
import { mountMove } from "movemode"

const tool = mountMove({ dock: true })
tool.start() // Optional: the tool starts off, and the toggle turns it on.
```

`dock: { at: "top" }` puts it 12px below the top of the window, with the history buttons under it. `document` puts it in another document, such as the parent of the frame the page runs in, and reads ⌘Z and Ctrl Y there too. `start()`, `stop()` and Escape with nothing selected keep the toggle in step; `onChange` and `onLeave` still reach you. The dock reads the same `--mv-pill-*` properties as the element toolbar, set on `move-mode-dock`.

## Track state

`onChange` fires on every selection and edit. Check `state.rev` so you only call `tool.changes()` when the page changed.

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

`changes()` returns one `{ change, element }` per edited element. Send `change` to a server, or pass `element` to `tool.revert()` or `tool.select()`. Prepend `MOVE_GUIDE` once. See [Changes](/guide/changes).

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
| `--sf`      | Edge around the drop line           |

The card is a dark card on light and dark pages. Its `--mv-pill-bg`, `--mv-pill-ink`, `--mv-pill-ring`, `--mv-pill-shadow`, `--mv-pill-radius`, `--mv-pill-hover`, `--mv-pill-on`, `--mv-pill-on-ink` and `--mv-pill-focus` properties are optional. `--mv-scheme` sets `light` or `dark` for the tool's light-dark surfaces and follows the reader's setting by default.
