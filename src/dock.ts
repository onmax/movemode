import { MOVE_CSS, type MoveState, type MoveTool } from "./move.ts"

export type DockOptions = {
  /** Float the dock 64px above the bottom of the window (the default), or 12px below its top. */
  at?: "top" | "bottom"
  /** Where the dock goes and whose keys it reads, such as a frame's parent. The page's document by default. */
  document?: Document
}

// The pill has the card's look and its --mv-pill-* properties. The history group is the tab the selected element's
// card has, with its --mv-nav-* properties: it comes out from under the pill on the page's side.
const CSS = `
:host{all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;color-scheme:light dark;font:500 12px/16px ui-sans-serif,system-ui,sans-serif;-webkit-font-smoothing:antialiased;--ease:var(--mv-ease,cubic-bezier(.23,1,.32,1))}
*{box-sizing:border-box}
button{all:unset;box-sizing:border-box;cursor:pointer}
svg{flex:none;width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round}
.dock{position:fixed;left:50%;bottom:calc(64px + var(--lift,0px));translate:-50% 0;width:max-content}
:host([data-at=top]) .dock{top:calc(12px + var(--mv-dock-offset,0px));bottom:auto}
.pill{display:flex;align-items:center;gap:2px;padding:4px;border:1px solid var(--mv-pill-ring,rgb(255 255 255/12%));border-radius:var(--mv-pill-radius,12px);background:var(--mv-pill-bg,rgb(17 17 17/92%));box-shadow:var(--mv-pill-shadow,0 8px 24px rgb(0 0 0/25%));backdrop-filter:var(--mv-pill-blur,blur(8px));-webkit-backdrop-filter:var(--mv-pill-blur,blur(8px));color:var(--mv-pill-ink,#d4d4d4);font:500 12px/1 ui-sans-serif,system-ui,sans-serif;pointer-events:auto;user-select:none;white-space:nowrap}
.mode{position:relative;z-index:1}
.history{position:absolute;left:50%;bottom:calc(100% - 8px);translate:-50% 0;gap:0;padding:0 1px 8px;border-color:var(--mv-nav-ring,var(--mv-pill-ring,rgb(255 255 255/12%)));border-radius:8px;background:var(--mv-nav-bg,var(--mv-pill-bg,rgb(17 17 17/92%)));--_mv-tab-ink:var(--mv-nav-ink);color:var(--_mv-tab-ink,var(--mv-pill-ink,#d4d4d4));color-scheme:dark;box-shadow:none;backdrop-filter:none;-webkit-backdrop-filter:none;transition:opacity 200ms var(--ease),transform 200ms var(--ease),visibility 200ms}
:host([data-at=top]) .history{top:calc(100% - 8px);bottom:auto;padding:8px 1px 0}
.history[inert]{opacity:0;visibility:hidden;transform:translateY(12px)}
:host([data-at=top]) .history[inert]{transform:translateY(-12px)}
.pill button{position:relative;display:inline-flex;flex:none;align-items:center;justify-content:center;gap:6px;min-width:28px;height:28px;padding:0 8px;border-radius:8px;transition:background-color 150ms var(--ease),color 150ms var(--ease)}
.pill button[hidden]{display:none}
.pill button[aria-label]{padding:0}
.pill button:disabled{opacity:.5;cursor:default}
.pill button:not(:disabled):active{scale:.96}
.pill button[aria-pressed=true]{background:var(--mv-pill-on,#fafafa);color:var(--mv-pill-on-ink,#0a0a0a)}
.pill button:focus-visible{outline:1px solid var(--_mv-tab-ink,var(--mv-pill-focus,rgb(255 255 255/45%)));outline-offset:-1px}
.pill button[aria-pressed=true]:focus-visible{outline-color:rgb(0 0 0/45%)}
.history button{min-width:20px;width:22px;height:20px;border-radius:5px}.history button::before{content:'';position:absolute;inset:-5px 0}.history svg{width:12px;height:12px;stroke-width:2}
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
@media(pointer:coarse){.mode button{min-height:44px}}
@media(hover:hover){.pill button:not(:disabled,[aria-pressed=true]):hover,.confirm button:not([data-do=confirm]):hover{background:var(--mv-pill-hover,rgb(255 255 255/8%));color:var(--_mv-tab-ink,var(--mv-pill-ink-hover,#fafafa))}}
@media(prefers-reduced-motion:reduce){.pill button,.confirm button,.history{transition:none}}
`
const icon = (path: string) => `<svg viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`
const DESIGN = icon(
  '<path d="M15.707 21.293a1 1 0 0 1-1.414 0l-1.586-1.586a1 1 0 0 1 0-1.414l5.586-5.586a1 1 0 0 1 1.414 0l1.586 1.586a1 1 0 0 1 0 1.414z"/><path d="m18 13-1.375-6.874a1 1 0 0 0-.746-.776L3.235 2.028a1 1 0 0 0-1.207 1.207L5.35 15.879a1 1 0 0 0 .776.746L13 18"/><path d="m2.3 2.3 7.286 7.286"/><circle cx="11" cy="11" r="2"/>',
)
const UNDO = icon('<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>')
const REDO = icon('<path d="m15 14 5-5-5-5"/><path d="M20 9H10a6 6 0 0 0 0 12h3"/>')
const RESET = icon('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>')

export type Dock = {
  host: HTMLElement
  /** Turn the tool on or off and show it on the toggle. */
  set: (on: boolean) => void
  render: (state: MoveState) => void
  say: (text: string) => void
  remove: () => void
}

