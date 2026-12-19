import { createEngine, ENGINE_WASM } from "../src/engine.ts"
import { mountMove, MOVE_CSS, type MoveState } from "../src/index.ts"

// The pill copies the ViteHub pill's values: its CSS lives in a private package. The panels use the tool's `.mv-float`.
const CSS = `
:host{all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;color-scheme:light dark;font:500 12px/16px ui-sans-serif,system-ui,sans-serif;-webkit-font-smoothing:antialiased;--strong:light-dark(#0a0a0a,#fafafa);--muted:light-dark(#737373,#a3a3a3);--ease:cubic-bezier(.23,1,.32,1)}
*{box-sizing:border-box}
button{all:unset;box-sizing:border-box;cursor:pointer}
svg{flex:none;width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round}
.dock{position:fixed;left:50%;bottom:64px;translate:-50% 0;width:max-content;max-width:calc(100vw - 16px)}
:host([data-shell]) .dock{top:12px;bottom:auto}
.pill{display:flex;align-items:center;gap:2px;padding:4px;border:1px solid rgb(255 255 255/12%);border-radius:12px;background:rgb(17 17 17/92%);box-shadow:0 8px 24px rgb(0 0 0/25%);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);color:#d4d4d4;font:500 12px/1 ui-sans-serif,system-ui,sans-serif;pointer-events:auto;user-select:none;white-space:nowrap}
.pill button{position:relative;display:inline-flex;flex:none;align-items:center;justify-content:center;gap:6px;min-width:28px;height:28px;padding:0 8px;border-radius:8px;transition:background-color 150ms var(--ease),color 150ms var(--ease)}
.pill button[aria-label]{padding:0}
.pill button:disabled{opacity:.5;cursor:default}
.pill button:not(:disabled):active{scale:.96}
.pill button[aria-pressed=true]{background:#fafafa;color:#0a0a0a}
.pill button:focus-visible{outline:1px solid rgb(255 255 255/45%);outline-offset:-1px}
.pill button[aria-pressed=true]:focus-visible{outline-color:rgb(0 0 0/45%)}
.confirm{position:fixed;left:50%;top:0;margin:0;translate:-50% 0;width:min(300px,100vw - 16px);padding:14px;border:0;color-scheme:dark;color:var(--mv-float-ink,#e5e5e5);background:var(--mv-float-bg,#171717)}
.confirm::backdrop{background:transparent}
.confirm h2{margin:0 0 4px;font-size:13px;line-height:20px;color:#fafafa;font-weight:600}
.confirm p{margin:0 0 12px;color:#a3a3a3}
.confirm div{display:flex;justify-content:flex-end;gap:6px}
.confirm button{display:inline-flex;align-items:center;justify-content:center;height:28px;padding:0 12px;border-radius:8px;box-shadow:inset 0 0 0 1px rgb(255 255 255/12%);transition:background-color 150ms var(--ease),color 150ms var(--ease)}
.confirm button:not(:disabled):active{scale:.96}
.confirm button[data-do=confirm]{background:#fafafa;color:#0a0a0a;box-shadow:none}
.confirm button:focus-visible{outline:1px solid rgb(255 255 255/45%);outline-offset:2px}
.confirm button[data-do=confirm]:focus-visible{outline-color:#fafafa}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
@media(hover:hover){.pill button:not(:disabled,[aria-pressed=true]):hover,.confirm button:not([data-do=confirm]):hover{background:rgb(255 255 255/8%);color:#fafafa}}
@media(max-width:639px){
  .dock{left:8px;right:8px;bottom:calc(8px + var(--lift,0px));translate:none;width:auto;max-width:none}
  .pill{flex-wrap:wrap;justify-content:center;row-gap:4px}
  .label{position:absolute;display:block;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
  [data-do=move]{padding:0}
  :host([data-shell]) .dock{top:8px;bottom:auto}
}
@media(prefers-reduced-motion:reduce){.pill button,.confirm button{transition:none}}
`
const icon = (path: string) => `<svg viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`
const UNDO = icon('<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>')
const REDO = icon('<path d="m15 14 5-5-5-5"/><path d="M20 9H10a6 6 0 0 0 0 12h3"/>')
const RESET = icon('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>')
const MOVE = icon('<path d="M12 2v20M2 12h20"/><path d="m9 5 3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3"/>')

const MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
const MOD = MAC ? "⌘" : "Ctrl "
// `?stress` on the page's URL adds 5,000 elements, to time moves on a large page: the benchmark opens it, the dock does not.
const STRESS = 5000

// `pnpm demo` shows the page in a frame that starts below the dock at the top, so nothing of the page or the tool goes
// under it, and a host's own bar along the bottom (Drop's review pill) never covers the dock.
// The dock then lives in the frame's parent, and its keys, clicks and clipboard are that window's. Loaded into a page
// on its own, as the docs playground does, the dock floats over the page.
const shell = frameElement?.hasAttribute("data-movemode-page") ? frameElement : null
const dockWindow = (shell?.ownerDocument.defaultView ?? window) as Window & typeof globalThis
const host = document.createElement("movemode-demo")
host.toggleAttribute("data-shell", !!shell)
const shadow = host.attachShadow({ mode: "open" })
shadow.innerHTML = `<style>${MOVE_CSS}${CSS}</style>
<div class="dock">
  <div class="pill" role="toolbar" aria-label="Demo">
    <button type="button" data-do="move" aria-pressed="true" title="Move (M)">${MOVE}<span class="label">Move</span></button>
    <button type="button" data-do="undo" aria-label="Undo" title="Undo (${MOD}Z)" disabled>${UNDO}</button>
    <button type="button" data-do="redo" aria-label="Redo" title="Redo (${MAC ? "⇧⌘Z" : "Ctrl Y"})" disabled>${REDO}</button>
    <button type="button" data-do="reset" aria-label="Reset" title="Put everything back" disabled>${RESET}</button>
  </div>
  <dialog class="confirm mv-float" role="alertdialog" aria-labelledby="confirm-title" aria-describedby="confirm-note">
    <h2 id="confirm-title">Reset all changes?</h2>
    <p id="confirm-note">This undoes every edit on the page.</p>
    <div><button type="button" data-do="cancel">Cancel</button><button type="button" data-do="confirm">Reset</button></div>
  </dialog>
</div>
<div class="sr" role="status"></div>`

