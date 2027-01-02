---
title: Sandboxed frames
description: Run movemode in a sandboxed srcdoc frame by passing createMoveTool and createTargets as text.
navigation:
  order: 5
icon: i-lucide-frame
---

Render untrusted HTML inside `sandbox="allow-scripts"`. That frame runs on its own origin, cannot import your bundle, and only accepts text from the host.

`createMoveTool` and `createTargets` reference nothing outside their own bodies, so you can inline them into `srcdoc` with `String()`.

```ts [frame.ts]
import { createMoveTool, createTargets, MOVE_CSS } from "movemode"

const COLORS =
  ":host{all:initial;position:fixed;inset:0;z-index:2147483646;pointer-events:none;--hi:#2563eb;--hi-fill:#1d4ed8;--sf:#fff;--ink:#18181b;--float:0 2px 8px rgb(0 0 0/.2)}"

const script = `
const targets = (${createTargets})()
const host = document.createElement("my-review")
host.attachShadow({ mode: "open" }).innerHTML = ${JSON.stringify(`<style>${COLORS}${MOVE_CSS}</style><div></div>`)}
document.documentElement.append(host)
const tool = (${createMoveTool})({
  layer: host.shadowRoot.querySelector("div"),
  pathOf: (element) => targets.pathOf(element),
  labelOf: targets.labelOf,
  isPage: (element) => element !== host,
})
addEventListener("message", (event) => {
  if (event.source !== parent || event.data?.type !== "read-changes") return
  parent.postMessage({ type: "changes", changes: tool.changes().map((entry) => entry.change) }, "*")
})
tool.start()`

frame.srcdoc = `${page}<script>${script.replaceAll("</script", "<\\/script")}</script>`
```

## Environment options

`createMoveTool(env)` takes the pieces `mountMove` wires up for you.

| Field                        | Purpose                                                                                                   |
| ---------------------------- | --------------------------------------------------------------------------------------------------------- |
| `layer`                      | Element above the page, styled with `MOVE_CSS`, for tool overlays                                         |
| `pathOf`                     | Returns a selector for an element                                                                         |
| `labelOf`                    | Returns a readable label, such as `a "Start free"`                                                        |
| `isPage`                     | Returns `false` for your own UI so it cannot be selected                                                  |
| `engine`                     | Optional `MoveEngine` from `createEngine(ENGINE_WASM)` (`movemode/engine`); falls back to JS when omitted |
| `onChange`, `onLeave`, `say` | Same callbacks as `mountMove`                                                                             |

Set `--hi`, `--hi-fill`, `--sf`, and optional `--guide` on the shadow host. See [Colors](/guide/installation#colors).

## Reading changes in the host

Ask the frame for its changes when the person hands them over, not on every `onChange`: `changes()` undoes and redoes the whole history to measure it. To show a count while they edit, post `state.changed` from `onChange`.

Check that `event.source` matches your frame, then validate `event.data` with `MoveChangeSchema` since a framed page can post anything. Install `valibot` to compose and parse the message schema as below.

```ts [host.ts]
import * as v from "valibot"
import { formatMoveChange, MoveChangeSchema } from "movemode/change"

const Message = v.object({ type: v.literal("changes"), changes: v.array(MoveChangeSchema) })

addEventListener("message", (event) => {
  if (event.source !== frame.contentWindow) return
  const result = v.safeParse(Message, event.data)
  if (result.success) show(result.output.changes.map(formatMoveChange))
})

sendButton.onclick = () => frame.contentWindow.postMessage({ type: "read-changes" }, "*")
```

## Bundling rules

Minification is safe because both functions are self-contained. Do not wrap them or pull in external helpers: the frame only receives each function's text.

The [playground](/playground) runs in a frame with `sandbox="allow-scripts allow-popups"`, loading the tool from a script file instead of inline text.
