import { formatMoveChange } from "../src/change.ts"
import { message, review } from "./review.ts"
import { mountMove } from "../src/index.ts"

// `?stress` on the page's URL adds 5,000 elements, to time moves on a large page: the benchmark opens it, the dock does not.
const STRESS = 5000

// `pnpm demo` shows the page in a frame that starts below the dock at the top, so nothing of the page or the tool goes
// under it, and a host's own bar along the bottom (Drop's review pill) never covers the dock.
// The dock then lives in the frame's parent, and its keys, clicks and clipboard are that window's. Loaded into a page
// on its own, as the docs playground does, the dock floats over the page.
const shell = frameElement?.hasAttribute("data-movemode-page") ? frameElement : null
const dockWindow = (shell?.ownerDocument.defaultView ?? window) as Window & typeof globalThis

const changes = document.createElement("button")
changes.type = "button"
changes.hidden = true
changes.setAttribute("aria-haspopup", "dialog")
let revision = 0
let edits: string[] = []
changes.addEventListener("click", () => review("Changes", message(edits), edits))

const tool = mountMove({
  onChange({ rev }) {
    if (shell || rev === revision) return
    revision = rev
    edits = tool.changes().map(({ change }) => formatMoveChange(change))
    changes.hidden = !edits.length
    changes.textContent = `Changes (${edits.length})`
  },
  dock: { at: shell ? "top" : "bottom", document: dockWindow.document },
  ignore: (element) =>
    !!element.closest("drop-comments, drop-bubble, drop-ins, drop-edit, move-review, dialog[data-review]"),
})

// The frame starts a gap below the history group, which shows only while Design is on, so the page never jumps.
const root = dockWindow.document.querySelector("move-mode-dock")!.shadowRoot!
if (!shell) {
  const hint = document.createElement("span")
  hint.textContent = matchMedia("(pointer: coarse)").matches
    ? "Tap an item, then use the arrows"
    : "Drag an item to move it"
  const style = document.createElement("style")
  style.textContent = `
    .mode > span{padding:0 8px;max-width:calc(100vw - 120px);white-space:normal;line-height:1.3}
    .mode [aria-pressed=false] ~ span,.mode button:not([hidden]) + span{display:none}
  `
  root.append(style)
  root.querySelector(".mode")!.append(changes, hint)
} else {
  const dock = root.querySelector<HTMLElement>(".dock")!
  const history = root.querySelector<HTMLElement>(".history")!
  const fit = () =>
    dockWindow.document.documentElement.style.setProperty(
      "--dock-room",
      `${dock.getBoundingClientRect().top + history.offsetTop + history.offsetHeight + 12}px`,
    )
  // Shown inside another app, such as a Drop review, the host's own bar floats along the bottom: the frame ends above it.
  if (dockWindow !== dockWindow.top) dockWindow.document.documentElement.style.setProperty("--host-room", "64px")
  new dockWindow.ResizeObserver(fit).observe(dock)
  dockWindow.addEventListener("resize", fit)
}

if (new URLSearchParams(dockWindow.location.search).has("stress")) {
  const stress = Object.assign(document.createElement("section"), { ariaLabel: "Generated elements" })
  stress.dataset.stress = ""
  stress.style.cssText = "display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:8px;padding:24px 0"
  const group = Array.from(
    { length: 99 },
    (_, i) => `<i data-stress style="height:14px;border-radius:3px;background:oklch(0.9 0.03 ${(i * 37) % 360})"></i>`,
  ).join("")
  stress.innerHTML =
    `<div data-stress style="display:grid;grid-template-columns:repeat(11,1fr);gap:3px;padding:6px;border-radius:8px;background:oklch(0.97 0.004 90)">${group}</div>`.repeat(
      STRESS / 100,
    )
  document.querySelector("main")!.prepend(stress)
}

tool.start()
