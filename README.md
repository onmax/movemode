# movemode

Move things around on a rendered page, and get a description that a coding agent can apply to the source.

A reviewer drags a button to the right edge of its row. The page changes only in their browser. Your app gets a validated object and these lines for the agent:

```text
Element: a "See a sample report" `body > div > main > section:nth-of-type(1) > div > div > a:nth-of-type(2)` (class "btn", href "#")
Placed freely: aligned its right edge with the right edge of the element that holds it, div "Start free See a sample report" `body > div > main > section:nth-of-type(1) > div > div`. At this width that is 244px right from where it was. This is a position, not a reorder: its place in the document stays the same.
Box: 163×36 at 251,424 → 163×36 at 495,424 (page px, 1280px wide viewport)
```

There is no release yet: `movemode` on npm is an empty placeholder, and the API can still change. The docs and a playground are at [movemode.onmax.me](https://movemode.onmax.me).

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

`changes()` returns one entry per element, however many times it was moved. Each entry compares the element with the page as it was published. The tool also has `undo`, `redo`, `revert(element)`, `reset`, `select` and `unmount`.

On a server, check what a browser sent with `MoveChangeSchema` from `movemode/change` before you format it. That entry needs no DOM.

## What a reviewer can do

| Gesture                  | Result                                                           |
| ------------------------ | ---------------------------------------------------------------- |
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

## Inside a sandboxed frame

`createMoveTool` and `createTargets` use nothing outside their own function bodies, so you can write them into a `srcdoc` frame as text:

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

`MOVE_CSS` takes its colors from `--hi`, `--hi-fill`, `--guide`, `--sf`, `--ink` and `--float`, which you set on the host.

## Develop

```sh
pnpm install
pnpm exec playwright install chromium
pnpm test
pnpm demo
pnpm docs:dev
```

`pnpm demo` writes a sample page with a toolbar and a list of changes to `demo/dist/index.html`. Open it in a browser.

`pnpm docs:dev` serves the docs on port 4391. Their playground runs the same toolbar on the same page, in a sandboxed frame, beside an editor for the page's HTML.

## License

MIT
