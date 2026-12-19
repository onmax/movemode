import { createContext, destroyContext, domToCanvas } from "modern-screenshot"
import * as v from "valibot"
import { formatMoveChange, MOVE_GUIDE, MoveChangeSchema, type MoveChange } from "../src/change.ts"
import { createEngine, ENGINE_WASM } from "../src/engine.ts"
import { mountMove, MOVE_CSS, type MoveEntry, type MoveState } from "../src/index.ts"

// The pill copies the ViteHub pill's values: its CSS lives in a private package. The panels use the tool's `.mv-float`.
const CSS = `
:host{all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;color-scheme:light dark;font:500 12px/16px ui-sans-serif,system-ui,sans-serif;-webkit-font-smoothing:antialiased;--strong:light-dark(#0a0a0a,#fafafa);--muted:light-dark(#737373,#a3a3a3);--tint:light-dark(rgb(0 0 0/4%),rgb(255 255 255/6%));--hover:light-dark(rgb(0 0 0/5%),rgb(255 255 255/8%));--focus:light-dark(rgb(0 0 0/40%),rgb(255 255 255/45%));--ease:cubic-bezier(.23,1,.32,1)}
*{box-sizing:border-box}
button{all:unset;box-sizing:border-box;cursor:pointer}
svg{flex:none;width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round}
kbd{display:inline-block;min-width:18px;padding:0 4px;border-radius:4px;background:var(--tint);font:500 11px/18px ui-monospace,SFMono-Regular,Menlo,monospace;text-align:center}
.dock{position:fixed;left:50%;bottom:64px;translate:-50% 0;width:max-content;max-width:calc(100vw - 16px)}
:host([data-shell]) .dock{top:12px;bottom:auto}
:host([data-shell]) .pop{top:calc(100% + 8px);bottom:auto}
.pill{display:flex;align-items:center;gap:2px;padding:4px;border:1px solid rgb(255 255 255/12%);border-radius:12px;background:rgb(17 17 17/92%);box-shadow:0 8px 24px rgb(0 0 0/25%);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);color:#d4d4d4;font:500 12px/1 ui-sans-serif,system-ui,sans-serif;pointer-events:auto;user-select:none;white-space:nowrap}
.pill i{flex:none;width:4px}
.pill button{position:relative;display:inline-flex;flex:none;align-items:center;justify-content:center;gap:6px;min-width:28px;height:28px;padding:0 8px;border-radius:8px;transition:background-color 150ms var(--ease),color 150ms var(--ease)}
.pill button[aria-label]{padding:0}
.pill button:disabled{opacity:.5;cursor:default}
.pill button:not(:disabled):active{scale:.96}
.pill button:is([aria-pressed=true],[aria-expanded=true]){background:#fafafa;color:#0a0a0a}
.pill button:focus-visible{outline:1px solid rgb(255 255 255/45%);outline-offset:-1px}
.pill button:is([aria-pressed=true],[aria-expanded=true]):focus-visible{outline-color:rgb(0 0 0/45%)}
.pill b{font-weight:500;font-variant-numeric:tabular-nums}
[data-do=changes] b{min-width:2ch;text-align:left}
.readouts{display:inline-flex;flex:none;align-items:center;gap:6px;height:28px;padding:0 4px;color:#a3a3a3}
.readouts>span{display:inline-flex;gap:.25em}
.readouts b{display:inline-block;color:#fafafa;text-align:right}
.ms{width:4ch}.els{width:5ch}.readouts .engine{color:inherit}
.stack{display:grid}.stack>span{grid-area:1/1;text-align:center}.stack>[hidden]{display:block;visibility:hidden}
.pop{position:absolute;bottom:calc(100% + 8px);left:50%;translate:-50% 0;width:min(420px,100vw - 16px)}
:not(.stack)>[hidden]{display:none!important}
.hint{width:min(340px,100vw - 16px);padding:12px 12px 12px 14px}
.hint header{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;color:var(--strong);font-weight:600}
.hint dl{display:grid;grid-template-columns:auto 1fr;gap:6px 12px;margin:0}
.hint dt{white-space:nowrap}.hint dd{margin:0;color:var(--muted)}
.quiet{display:grid;flex:none;place-items:center;width:28px;height:28px;border-radius:6px;color:var(--muted);transition:background-color 150ms var(--ease),color 150ms var(--ease)}
:is(.quiet,summary,textarea):focus-visible{outline:1px solid var(--focus);outline-offset:-1px}
.agent{display:flex;flex-direction:column;max-height:60vh;overflow:hidden}
.agent header{display:flex;flex:none;align-items:center;gap:8px;height:40px;padding:0 6px 0 12px;box-shadow:inset 0 -1px var(--mv-ring)}
.agent header b{margin-right:auto;color:var(--strong);font-weight:600}
.scroll{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;padding:12px}
.empty{margin:0;color:var(--muted)}
ol{display:grid;grid-template-columns:minmax(0,1fr);gap:8px;margin:0;padding:0;list-style:none}
.change{border-radius:8px;box-shadow:inset 0 0 0 1px var(--mv-ring)}
.row{display:flex;align-items:flex-start;gap:4px;padding:2px 2px 2px 0}
.row pre{flex:1;min-width:0;padding:5px 0 5px 10px;background:none;color:var(--strong)}
.row .quiet svg{rotate:-90deg}.row [aria-expanded=true] svg{rotate:none}
.change small{display:block;padding:0 10px 8px;color:light-dark(#b91c1c,#fca5a5)}
.more{display:grid;gap:8px;padding:2px 10px 10px}
.shots{display:grid;grid-template-columns:minmax(0,1fr);gap:6px}.shots[data-side]{grid-template-columns:repeat(2,minmax(0,1fr))}
figure{margin:0;padding:6px;border-radius:6px;background:var(--tint)}
figcaption{margin-bottom:4px}
.shots canvas{display:block;max-width:100%;height:auto;margin:0 auto;border-radius:3px}
.wait{height:56px;border-radius:3px;background:var(--tint)}
textarea{display:block;width:100%;min-height:28px;margin:0;padding:5px 8px;border:1px solid var(--mv-ring);border-radius:6px;background:none;color:inherit;font:400 12px/16px ui-sans-serif,system-ui,sans-serif;resize:none;field-sizing:content}
textarea::placeholder{color:var(--muted)}
details{margin-top:12px}
summary{width:fit-content;padding:2px 4px;margin-left:-4px;border-radius:4px;color:var(--muted);cursor:pointer}
details pre{margin-top:6px}
pre{margin:0;padding:8px 10px;border-radius:6px;background:var(--tint);font:400 11px/16px ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text}
.cover{position:fixed;pointer-events:auto}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
@media(hover:hover){.pill button:not(:disabled,[aria-pressed=true],[aria-expanded=true]):hover{background:rgb(255 255 255/8%);color:#fafafa}.quiet:hover,summary:hover{background:var(--hover)}}
@media(max-width:639px){
  .dock{left:8px;right:8px;bottom:calc(8px + var(--lift,0px));translate:none;width:auto;max-width:none}
  .pill{flex-wrap:wrap;justify-content:center;row-gap:4px}
  .label{position:absolute;display:block;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
  [data-do=move]{padding:0}
  .readouts{flex-direction:column;align-items:flex-start;justify-content:center;gap:0;font-size:11px;line-height:13px}
  .pop{left:0;translate:none;width:100%}
  .agent{max-height:min(70vh,100dvh - var(--lift,0px) - 120px)}
  :host([data-shell]) .dock{top:8px;bottom:auto}
}
@media(prefers-reduced-motion:reduce){.pill button,.quiet{transition:none}}
`
const icon = (path: string) => `<svg viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`
const UNDO = icon('<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>')
const REDO = icon('<path d="m15 14 5-5-5-5"/><path d="M20 9H10a6 6 0 0 0 0 12h3"/>')
const RESET = icon('<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>')
const MOVE = icon('<path d="M12 2v20M2 12h20"/><path d="m9 5 3-3 3 3M9 19l3 3 3-3M5 9l-3 3 3 3M19 9l3 3-3 3"/>')
const COPY = icon('<rect x="9" y="9" width="12" height="12" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h10"/>')
const CHEVRON = icon('<path d="m6 9 6 6 6-6"/>')
const CLOSE = icon('<path d="M18 6 6 18M6 6l12 12"/>')

