import type { MoveEngine } from "./engine.ts"
import { createMoveTool, MOVE_CSS, type MoveEvents, type MoveTool } from "./move.ts"
import { createTargets } from "./targets.ts"

export type MountOptions = MoveEvents & {
  /** Return true for your own interface on the page, so that it can't be selected. */
  ignore?: (element: Element) => boolean
  /** Run snapping and the marquee through this engine, such as `await createEngine(ENGINE_WASM)` from `movemode/engine`. */
  engine?: MoveEngine
  /** How close, in pixels, an edge or center must come before the dragged element jumps onto it. 6 by default; 0 is off. */
  snap?: number
}

const COLORS =
  ":host{all:initial;position:fixed;inset:0;z-index:2147483646;pointer-events:none;--hi:oklch(0.62 0.18 255);--hi-fill:oklch(0.56 0.18 255);--sf:#fff;--ink:#18181b;--float:0 0 0 .5px rgb(0 0 0/.18),0 1px 1px rgb(0 0 0/.06),0 3px 9px rgb(0 0 0/.06),0 6px 18px rgb(0 0 0/.03)}"

/** Put the tool on the current page, in a shadow root of its own. Call `start()` to turn it on. */
export function mountMove({ ignore, engine, snap, ...events }: MountOptions = {}): MoveTool & { unmount: () => void } {
  const host = document.createElement("move-mode")
  const shadow = host.attachShadow({ mode: "open" })
  shadow.innerHTML = `<style>${COLORS}${MOVE_CSS}</style><div></div>`
  document.documentElement.append(host)
  const { pathOf, labelOf } = createTargets()
  const tool = createMoveTool({
    ...events,
    snap,
    layer: shadow.querySelector("div")!,
    pathOf: (element) => pathOf(element),
    labelOf,
    isPage: (element) => element !== host && !ignore?.(element),
    engine,
  })
  return {
    ...tool,
    unmount() {
      tool.stop()
      host.remove()
    },
  }
}