/** The Design toggle, with Undo, Redo and Reset beside it while it is on, in a shadow root of its own. */
export function createDock(
  tool: MoveTool,
  toolRoot: ShadowRoot,
  { at = "bottom", document: doc = document }: DockOptions,
): Dock {
  const view = doc.defaultView!
  const mac = /Mac|iPhone|iPad/.test(view.navigator.platform || view.navigator.userAgent)
  const host = doc.createElement("move-mode-dock")
  host.dataset.at = at
  const shadow = host.attachShadow({ mode: "open" })
  shadow.innerHTML = `<style>${MOVE_CSS}${CSS}</style>
<div class="dock">
  <div class="pill mode" role="toolbar" aria-label="movemode">
    <button type="button" data-do="design" aria-pressed="false" title="Design (D)" aria-keyshortcuts="D">${DESIGN}<span>Design</span></button>
  </div>
  <div class="pill history" role="group" aria-label="History" inert>
    <button type="button" data-do="undo" aria-label="Undo" title="Undo (${mac ? "⌘" : "Ctrl "}Z)" disabled>${UNDO}</button>
    <button type="button" data-do="redo" aria-label="Redo" title="Redo (${mac ? "⇧⌘Z" : "Ctrl Y"})" disabled>${REDO}</button>
    <button type="button" data-do="reset" aria-label="Reset" title="Put everything back" disabled>${RESET}</button>
  </div>
  <dialog class="confirm mv-float" role="alertdialog" aria-labelledby="confirm-title" aria-describedby="confirm-note">
    <h2 id="confirm-title">Reset all changes?</h2>
    <p id="confirm-note">This undoes every edit on the page.</p>
    <div><button type="button" data-do="cancel">Cancel</button><button type="button" data-do="confirm">Reset</button></div>
  </dialog>
</div>
<div class="sr" role="status"></div>`
  const $ = <T extends HTMLElement = HTMLButtonElement>(selector: string) => shadow.querySelector<T>(selector)!
  const toggle = $("[data-do=design]")
  const history = $<HTMLElement>(".history")
  const confirm = $<HTMLDialogElement>(".confirm")
  let on = false
  let state: MoveState = { rev: 0, undo: false, redo: false, changed: 0, selected: null }

  function set(next: boolean) {
    on = next
    if (on) tool.start()
    else tool.stop()
    toggle.setAttribute("aria-pressed", String(on))
    history.inert = !on
  }
  function render(next: MoveState) {
    state = next
    $("[data-do=undo]").disabled = !state.undo
    $("[data-do=redo]").disabled = !state.redo
    $("[data-do=reset]").disabled = !next.changed
  }

  // Registered before the tool's own listeners, so the dock's keys come first, and keys pressed on its controls reach
  // only them. In a document the tool doesn't listen to, such as a frame's parent, the dock undoes and redoes itself.
  // Elements there come from another window, so no `instanceof` here.
  const page = toolRoot.host.ownerDocument.defaultView!
  const onKey = (e: KeyboardEvent) => {
    const from = e.composedPath()[0] as Partial<HTMLElement>
    const typing = !!from.isContentEditable || /^(input|textarea|select)$/i.test(from.tagName ?? "")
    const ours = e.composedPath().includes(host)
    const undoKey = !typing && (e.metaKey || e.ctrlKey) && /^[yz]$/i.test(e.key)
    if (confirm.open) {
      if (ours) e.stopImmediatePropagation()
      return
    }
    if (from.closest?.(":modal")) return
    if (!typing && !e.metaKey && !e.ctrlKey && !e.altKey && /^d$/i.test(e.key)) {
      set(!on)
      e.preventDefault()
    } else if (undoKey && e.currentTarget !== page) {
      if (e.key.toLowerCase() === "z" && !e.shiftKey) tool.undo()
      else tool.redo()
      e.preventDefault()
    } else if (!ours || undoKey) return
    e.stopImmediatePropagation()
  }
  page.addEventListener("keydown", onKey, true)
  if (view !== page) view.addEventListener("keydown", onKey, true)

  // On a narrow screen the card with the style panel open is a sheet at the bottom, so a dock there rides above it.
  const lift = new MutationObserver(() => {
    const card = toolRoot.querySelector<HTMLElement>(".mv-card[data-open]:not([hidden])")
    $<HTMLElement>(".dock").style.setProperty("--lift", `${page.innerWidth < 640 && card ? card.offsetHeight : 0}px`)
  })
  if (at === "bottom" && view === page)
    lift.observe(toolRoot, { subtree: true, childList: true, attributeFilter: ["hidden", "data-open"] })

  // On the page's side of the dock, centred on it, or on the other side when it doesn't fit there.
  function askReset() {
    const group = history.getBoundingClientRect()
    confirm.showModal()
    const below = group.bottom + 8
    const above = group.top - 8 - confirm.offsetHeight
    const top =
      at === "top" ? (below + confirm.offsetHeight <= view.innerHeight ? below : above) : above >= 8 ? above : below
    confirm.style.top = `${Math.max(8, top)}px`
    $("[data-do=cancel]").focus()
  }
  confirm.addEventListener("close", () => ($("[data-do=reset]").disabled ? toggle : $("[data-do=reset]")).focus())

  shadow.addEventListener("click", (event) => {
    const act = (event.target as Element).closest<HTMLElement>("button")?.dataset.do
    if (act === "design") set(!on)
    else if (act === "undo") tool.undo()
    else if (act === "redo") tool.redo()
    else if (act === "reset") askReset()
    else if (act === "cancel") confirm.close()
    else if (act === "confirm") {
      tool.reset()
      confirm.close()
    }
  })
  doc.documentElement.append(host)

  return {
    host,
    set,
    render,
    say: (text) => ($<HTMLElement>(".sr").textContent = text),
    remove() {
      page.removeEventListener("keydown", onKey, true)
      view.removeEventListener("keydown", onKey, true)
      lift.disconnect()
      host.remove()
    },
  }
}