const MAC = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
const MOD = MAC ? "⌘" : "Ctrl "
// `?stress` on the page's URL adds 5,000 elements, to time moves on a large page: the benchmark opens it, the dock does not.
const STRESS = 5000
const SAMPLES = 120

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
  <section class="pop hint mv-float" id="hint" aria-label="Shortcuts" hidden>
    <header>Shortcuts<button type="button" class="quiet" data-do="help" aria-label="Close shortcuts">${CLOSE}</button></header>
    <dl>
      <dt>Click</dt><dd>Select an element</dd>
      <dt>Double-click</dt><dd>Select its parent, or edit its text</dd>
      <dt>Drag a handle or a purple edge</dt><dd>Resize, or set padding and margin</dd>
      <dt><kbd>${MOD}B</kbd> <kbd>${MOD}I</kbd> <kbd>${MOD}U</kbd></dt><dd>Bold, italic, underline while editing text</dd>
      <dt><kbd>${MOD}D</kbd></dt><dd>Duplicate</dd>
      <dt><kbd>S</kbd></dt><dd>Open or close styles</dd>
      <dt><kbd>←</kbd> <kbd>→</kbd> <kbd>↑</kbd> <kbd>↓</kbd></dt><dd>Reorder</dd>
      <dt><kbd>${MOD}Z</kbd></dt><dd>Undo</dd>
    </dl>
  </section>
  <section class="pop agent mv-float" id="agent" aria-labelledby="agent-title" hidden>
    <header><b id="agent-title">For the agent</b><button type="button" class="quiet" data-do="changes" aria-label="Close changes">${CLOSE}</button></header>
    <div class="scroll">
      <p class="empty">Nothing changed yet. Select something on the page and change it: each change is written here the way a coding agent reads it.</p>
      <ol class="changes"></ol>
      <div class="reads" hidden>
        <details class="guide"><summary>Guide sent with the changes</summary><pre></pre></details>
        <details><summary>As data</summary><pre class="json"></pre></details>
      </div>
    </div>
  </section>
  <div class="pill" role="toolbar" aria-label="Demo">
    <button type="button" data-do="move" aria-pressed="true" title="Move (M)">${MOVE}<span class="label">Move</span></button>
    <button type="button" data-do="undo" aria-label="Undo" title="Undo (${MOD}Z)" disabled>${UNDO}</button>
    <button type="button" data-do="redo" aria-label="Redo" title="Redo (${MAC ? "⇧⌘Z" : "Ctrl Y"})" disabled>${REDO}</button>
    <button type="button" data-do="reset" aria-label="Reset" title="Put everything back" disabled>${RESET}</button>
    <i></i>
    <button type="button" data-do="changes" aria-expanded="false" aria-controls="agent">Changes <b>0</b></button>
    <button type="button" data-do="copy">${COPY}<span class="stack"><span>Copy for agent</span><span hidden>Copied</span></span></button>
    <i></i>
    <span class="readouts">
      <span title="Median time the tool took over the last ${SAMPLES} pointer moves on the page"><b class="ms">–</b>ms / move on <b class="engine">Rust</b></span>
      <span><b class="els"></b>elements</span>
    </span>
    <button type="button" data-do="help" aria-label="Shortcuts" aria-expanded="false" aria-controls="hint">?</button>
  </div>