const $ = <T extends HTMLElement = HTMLElement>(selector: string) => shadow.querySelector<T>(selector)!
const control = (act: string) => $<HTMLButtonElement>(`.pill [data-do=${act}]`)
const status = $(".sr")
const confirm = $<HTMLDialogElement>(".confirm")
const fromDemo = (e: Event) => e.composedPath().includes(host)

// Registered before the tool's own listeners, so the demo's keys come first, and keys pressed on the demo's controls
// reach only them. In the frame's parent, which the tool doesn't listen to, the demo undoes and redoes itself.
// Elements there come from another window, so no `instanceof` here.
const onKey = (e: KeyboardEvent) => {
  const from = e.composedPath()[0] as Partial<HTMLElement>
  const typing = !!from.isContentEditable || /^(input|textarea|select)$/i.test(from.tagName ?? "")
  const ours = fromDemo(e)
  const history = !typing && (e.metaKey || e.ctrlKey) && /^[yz]$/i.test(e.key)
  if (confirm.open) {
    if (ours) e.stopImmediatePropagation()
    return
  }
  if (!typing && !e.metaKey && !e.ctrlKey && !e.altKey && /^[mM]$/.test(e.key)) {
    setMoving(!moving)
    e.preventDefault()
  } else if (history && e.currentTarget !== window) {
    if (e.key.toLowerCase() === "z" && !e.shiftKey) tool.undo()
    else tool.redo()
    e.preventDefault()
  } else if (!ours || history) return
  e.stopImmediatePropagation()
}
addEventListener("keydown", onKey, true)
if (shell) dockWindow.addEventListener("keydown", onKey, true)

let moving = false
let state: MoveState = { rev: 0, undo: false, redo: false, selected: null }
let edits = 0

const tool = mountMove({
  ignore: (element) => element === host || !!element.closest("drop-comments, drop-bubble, drop-ins, drop-edit"),
  onChange(next) {
    if (next.rev !== state.rev) edits = tool.changes().length
    state = next
    render()
  },
  onLeave: () => setMoving(false),
  say: (text) => (status.textContent = text),
})
dockWindow.document.documentElement.append(host)
// The frame starts a gap below the pill, however tall it wraps.
if (shell) {
  const dock = $(".dock")
  const fit = () =>
    dockWindow.document.documentElement.style.setProperty(
      "--dock-room",
      `${dock.getBoundingClientRect().bottom + 12}px`,
    )
  // Shown inside another app, such as a Drop review, the host's own bar floats along the bottom: the frame ends above it.
  if (dockWindow !== dockWindow.top) dockWindow.document.documentElement.style.setProperty("--host-room", "64px")
  new dockWindow.ResizeObserver(fit).observe(dock)
  dockWindow.addEventListener("resize", fit)
}

// On a narrow screen the card with the style panel open is a sheet at the bottom, so the pill rides above it, unless
// the page's frame already starts below the pill.
const toolRoot = document.querySelector("move-mode")!.shadowRoot!
let lifted = 0
if (!shell)
  new MutationObserver(() => {
    const card = toolRoot.querySelector<HTMLElement>(".mv-card[data-open]:not([hidden])")
    const lift = innerWidth < 640 && card ? card.offsetHeight : 0
    if (lift !== lifted) $(".dock").style.setProperty("--lift", `${(lifted = lift)}px`)
  }).observe(toolRoot, {
    subtree: true,
    childList: true,
    attributeFilter: ["hidden", "data-open"],
  })

function setMoving(on: boolean) {
  moving = on
  if (on) tool.start()
  else tool.stop()
  render()
}

function render() {
  control("move").setAttribute("aria-pressed", String(moving))
  control("undo").disabled = !state.undo
  control("redo").disabled = !state.redo
  control("reset").disabled = !edits
}

// Below the pill, centred on it, or above it when the pill rides at the bottom of the window.
function askReset() {
  const pill = $(".pill").getBoundingClientRect()
  confirm.showModal()
  const room = pill.bottom + 8
  confirm.style.top = `${room + confirm.offsetHeight <= dockWindow.innerHeight ? room : Math.max(8, pill.top - 8 - confirm.offsetHeight)}px`
  $("[data-do=confirm]").focus()
}
confirm.addEventListener("close", () => (control("reset").disabled ? control("move") : control("reset")).focus())

// The page runs the Rust engine. If the wasm cannot start, the tool keeps its own JS one.
void createEngine(ENGINE_WASM)
  .then((engine) => tool.useEngine(engine))
  .catch(() => {})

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

shadow.addEventListener("click", (event) => {
  const button = (event.target as Element).closest<HTMLElement>("button")
  const act = button?.dataset.do
  if (act === "move") setMoving(!moving)
  else if (act === "undo") tool.undo()
  else if (act === "redo") tool.redo()
  else if (act === "reset") askReset()
  else if (act === "cancel") confirm.close()
  else if (act === "confirm") {
    tool.reset()
    confirm.close()
  }
})

setMoving(true)
