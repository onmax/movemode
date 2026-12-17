---
title: Sandboxed frames
description: Run movemode inside a sandboxed srcdoc frame by writing createMoveTool and createTargets into it as text.
navigation:
  order: 5
icon: i-lucide-frame
---

A host that shows HTML it does not trust puts it in a frame with `sandbox="allow-scripts"`. The frame has an origin of its own. It cannot import your bundle, and you cannot reach its document. You can only send it text.

`createMoveTool` and `createTargets` name nothing outside their own function bodies. `String(createMoveTool)` is the whole tool, so you write it into the frame's document.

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

## The environment

`createMoveTool(env)` takes what `mountMove` builds for you.

| Field                        | Is                                                                                 |
| ---------------------------- | ---------------------------------------------------------------------------------- |
| `layer`                      | An element above the page, styled by `MOVE_CSS`, where the tool draws              |
| `pathOf`                     | A function that returns a selector for an element                                  |
| `labelOf`                    | A function that returns a name a reader recognises, such as `a "Start free"`       |
| `isPage`                     | A function that returns false for your own interface, so that it can't be selected |
| `onChange`, `onLeave`, `say` | The same events as `mountMove`                                                     |

`MOVE_CSS` reads its colors from the shadow root that holds the layer. Set `--hi`, `--hi-fill`, `--sf`, `--ink` and `--float` on the host, and `--guide` if you want another color for the guides. [Colors](/guide/installation#colors) says what each one colors.

## Read the changes in the host

The frame posts messages to the page that holds it. Check that a message comes from your frame, then check its content with `MoveChangeSchema`: the page in the frame can post anything.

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

## Keep the functions whole

A bundler can minify the two functions, and they still work, because every name they use is inside them. Do not wrap them or add a helper next to them: the frame gets only the text of the function.

The [playground](/playground) runs this way. Its output is a frame with `sandbox="allow-scripts allow-popups"`.
