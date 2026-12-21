<h1>
  <img src="./.github/assets/banner.svg" alt="movemode: move it on the page, the agent gets the change" width="100%">
</h1>

[![npm version](https://comark-ui.onmax.me/badge.svg?source=npm-version&package=movemode&label=movemode&icon=npm)](https://www.npmjs.com/package/movemode)
[![npm downloads](https://comark-ui.onmax.me/badge.svg?source=npm-downloads&package=movemode&period=month&icon=npm)](https://www.npmjs.com/package/movemode)
[![CI](https://comark-ui.onmax.me/badge.svg?source=github-actions&repository=onmax%2Fmovemode&workflow=ci.yml&icon=github)](https://github.com/onmax/movemode/actions/workflows/ci.yml)
[![license: MIT](https://comark-ui.onmax.me/badge.svg?label=license&value=MIT)](./LICENSE)

[![docs](https://comark-ui.onmax.me/badge.svg?label=docs&value=movemode.onmax.me)](https://movemode.onmax.me)

[Get started](https://movemode.onmax.me/guide/installation) · [API](https://movemode.onmax.me/reference/api) · [Playground](https://movemode.onmax.me/playground)

![Dragging a button to the right edge and reviewing the before and after screenshots](./.github/assets/demo.gif)

```sh
pnpm add movemode
```

movemode is still `0.x`, so the API can still change.

## Use

```ts
import { mountMove } from "movemode"
import { formatMoveChange, MOVE_GUIDE } from "movemode/change"

const tool = mountMove({
  ignore: (element) => !!element.closest("#my-toolbar"),
  onLeave: () => tool.stop(),
})
tool.start()

// When the reviewer is done:
const changes = tool.changes().map(({ change }) => formatMoveChange(change))
const message = [MOVE_GUIDE, ...changes].join("\n\n")
```

`changes()` returns one entry per edited element against the published page. The tool also has `undo`, `redo`, `revert(element)`, `reset`, `select`, `setStyle`, `styleOf`, `useEngine`, and `unmount`.

## Design mode

With `dock`, the page gets a small dock with a **Design** toggle (key `D`). The tool starts off and the toggle starts and stops it. While Design is on, **Undo**, **Redo** and **Reset** appear next to the toggle, on the page side. Reset asks first.

```ts
const tool = mountMove({ dock: true }) // at the bottom; or { at: "top", document: parent.document }
```

Escape with nothing selected turns Design off. `start()` and `stop()` keep the toggle in sync.

## The card

A selected element gets a dark card beside it with **Text**, **Style**, **Duplicate** and **Delete**, and a small white tab under it with parent, child, earlier and later. Child goes back to the element you climbed from, or else the first child. The **Style** button opens a panel for display, spacing, size, type, color, border and opacity. Pass `panel: false` to leave it out and call `setStyle(element, prop, value)` and `styleOf(element)` yourself. The selection also has resize handles and padding and margin zones to drag, as in Figma; Alt edits one side.

Editing text shows bold, italic, underline, strikethrough and link buttons: Ctrl or ⌘ + B, I, U and K, and Ctrl or ⌘ + Shift + X. Enter keeps the text, Escape cancels, and Shift + Enter adds a line break.

## Rust engine

`mountMove` loads the Rust WebAssembly geometry engine by default (snapping, box selection, drop-slot search, container hit-testing, resize handles/spacing, and card placement) and falls back to the identical JavaScript twin if WebAssembly cannot start (such as under a strict CSP). Pass `engine: null` to stay in JavaScript:

```ts
const tool = mountMove({ engine: null }) // opt out of WebAssembly
```

For `createMoveTool` in a sandboxed frame, pass `engine: await createEngine(ENGINE_WASM)` from `movemode/engine`, or call `tool.useEngine(engine | null)` at any time.

On a server, validate browser changes with `MoveChangeSchema` from `movemode/change`, without a DOM.

## Gestures

| Gesture                      | Result                                                                                                                  |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| Drag onto a line             | Reorder or move into another container                                                                                  |
| Drag to open space           | Place freely and snap to nearby edges and centers                                                                       |
| Shift + drag                 | Lock to one axis, snap at 12px instead of 6px                                                                           |
| Alt + click                  | Duplicate the clicked element                                                                                           |
| Alt + drag                   | Place freely, even over a sibling                                                                                       |
| Ctrl or ⌘ + drag             | Drop inside the element under the pointer                                                                               |
| Arrow keys                   | Move one place. With Alt, nudge 1px, or 10px with Shift                                                                 |
| Ctrl or ⌘ + Alt + Arrow keys | Resize by 1px, or 10px with Shift                                                                                       |
| Tab or Shift + Tab           | Select the next or previous sibling                                                                                     |
| Enter                        | Edit text; on an element without text, select child. With nothing selected, select the focused element or the first one |
| F6                           | Move focus between the page and the selected element's bar                                                              |
| Double-click                 | Edit text where there is text, else select parent                                                                       |
| Shift + Enter                | Select parent                                                                                                           |
| Ctrl or ⌘ + D                | Duplicate                                                                                                               |
| D                            | Turn Design on or off, with the dock                                                                                    |
| S                            | Open or close the style panel                                                                                           |
| Backspace or Delete          | Delete                                                                                                                  |
| Ctrl or ⌘ + Z                | Undo. Add Shift to redo                                                                                                 |

See [Gestures](https://movemode.onmax.me/guide/gestures) for the rest.

## Sandboxed frames

`createMoveTool` and `createTargets` reference nothing outside their own bodies, so you can write them into a `srcdoc` frame as text:

```ts
import { createMoveTool, createTargets, MOVE_CSS } from "movemode"

const script = `
const targets = (${createTargets})()
const host = document.createElement("my-review")
host.attachShadow({ mode: "open" }).innerHTML = ${JSON.stringify(`<style>${MOVE_CSS}</style><div></div>`)}
document.documentElement.append(host)
const tool = (${createMoveTool})({
  layer: host.shadowRoot.querySelector("div"),
  pathOf: (element) => targets.pathOf(element),
  labelOf: targets.labelOf,
  isPage: (element) => element !== host,
})
tool.start()`
```

`MOVE_CSS` reads `--hi`, `--hi-fill`, `--guide`, `--sf`, and the optional `--mv-*` properties from the shadow host.

## Develop

```sh
pnpm install
pnpm exec playwright install chromium
pnpm test
pnpm demo
pnpm docs:dev
```

`pnpm demo` builds a sample page with a toolbar to `demo/dist/index.html`. `pnpm docs:dev` serves the docs on port 4391, including a live playground with an HTML editor.

## License

MIT
