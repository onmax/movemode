import { createDock, type Dock, type DockOptions } from "./dock.ts"
import { createEngine, ENGINE_WASM, type MoveEngine } from "./engine.ts"
import { createMoveTool, MOVE_CSS, type MoveEvents, type MoveTool } from "./move.ts"
import { createTargets } from "./targets.ts"

export type MountOptions = MoveEvents & {
  /** Return true for your own interface on the page, so that it can't be selected. */
  ignore?: (element: Element) => boolean
  /**
   * Run geometry through this engine. By default `mountMove` loads the Rust WebAssembly engine from `movemode/engine`
   * and falls back to plain JavaScript if WebAssembly cannot start (such as under a strict CSP). Pass `null` to stay
   * in JavaScript.
   */
  engine?: MoveEngine | null
  /** How close, in pixels, an edge or center must come before the dragged element jumps onto it. 6 by default; 0 is off. */
  snap?: number
  /** False leaves out the style panel and its bar button, for a host that draws its own with `setStyle`. */
  panel?: boolean
  /**
   * Add a Design toggle, which D also presses, with Undo, Redo and Reset beside it while the tool is on. `start()` and
   * `stop()` keep it in step, and Escape with nothing selected turns it off.
   */
  dock?: boolean | DockOptions
}

const COLORS =
  ":host{all:initial;position:fixed;inset:0;z-index:2147483646;pointer-events:none;--hi:oklch(0.62 0.18 255);--hi-fill:oklch(0.56 0.18 255);--sf:#fff;--ink:#18181b;--float:0 0 0 .5px rgb(0 0 0/.18),0 1px 1px rgb(0 0 0/.06),0 3px 9px rgb(0 0 0/.06),0 6px 18px rgb(0 0 0/.03)}"

let defaultEngine: Promise<MoveEngine | null> | null = null
let resolvedEngine: MoveEngine | null = null

function loadDefaultEngine() {
  defaultEngine ??= createEngine(ENGINE_WASM).then(
    (loaded) => (resolvedEngine = loaded),
    () => {
      defaultEngine = null
      return null
    },
  )
  return defaultEngine
}

/** Put the tool on the current page, in a shadow root of its own. Call `start()` to turn it on. */
export function mountMove({ ignore, engine, snap, panel, dock: docked, ...events }: MountOptions = {}): MoveTool & {
  unmount: () => void
} {
  const host = document.createElement("move-mode")
  const shadow = host.attachShadow({ mode: "open" })
  shadow.innerHTML = `<style>${COLORS}${MOVE_CSS}</style><div></div>`
  document.documentElement.append(host)
  const { pathOf, labelOf } = createTargets()
  let dock: Dock | undefined
  let manual = engine !== undefined
  let unmounted = false
  const tool = createMoveTool({
    ...events,
    onChange(state) {
      dock?.render(state)
      events.onChange?.(state)
    },
    onLeave() {
      dock?.set(false)
      events.onLeave?.()
    },
    say: (text) => (events.say ?? dock?.say)?.(text),
    snap,
    panel,
    layer: shadow.querySelector("div")!,
    pathOf: (element) => pathOf(element),
    labelOf,
    isPage: (element) => element !== host && element !== dock?.host && !ignore?.(element),
    engine: engine === undefined ? (resolvedEngine ?? undefined) : (engine ?? undefined),
  })
  if (engine === undefined && !resolvedEngine) {
    void loadDefaultEngine().then((loaded) => {
      if (loaded && !manual && !unmounted) tool.useEngine(loaded)
      return loaded
    })
  }
  if (docked) dock = createDock(tool, shadow, docked === true ? {} : docked)
  return {
    ...tool,
    start: () => (dock ? dock.set(true) : tool.start()),
    stop: () => (dock ? dock.set(false) : tool.stop()),
    useEngine(next) {
      manual = true
      tool.useEngine(next)
    },
    unmount() {
      unmounted = true
      tool.stop()
      host.remove()
      dock?.remove()
    },
  }
}
