---
title: API reference
description: Exports, signatures, types, and CSS custom properties for movemode and movemode/change.
navigation:
  order: 1
  title: API
icon: i-lucide-code
---

Import the browser tool from `movemode`, which has no runtime dependencies. Import the DOM-free schema and formatter from `movemode/change`, which uses `valibot`.

```ts
import { createMoveTool, createTargets, mountMove, MOVE_CSS } from "movemode"
import { formatMoveChange, MOVE_GUIDE, MoveChangeSchema, ordinal } from "movemode/change"
```

## Functions

### mountMove(options?)

```ts
function mountMove(options?: MountOptions): MoveTool & { unmount: () => void }
```

Appends `<move-mode>` with a shadow root and default colors to `document.documentElement`. The tool is off until you call `start()`. `unmount()` calls `stop()` and removes the element.

### createMoveTool(env)

```ts
function createMoveTool(env: MoveEnv): MoveTool
```

The tool that `mountMove` wraps, without the host element, the colors, or the naming. It names nothing outside its own body, so `String(createMoveTool)` runs in a frame that you can only send text to. See [Sandboxed frames](/guide/frames).

### createTargets()

```ts
function createTargets(): Targets
```

Names the elements of the document it runs in. `pathOf(element)` returns a selector, and `labelOf(element)` returns a label such as `a "Start free"`. `findTarget({ selector, label })` returns the element in a later version of the page, or `null` when the page no longer has exactly that one. It names nothing outside its own body, like `createMoveTool`.

### formatMoveChange(change)

```ts
function formatMoveChange(change: MoveChange): string
```

Formats a change into lines for an agent. From `movemode/change`. See [What the agent reads](/guide/changes#what-the-agent-reads).

### ordinal(n)

```ts
function ordinal(n: number): string
```

`ordinal(2)` is `"2nd"`. Use it in your own summary of a change. From `movemode/change`.

## Constants

| Name               | Entry             | Value                                                           |
| ------------------ | ----------------- | --------------------------------------------------------------- |
| `MOVE_CSS`         | `movemode`        | Stylesheet string for a `<style>` in the shadow root            |
| `MOVE_GUIDE`       | `movemode/change` | One-paragraph instructions telling an agent how to read changes |
| `MoveChangeSchema` | `movemode/change` | `valibot` schema for `MoveChange`; rejects empty changes        |

`MOVE_CSS` reads `--hi`, `--hi-fill`, `--sf`, `--ink`, `--float`, and optional `--guide` from the shadow host. See [Colors](/guide/installation#colors).

## MoveTool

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

| Method             | Behavior                                                    |
| ------------------ | ----------------------------------------------------------- |
| `start()`          | Enables selection and blocks page links and buttons         |
| `stop()`           | Disables the tool and keeps changes on the page             |
| `undo()`, `redo()` | Step back or forward                                        |
| `reset()`          | Reverts all changes                                         |
| `revert(element)`  | Reverts one element, keeping other changes                  |
| `select(element)`  | Selects an element, or clears selection with `null`         |
| `changes()`        | One `{ change, element }` entry per changed element         |
| `published(read)`  | Shows the published page while `read` runs, for screenshots |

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

`MoveState.selected` is a short name of the selected element, such as `a.btn`: its tag, its id, and its first two classes. It is not a unique selector.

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

| Field           | Meaning                                                                                        |
| --------------- | ---------------------------------------------------------------------------------------------- |
| `target`        | Element details from the published page                                                        |
| `move`          | Reorder data; 1-based `index`, sibling count `of`, up to 12 labels in `order`                  |
| `shift`         | Pixel offset from the element's normal spot, with up to two alignments                         |
| `shift.aligned` | `edge` of the element lines up with `toEdge` of `to`. `holder` marks the element that holds it |
| `shift.over`    | Element covered when moved outside its container                                               |
| `box`           | Integer page pixels; no `after` box when removed                                               |

`MoveChange`, `MoveRef`, `MovePlace`, and `MoveEdge` are exported from both entries. `Box` is not exported.