</div>
<div class="sr" role="status"></div>`

const $ = <T extends HTMLElement = HTMLElement>(selector: string) => shadow.querySelector<T>(selector)!
const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = "") =>
  Object.assign(document.createElement(tag), { className, textContent: text })
const control = (act: string) => $<HTMLButtonElement>(`.pill [data-do=${act}]`)
const status = $(".sr")
const list = $(".changes")
const hintOpen = () => !$("#hint").hidden
const agentOpen = () => !$("#agent").hidden
const fromDemo = (e: Event) => e.composedPath().includes(host)

// Registered before the tool's own listeners, so the demo's keys and Escape on its panels come first, and keys pressed
// on the demo's controls reach only them. In the frame's parent, which the tool doesn't listen to, the demo undoes and
// redoes itself. Elements there come from another window, so no `instanceof` here.
const onKey = (e: KeyboardEvent) => {
  const from = e.composedPath()[0] as Partial<HTMLElement>
  const typing = !!from.isContentEditable || /^(input|textarea|select)$/i.test(from.tagName ?? "")
  const ours = fromDemo(e)
  const history = !typing && (e.metaKey || e.ctrlKey) && /^[yz]$/i.test(e.key)
  if (e.key === "Escape" && (ours || !typing) && (agentOpen() || hintOpen())) {
    if (agentOpen()) showAgent(false, ours)
    else showHint(false)
    e.preventDefault()
  } else if (!typing && !e.metaKey && !e.ctrlKey && !e.altKey && /^[mM?]$/.test(e.key)) {
    if (e.key === "?") showHint(!hintOpen())
    else setMoving(!moving)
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

// The time the tool takes for each pointer move on the page, hover or drag: window capture runs before its handler on
// its surface, window bubble after.
const samples: number[] = []
let movedAt = 0
const onSurface = (e: Event) => moving && (e.target as Element).localName === "move-mode"
addEventListener("pointermove", (e) => onSurface(e) && (movedAt = performance.now()), true)

let moving = false
let state: MoveState = { rev: 0, undo: false, redo: false, selected: null }
let entries: MoveEntry[] = []
const notes = new WeakMap<Element, string>()
const expanded = new WeakSet<Element>()

const tool = mountMove({
  ignore: (element) => element === host || !!element.closest("drop-comments, drop-bubble, drop-ins, drop-edit"),
  onChange(next) {
    const edited = next.rev !== state.rev
    state = next
    if (edited) entries = tool.changes()
    render(edited)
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

addEventListener("pointermove", (e) => {
  if (!movedAt || !onSurface(e)) return
  samples.push(performance.now() - movedAt)
  if (samples.length > SAMPLES) samples.shift()
  movedAt = 0
  readout()
})

const pageElements = document.body.getElementsByTagName("*")
let reading = 0
function readout() {
  if (reading) return
  reading = requestAnimationFrame(() => {
    reading = 0
    const sorted = samples.toSorted((a, b) => a - b)
    const mid = sorted.length >> 1
    const median = sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
    $(".ms").textContent = sorted.length ? median.toFixed(2) : "–"
    $(".els").textContent = pageElements.length.toLocaleString("en")
  })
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
  render(false)
}

function showHint(on: boolean) {
  if (on) showAgent(false)
  $("#hint").hidden = !on
  control("help").setAttribute("aria-expanded", String(on))
}

function showAgent(on: boolean, refocus = false) {
  if (on) showHint(false)
  $("#agent").hidden = !on
  control("changes").setAttribute("aria-expanded", String(on))
  if (on) {
    $<HTMLButtonElement>("#agent .quiet").focus()
    void shoot()
  } else if (refocus) control("changes").focus()
}

// The page runs the Rust engine. If the wasm cannot start, the tool keeps its own JS one and the readout says so.
void createEngine(ENGINE_WASM)
  .then((engine) => {
    tool.useEngine(engine)
    samples.length = 0
    return readout()
  })
  .catch(() => ($(".engine").textContent = "JS"))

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

function block({ change, element }: MoveEntry, i: number) {
  const note = notes.get(element)?.replace(/\s+/g, " ").trim()
  return `${i + 1}. ${formatMoveChange(change).replaceAll("\n", "\n   ")}${note ? `\n   Reviewer's note: ${note}` : ""}`
}
const guide = () =>
  `${entries.length} ${entries.length === 1 ? "change" : "changes"} made in Move on ${JSON.stringify(document.title)}.\n${MOVE_GUIDE}`
const agentText = () => `${guide()}\n\n${entries.map(block).join("\n\n")}`

function writeUp() {
  entries.forEach((entry, i) => (list.children[i]!.querySelector("pre")!.textContent = block(entry, i)))
  $(".guide pre").textContent = guide()
  $(".json").textContent = JSON.stringify(
    entries.map(({ change, element }) => ({ ...change, note: notes.get(element)?.trim() || undefined })),
    null,
    1,
  )
}

function row({ change, element }: MoveEntry, i: number) {
  const item = make("li", "change")
  const head = make("div", "row")
  const more = make("div", "more")
  more.hidden = !expanded.has(element)
  const open = make("button", "quiet")
  open.type = "button"
  open.innerHTML = CHEVRON
  open.setAttribute("aria-label", `Before and after, and a note, for change ${i + 1}`)
  open.setAttribute("aria-expanded", String(!more.hidden))
  open.addEventListener("click", () => {
    more.hidden = !more.hidden
    open.setAttribute("aria-expanded", String(!more.hidden))
    if (more.hidden) expanded.delete(element)
    else expanded.add(element)
    paint()
    void shoot()
  })
  head.append(make("pre"), open)
  const note = make("textarea")
  note.rows = 1
  note.placeholder = "Note for the agent"
  note.setAttribute("aria-label", `Note for the agent on change ${i + 1}`)
  note.value = notes.get(element) ?? ""
  note.addEventListener("input", () => {
    notes.set(element, note.value)
    writeUp()
  })
  more.append(make("div", "shots"), note)
  item.append(head)
  if (!v.safeParse(MoveChangeSchema, change).success)
    item.append(make("small", "", "This change does not fit the schema."))
  item.append(more)
  return item
}

function render(edited: boolean) {
  control("move").setAttribute("aria-pressed", String(moving))
  control("undo").disabled = !state.undo
  control("redo").disabled = !state.redo
  control("reset").disabled = !entries.length
  if (!edited) return
  $("[data-do=changes] b").textContent = String(entries.length)
  $(".empty").hidden = entries.length > 0
  $(".reads").hidden = entries.length === 0
  list.replaceChildren(...entries.map(row))
  writeUp()
  paint()
  readout()
  void shoot()
}

// Before and after pictures: the whole page drawn twice, as it is and as it was published, and cropped to each change.
let shot: {
  rev: number
  before: HTMLCanvasElement
  after: HTMLCanvasElement
  scale: number
  x: number
  y: number
} | null = null
let shooting = 0
function crop(from: HTMLCanvasElement, change: MoveChange, which: "before" | "after") {
  const { scale, x, y } = shot!
  const { before, after = before } = change.box
  const pad = 16
  const left = Math.max(x, Math.min(before.x, after.x) - pad),
    top = Math.max(y, Math.min(before.y, after.y) - pad)
  const right = Math.min(x + from.width / scale, Math.max(before.x + before.w, after.x + after.w) + pad)
  const bottom = Math.min(y + from.height / scale, Math.max(before.y + before.h, after.y + after.h) + pad)
  const canvas = make("canvas")
  canvas.width = Math.max(1, Math.round((right - left) * scale))
  canvas.height = Math.max(1, Math.round((bottom - top) * scale))
  canvas.style.width = `${right - left}px`
  const ctx = canvas.getContext("2d")!
  ctx.drawImage(
    from,
    (left - x) * scale,
    (top - y) * scale,
    canvas.width,
    canvas.height,
    0,
    0,
    canvas.width,
    canvas.height,
  )
  const box = which === "before" ? before : change.box.after
  if (box) {
    const shown = Math.min(1, 360 / (right - left))
    ctx.lineWidth = (2 / shown) * scale
    ctx.strokeStyle = "oklch(0.62 0.18 255)"
    if (which === "before") ctx.setLineDash([(6 * ctx.lineWidth) / 2, (4 * ctx.lineWidth) / 2])
    ctx.strokeRect((box.x - left) * scale, (box.y - top) * scale, box.w * scale, box.h * scale)
  }
  return { canvas, wide: (right - left) / (bottom - top) > 1.6 }
}
function paint() {
  const fresh = shot?.rev === state.rev
  entries.forEach(({ change, element }, i) => {
    if (!expanded.has(element)) return
    const slot = list.children[i]!.querySelector(".shots")!
    const figures = (["before", "after"] as const).map((which) => {
      const figure = make("figure")
      figure.append(make("figcaption", "mv-label", which === "before" ? "Before" : "After"))
      const picture = fresh ? crop(shot![which], change, which) : null
      figure.append(picture?.canvas ?? make("div", "wait"))
      return { figure, wide: picture?.wide ?? true }
    })
    slot.toggleAttribute("data-side", !figures[0]!.wide)
    slot.replaceChildren(...figures.map(({ figure }) => figure))
  })
}
// modern-screenshot reads default styles from elements it adds to a frame of its own. In a sandboxed frame without an
// origin it cannot read that frame, so it gets a shadow root: no style of the page reaches in.
function styleProbe() {
  const probe = make("div")
  probe.style.cssText = "all:initial;display:block;position:fixed;width:0;height:0;overflow:hidden"
  const body = probe.attachShadow({ mode: "closed" })
  shadow.append(probe)
  const doc = {
    body,
    createElement: (name: string) => document.createElement(name),
    createElementNS: (space: string, name: string) => document.createElementNS(space, name),
  }
  return {
    contentWindow: { document: doc, getComputedStyle: (el: Element, pseudo?: string) => getComputedStyle(el, pseudo) },
    remove: () => probe.remove(),
  }
}
async function shoot() {
  if (!agentOpen() || !entries.some(({ element }) => expanded.has(element)) || shot?.rev === state.rev) return
  const run = ++shooting
  await new Promise((resolve) => setTimeout(resolve, 350))
  if (run !== shooting) return
  const rev = state.rev
  const page = document.body.getBoundingClientRect()
  const [x, y, w, h] = [page.left + scrollX, page.top + scrollY, page.width, page.height]
  const scale = Math.min(devicePixelRatio, 2, Math.sqrt(10e6 / (w * h)))
  const take = async () => {
    const context = await createContext(document.body, { scale, style: { margin: "0" } })
    if (origin === "null") context.sandbox = styleProbe() as unknown as HTMLIFrameElement
    return domToCanvas(context).finally(() => destroyContext(context))
  }
  const after = await take()
  if (run !== shooting || rev !== state.rev) return
  // The page shows as it was published while the second picture is taken, so a still copy covers it meanwhile.
  const cover = make("canvas", "cover")
  cover.width = after.width
  cover.height = after.height
  cover.getContext("2d")!.drawImage(after, 0, 0)
  cover.style.cssText = `left:${x - scrollX}px;top:${y - scrollY}px;width:${w}px;height:${h}px`
  shadow.prepend(cover)
  const before = await tool.published(take).finally(() => cover.remove())
  shot = { rev, before, after, scale, x, y }
  paint()
}

async function copy() {
  const text = agentText()
  await dockWindow.navigator.clipboard.writeText(text).catch(() => {
    // A sandboxed frame has no clipboard API. The old command still works there, from a selected field.
    const field = make("textarea")
    field.value = text
    shadow.append(field)
    field.select()
    const copied = dockWindow.document.execCommand("copy")
    field.remove()
    if (!copied) dockWindow.parent.postMessage({ __drop: true, type: "copy", text }, "*")
  })
  const [label, done] = shadow.querySelectorAll<HTMLElement>(".stack>span")
  const copied = (on: boolean) => {
    label!.hidden = on
    done!.hidden = !on
  }
  copied(true)
  status.textContent = "Copied for the agent"
  setTimeout(() => copied(false), 1600)
}

shadow.addEventListener("click", (event) => {
  const button = (event.target as Element).closest<HTMLElement>("button")
  if (!button) return
  const act = button.dataset.do
  if (act === "move") setMoving(!moving)
  else if (act === "undo") tool.undo()
  else if (act === "redo") tool.redo()
  else if (act === "reset") tool.reset()
  else if (act === "changes") showAgent(!agentOpen(), true)
  else if (act === "copy") void copy()
  else if (act === "help") showHint(!hintOpen())
})

readout()
setMoving(true)
