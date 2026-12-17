---
title: API reference
description: Every export of movemode and movemode/change, with signatures, the types of a change, and the custom properties MOVE_CSS reads.
navigation:
  order: 1
  title: API
icon: i-lucide-code
---

```ts
import { createMoveTool, createTargets, mountMove, MOVE_CSS } from "movemode"
import { formatMoveChange, MOVE_GUIDE, MoveChangeSchema, ordinal } from "movemode/change"
```

| Import            | Holds                                                                       |
| ----------------- | --------------------------------------------------------------------------- |
| `movemode`        | The tool. It runs in a browser and has no runtime dependency                |
| `movemode/change` | The schema and the text of a change. It runs without a DOM and uses valibot |

## Functions

### mountMove(options?)

```ts
function mountMove(options?: MountOptions): MoveTool & { unmount: () => void }
```

- Adds a `<move-mode>` element with a shadow root to `document.documentElement`, with its own colors.
- The tool is off until `start()`.
- `unmount()` calls `stop()` and removes the element.

### createMoveTool(env)

```ts
function createMoveTool(env: MoveEnv): MoveTool
```

- The tool without the element, the colors and the naming. `mountMove` calls it.
- Names nothing outside its own body, so `String(createMoveTool)` runs in a frame that you can only send text to. See [Sandboxed frames](/guide/frames).

### createTargets()

```ts
function createTargets(): Targets
```

- Names the elements of the document it runs in. `pathOf(element)` returns a selector, and `labelOf(element)` returns a name such as `a "Start free"`.
- `findTarget({ selector, label })` returns the element in a later version of the page, or `null` when the page no longer has exactly that one.
- Names nothing outside its own body, like `createMoveTool`.

### formatMoveChange(change)

```ts
function formatMoveChange(change: MoveChange): string
```

- From `movemode/change`. Returns the lines an agent reads. See [What the agent reads](/guide/changes#what-the-agent-reads).

### ordinal(n)

```ts
function ordinal(n: number): string
```

- From `movemode/change`. `ordinal(2)` is `"2nd"`. For your own summary of a change.

## Constants

| Name               | From              | Is                                                                         |
| ------------------ | ----------------- | -------------------------------------------------------------------------- |
| `MOVE_CSS`         | `movemode`        | The styles of the layer, as a string for a `<style>` in the shadow root    |
| `MOVE_GUIDE`       | `movemode/change` | One paragraph that tells an agent how to read the changes                  |
| `MoveChangeSchema` | `movemode/change` | A valibot schema of `MoveChange`. It refuses a change that changes nothing |

`MOVE_CSS` reads `--hi`, `--hi-fill`, `--sf`, `--ink` and `--float` from the shadow root that holds the layer, and `--guide` if it is set. See [Colors](/guide/installation#colors).

## The tool

```ts
type MoveTool = {
  start: () => void
  stop: () => void
  undo: () => void
  redo: () => void
  reset: () => void
  revert: (element: Element) => void
  select: (element: Element | null) => void
  changes: () => MoveEntry[]
  published: <T>(read: () => Promise<T>) => Promise<T>
}
```

| Method             | Does                                                                           |
| ------------------ | ------------------------------------------------------------------------------ |
| `start()`          | Turns the tool on. Clicks select, and the page's links and buttons do not fire |
| `stop()`           | Turns it off and keeps the changes on the page                                 |
| `undo()`, `redo()` | One step back or forward. Ignored in the middle of a drag                      |
| `reset()`          | Puts everything back                                                           |
| `revert(element)`  | Puts one element back and keeps the other changes                              |
| `select(element)`  | Selects an element, or nothing with `null`                                     |
| `changes()`        | One `{ change, element }` entry per changed element                            |
| `published(read)`  | Shows the page as it was published while `read` runs, for a screenshot         |

## Types

```ts
type MountOptions = MoveEvents & {
  /** Return true for your own interface on the page, so that it can't be selected. */
  ignore?: (element: Element) => boolean
}

type MoveEvents = {
  /** Runs after every selection and every edit. `rev` grows only when the page changed. */
  onChange?: (state: MoveState) => void
  /** Escape was pressed with nothing selected. */
  onLeave?: () => void
  /** What just happened, for a live region. */
  say?: (text: string) => void
}

type MoveEnv = MoveEvents & {
  layer: HTMLElement
  pathOf: (element: Element) => string
  labelOf: (element: Element) => string
  isPage: (element: Element) => boolean
}

type MoveState = { rev: number; undo: boolean; redo: boolean; selected: string | null }
type MoveEntry = { change: MoveChange; element: Element }
```

`MoveState.selected` is the selector of the selected element.

```ts
type MoveChange = {
  target: MoveRef & { tag: string; id?: string; classes?: string[]; attrs?: [string, string][]; text?: string }
  move?: { from: MovePlace; to: MovePlace; order?: string[] }
  shift?: {
    dx: number
    dy: number
    aligned?: { edge: MoveEdge; toEdge: MoveEdge; to: MoveRef; holder?: true }[]
    over?: MoveRef
  }
  text?: { from: string; to: string }
  removed?: true
  box: { before: Box; after?: Box }
  viewport: { w: number; h: number }
}

type MoveRef = { selector: string; label: string }
type MovePlace = { parent: MoveRef; index: number; of: number; after?: MoveRef; before?: MoveRef; layout: string }
type MoveEdge = "left" | "center" | "right" | "top" | "middle" | "bottom"
type Box = { x: number; y: number; w: number; h: number }
```

| Field           | Is                                                                                             |
| --------------- | ---------------------------------------------------------------------------------------------- |
| `target`        | The element, as the published page has it                                                      |
| `move`          | A reorder. `index` starts at 1, and `of` counts the siblings. `order` lists up to 12 labels    |
| `shift`         | A free placement, in pixels from where the element would sit, with up to two alignments        |
| `shift.aligned` | `edge` of the element lines up with `toEdge` of `to`. `holder` marks the element that holds it |
| `shift.over`    | The element it now covers, when it left the one that holds it                                  |
| `box`           | Whole page pixels. `after` is missing for a removed element                                    |

`MoveChange`, `MoveRef`, `MovePlace` and `MoveEdge` are exported from both entries. `Box` is not exported.
