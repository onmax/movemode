<h1>
  <img src="./.github/assets/banner.svg" alt="movemode: move it on the page, the agent gets the change" width="100%">
</h1>

[![npm version](https://comark-ui.onmax.me/badge.svg?source=npm-version&package=movemode&label=movemode&icon=npm)](https://www.npmjs.com/package/movemode)
[![npm downloads](https://comark-ui.onmax.me/badge.svg?source=npm-downloads&package=movemode&period=month&icon=npm)](https://www.npmjs.com/package/movemode)
[![CI](https://comark-ui.onmax.me/badge.svg?source=github-actions&repository=onmax%2Fmovemode&workflow=ci.yml&icon=github)](https://github.com/onmax/movemode/actions/workflows/ci.yml)
[![license: MIT](https://comark-ui.onmax.me/badge.svg?label=license&value=MIT)](./LICENSE)

[![docs](https://comark-ui.onmax.me/badge.svg?label=docs&value=movemode.onmax.me)](https://movemode.onmax.me)

Move, edit, and delete elements on a rendered page, and get plain text a coding agent can apply to the source.

[Docs](https://movemode.onmax.me) · [Get started](https://movemode.onmax.me/guide/installation) · [Gestures](https://movemode.onmax.me/guide/gestures) · [Changes](https://movemode.onmax.me/guide/changes) · [API](https://movemode.onmax.me/reference/api) · [Playground](https://movemode.onmax.me/playground)

Nothing is saved to the source. When a reviewer drags a button to the right edge of its row, your app gets a validated object and these lines:

```text
Element: a "See a sample report" `body > div > main > section:nth-of-type(1) > div > div > a:nth-of-type(2)` (class "btn", href "#")
Placed freely: aligned its right edge with the right edge of the element that holds it, div "Start free See a sample report" `body > div > main > section:nth-of-type(1) > div > div`. At this width that is 244px right from where it was. This is a position, not a reorder: its place in the document stays the same.
Box: 163×36 at 251,424 → 163×36 at 495,424 (page px, 1280px wide viewport)
```

There is no release yet. `movemode` on npm is an empty placeholder, and the API can still change.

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

`changes()` returns one entry per edited element against the published page. The tool also has `undo`, `redo`, `revert(element)`, `reset`, `select`, and `unmount`.

On a server, validate browser changes with `MoveChangeSchema` from `movemode/change`, without a DOM.

## Gestures

| Gesture               | Result                                                  |
| --------------------- | ------------------------------------------------------- |
| Drag onto a line      | Reorder or move into another container                  |
| Drag to open space    | Place freely and snap to nearby edges and centers       |
| Shift + drag          | Lock to one axis, snap at 12px instead of 6px           |
| Alt + drag            | Place freely, even over a sibling                       |
| Ctrl or ⌘ + drag      | Drop inside the element under the pointer               |
| Arrow keys            | Move one place. With Alt, nudge 1px, or 10px with Shift |
| Double-click or Enter | Edit text                                               |
| Backspace             | Delete                                                  |
| Shift + Enter         | Select parent                                           |
| Ctrl or ⌘ + Z         | Undo. Add Shift to redo                                 |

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

`MOVE_CSS` reads `--hi`, `--hi-fill`, `--guide`, `--sf`, `--ink`, and `--float` from the shadow host.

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
