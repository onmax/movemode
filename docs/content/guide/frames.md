---
title: Sandboxed frames
description: Embed movemode in a sandboxed srcdoc frame by writing createMoveTool and createTargets as text.
navigation:
  order: 5
icon: i-lucide-frame
---

Put untrusted HTML in a frame with `sandbox="allow-scripts"`. That frame has its own origin, cannot import your bundle, and only accepts text from the host.

`createMoveTool` and `createTargets` reference nothing outside their own bodies, so you can write them into `srcdoc` with `String()`.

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
  onChange: () => parent.postMessage({ type: "changes", changes: tool.changes().map((entry) => entry.change) }, "*"),
})
tool.start()`

frame.srcdoc = `${page}<script>${script.replaceAll("</script", "<\\/script")}</script>`
```

## Environment options

`createMoveTool(env)` takes what `mountMove` builds for you.

| Field                        | Purpose                                                              |
| ---------------------------- | -------------------------------------------------------------------- |
| `layer`                      | Element above the page, styled with `MOVE_CSS`, where the tool draws |
| `pathOf`                     | Returns a selector for an element                                    |
| `labelOf`                    | Returns a readable label, such as `a "Start free"`                   |
| `isPage`                     | Returns `false` for your own UI so it cannot be selected             |
| `onChange`, `onLeave`, `say` | Same callbacks as `mountMove`                                        |

Set `--hi`, `--hi-fill`, `--sf`, `--ink`, `--float`, and optional `--guide` on the shadow host. See [Colors](/guide/installation#colors).

## Reading changes in the host

Check that `event.source` matches your frame, then validate the message with `MoveChangeSchema` because the framed page can post anything.

```ts [host.ts]
import * as v from "valibot"
import { formatMoveChange, MoveChangeSchema } from "movemode/change"

const Message = v.object({ type: v.literal("changes"), changes: v.array(MoveChangeSchema) })

addEventListener("message", (event) => {
  if (event.source !== frame.contentWindow) return
  const result = v.safeParse(Message, event.data)
  if (result.success) show(result.output.changes.map(formatMoveChange))
})
```

## Bundling rules

Minification is safe because both functions are self-contained. Do not wrap them or add external helpers, since the frame only receives each function's text.

The [playground](/playground) output is a frame with `sandbox="allow-scripts allow-popups"`. It loads the tool from a script file instead of inline text.
