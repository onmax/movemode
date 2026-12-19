---
title: API reference
description: Exports, signatures, types, and CSS custom properties for movemode and movemode/change.
navigation:
  order: 1
  title: API
icon: i-lucide-code
---

Import the browser tool from `movemode` (zero runtime dependencies) and the DOM-free schema and formatter from `movemode/change` (uses `valibot`).

```ts
import { createMoveTool, createTargets, mountMove, MOVE_CSS } from "movemode"
import { formatMoveChange, MOVE_GUIDE, MoveChangeSchema, ordinal } from "movemode/change"
```

## Functions

### mountMove(options?)

```ts
function mountMove(options?: MountOptions): MoveTool & { unmount: () => void }
```

Appends `<move-mode>` with a shadow root and default colors to `document.documentElement`. Off until `start()`; `unmount()` stops the tool and removes the host element. With `dock`, it also appends `<move-mode-dock>`, whose Design toggle calls `start()` and `stop()`; see [Installation](/guide/installation#add-the-dock).

### createMoveTool(env)

```ts
function createMoveTool(env: MoveEnv): MoveTool
```

Core tool behind `mountMove`, without the host element, default colors, or naming helpers. Self-contained so `String(createMoveTool)` runs in a text-only frame. See [Sandboxed frames](/guide/frames).

### createTargets()

```ts
function createTargets(): Targets
```

Names elements in the current document: `pathOf(element)` returns a selector, `labelOf(element)` returns a label like `a "Start free"`, and `findTarget({ selector, label })` resolves the element in a later page version or returns `null` if it no longer uniquely matches. Self-contained like `createMoveTool`.

### formatMoveChange(change)

```ts
function formatMoveChange(change: MoveChange): string
```

Formats a change as plain text for an agent. Exported from `movemode/change`. See [What the agent reads](/guide/changes#what-the-agent-reads).

### ordinal(n)

```ts
function ordinal(n: number): string
```

Returns an ordinal string such as `"2nd"` for `ordinal(2)`. Exported from `movemode/change`.

## Constants

| Name               | Entry             | Value                                                        |
| ------------------ | ----------------- | ------------------------------------------------------------ |
| `MOVE_CSS`         | `movemode`        | Stylesheet string for a `<style>` in the shadow root         |
| `MOVE_GUIDE`       | `movemode/change` | One-paragraph instructions telling an agent how to read text |
| `MoveChangeSchema` | `movemode/change` | `valibot` schema for `MoveChange`; rejects empty changes     |

`MOVE_CSS` reads `--hi`, `--hi-fill`, `--sf`, and optional `--guide` and `--mv-*` properties from the shadow host. See [Colors](/guide/installation#colors).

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
| `stop()`           | Disables the tool and keeps edits on the page               |
| `undo()`, `redo()` | Step back or forward; a group drag is one undo step         |
| `reset()`          | Reverts all changes                                         |
| `revert(element)`  | Reverts one element while keeping other changes             |
| `select(element)`  | Selects an element, or clears selection with `null`         |
| `changes()`        | One `{ change, element }` entry per changed element         |
| `published(read)`  | Shows the published page while `read` runs, for screenshots |

## Types

```ts
type MountOptions = MoveEvents & {
  /** Return true for your own interface on the page, so that it can't be selected. */
  ignore?: (element: Element) => boolean
  engine?: MoveEngine // such as `await createEngine(ENGINE_WASM)` from `movemode/engine`
  snap?: number // 6 by default, 0 is off
  panel?: boolean // false leaves out the style panel
  /** The Design toggle (D), with Undo, Redo and Reset on the page's side of it while the tool is on. */
  dock?: boolean | { at?: "top" | "bottom"; document?: Document } // at: "bottom" by default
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
  activate?: (element: Element) => boolean
  layer: HTMLElement
  pathOf: (element: Element) => string
  labelOf: (element: Element) => string
  isPage: (element: Element) => boolean
  snap?: number // px an edge or center must come within to be pulled onto another; 6 by default, 0 is off
}

type MoveState = { rev: number; undo: boolean; redo: boolean; selected: string | null }
type MoveEntry = { change: MoveChange; element: Element }
```

`MoveState.selected` is a short name such as `a.btn` (tag, id, and first two classes), not a unique selector.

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

| Field           | Meaning                                                                                     |
| --------------- | ------------------------------------------------------------------------------------------- |
| `target`        | Element details from the published page                                                     |
| `move`          | Reorder data: 1-based `index`, sibling count `of`, up to 12 labels in `order`               |
| `shift`         | Pixel offset from the element's normal spot, with up to two alignments                      |
| `shift.aligned` | `edge` of the element lines up with `toEdge` of `to`; `holder` marks its containing element |
| `shift.over`    | Element covered when moved outside its container                                            |
| `box`           | Integer page pixels; no `after` box when removed                                            |

`MoveChange`, `MoveRef`, `MovePlace`, and `MoveEdge` are exported from both entries. `Box` is not exported.
