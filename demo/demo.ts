import * as v from "valibot"
import { formatMoveChange, MOVE_GUIDE, MoveChangeSchema, ordinal, type MoveChange } from "../src/change.ts"
import { createEngine, ENGINE_WASM, type MoveEngine } from "../src/engine.ts"
import { mountMove, MOVE_CSS, type MoveEntry, type MoveState } from "../src/index.ts"

// The pill copies the ViteHub pill's values: its CSS lives in a private package.
const CSS = `
:host{all:initial;position:fixed;inset:0;z-index:2147483647;pointer-events:none;color-scheme:light dark;font:500 12px/16px ui-sans-serif,system-ui,sans-serif;-webkit-font-smoothing:antialiased}
*{box-sizing:border-box}
button{all:unset;box-sizing:border-box;cursor:pointer}
svg{flex:none;width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round}
kbd{display:inline-block;min-width:18px;padding:0 4px;border-radius:4px;background:light-dark(rgb(0 0 0/6%),rgb(255 255 255/10%));font:500 11px/18px ui-monospace,SFMono-Regular,Menlo,monospace;text-align:center}
.dock{position:fixed;left:50%;bottom:12px;translate:-50% 0;display:flex;flex-direction:column;align-items:center;gap:8px;width:max-content;max-width:calc(100vw - 16px)}
.pill{display:flex;align-items:center;gap:2px;max-width:100%;padding:4px;border:1px solid rgb(255 255 255/12%);border-radius:12px;background:rgb(17 17 17/92%);box-shadow:0 8px 24px rgb(0 0 0/25%);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);color:#d4d4d4;font:500 12px/1 ui-sans-serif,system-ui,sans-serif;pointer-events:auto;user-select:none;white-space:nowrap}
.pill i{flex:none;width:4px}
.pill button{position:relative;display:inline-flex;flex:none;align-items:center;justify-content:center;gap:6px;min-width:28px;height:28px;padding:0 8px;border-radius:8px;transition:background-color 150ms cubic-bezier(.23,1,.32,1),color 150ms cubic-bezier(.23,1,.32,1)}
.pill button[data-do=undo],.pill button[data-do=redo],.pill button[data-do=reset],.pill button[data-do=help]{padding:0}
.pill button:disabled{opacity:.5;cursor:default}
.pill button:not(:disabled):active{scale:.96}
.pill button:is([aria-pressed=true],[aria-expanded=true]),.pill .primary{background:#fafafa;color:#0a0a0a}
.pill button:focus-visible{outline:1px solid rgb(255 255 255/45%);outline-offset:-1px}
.pill .primary:focus-visible{outline-color:rgb(0 0 0/45%)}
.seg{display:inline-flex;flex:none;gap:2px}
.readout{flex:none;display:inline-flex;align-items:center;height:28px;padding:0 8px;color:#a3a3a3;font-variant-numeric:tabular-nums}
.readout span{display:inline-block;width:4ch;margin-right:.3em;color:#fafafa;text-align:right}
.readout b{display:inline-block;width:2.6em;margin-left:.3em;color:#fafafa;font-weight:500}
.note{flex:none;padding:0 8px;color:#fca5a5}.note:empty{display:none}
.stack{display:grid}.stack>span{grid-area:1/1;text-align:center}.stack>[hidden]{display:block;visibility:hidden}
.hint{width:min(340px,100%);padding:12px 12px 12px 14px;pointer-events:auto}
.hint[hidden]{display:none}
.hint header{display:flex;align-items:center;justify-content:space-between;margin-bottom:8px;color:light-dark(#0a0a0a,#fafafa);font-weight:600}
.hint dl{display:grid;grid-template-columns:auto 1fr;gap:6px 12px;margin:0}
.hint dt{white-space:nowrap}.hint dd{margin:0;color:light-dark(#525252,#a3a3a3)}
.quiet{display:grid;flex:none;place-items:center;width:28px;height:28px;border-radius:6px;color:light-dark(#737373,#a3a3a3)}
.quiet:focus-visible,.agent summary:focus-visible,.agent .head:focus-visible{outline:1px solid light-dark(rgb(0 0 0/40%),rgb(255 255 255/45%));outline-offset:-1px}
.agent{position:fixed;top:12px;left:12px;display:flex;flex-direction:column;width:300px;max-height:min(560px,100vh - 88px);overflow:hidden}
.agent .head{display:flex;flex:none;align-items:center;gap:8px;min-height:40px;padding:0 12px;border-radius:12px}
.agent .head b{color:light-dark(#0a0a0a,#fafafa);font-weight:600}
.agent .head span{margin-left:auto;color:light-dark(#737373,#a3a3a3);font-variant-numeric:tabular-nums}
.agent .head svg{color:light-dark(#737373,#a3a3a3);transition:rotate 150ms cubic-bezier(.23,1,.32,1)}
.agent .head[aria-expanded=false] svg{rotate:-90deg}
.body{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;padding:4px 12px 12px;box-shadow:inset 0 1px var(--mv-ring)}
.body[hidden]{display:none}
.body p{margin:8px 0}
.body ol{display:grid;gap:4px;margin:8px 0 12px;padding:0 0 0 20px;color:light-dark(#0a0a0a,#fafafa);font-variant-numeric:tabular-nums}
.body li{padding-left:2px;overflow-wrap:anywhere}.body li small{display:block;color:#b91c1c}
.body h3{margin:12px 0 6px}
pre .guide{color:light-dark(#737373,#a3a3a3)}
pre{margin:0;padding:8px 10px;border-radius:8px;background:light-dark(rgb(0 0 0/4%),rgb(255 255 255/6%));font:400 11px/16px ui-monospace,SFMono-Regular,Menlo,monospace;white-space:pre-wrap;overflow-wrap:anywhere;user-select:text}
details{margin-top:8px}summary{width:fit-content;padding:4px 0;border-radius:4px;color:light-dark(#737373,#a3a3a3);cursor:pointer}details pre{margin-top:4px}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%)}
@media(hover:hover){.pill button:not(:disabled,[aria-pressed=true],[aria-expanded=true],.primary):hover{background:rgb(255 255 255/8%);color:#fafafa}.quiet:hover,.agent .head:hover{background:light-dark(rgb(0 0 0/5%),rgb(255 255 255/8%))}}
@media(max-width:639px){
  .chrome{position:fixed;top:8px;left:8px;right:8px;display:flex;flex-direction:column;gap:8px}
  .dock{position:static;translate:none;order:-1;flex-direction:column-reverse;width:auto;max-width:none}
  .pill{flex-wrap:wrap;justify-content:center;row-gap:4px}
  .agent{position:static;width:auto;max-height:none}.body{max-height:40vh}
}
@media(prefers-reduced-motion:reduce){.pill button,.agent .head svg{transition:none}}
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
const STRESS = 5000

const host = document.createElement("movemode-demo")
const shadow = host.attachShadow({ mode: "open" })
shadow.innerHTML = `<style>${MOVE_CSS}${CSS}</style>
<div class="chrome">
  <aside class="agent mv-float" aria-label="For the agent">
    <button type="button" class="head" aria-expanded="true" aria-controls="agent-body">
      ${CHEVRON}<b>For the agent</b><span class="count">No changes</span>
    </button>
    <div class="body" id="agent-body">
      <p class="empty">Nothing changed yet. Select something on the page and change it: each change is written here the way a coding agent reads it.</p>
      <ol class="summaries"></ol>
      <section class="reads" hidden>
        <h3 class="mv-label">What the agent reads</h3>
        <pre class="text"></pre>
        <details><summary>As data</summary><pre class="json"></pre></details>
      </section>
    </div>
  </aside>
  <div class="dock">
    <section class="hint mv-float" id="hint" aria-label="Shortcuts" hidden>
      <header>Shortcuts<button type="button" class="quiet" data-do="help" aria-label="Close shortcuts">${CLOSE}</button></header>
      <dl>
        <dt>Click</dt><dd>Select an element</dd>
        <dt>Double-click</dt><dd>Select its parent, or edit its text</dd>
        <dt>Path in the bar</dt><dd>Select any ancestor</dd>
        <dt><kbd>${MOD}B</kbd> <kbd>${MOD}I</kbd> <kbd>${MOD}U</kbd></dt><dd>Bold, italic, underline while editing text</dd>
        <dt><kbd>${MOD}D</kbd></dt><dd>Duplicate</dd>
        <dt><kbd>S</kbd></dt><dd>Open or close styles</dd>
        <dt><kbd>←</kbd> <kbd>→</kbd> <kbd>↑</kbd> <kbd>↓</kbd></dt><dd>Reorder</dd>
        <dt><kbd>${MOD}Z</kbd></dt><dd>Undo</dd>
      </dl>
    </section>
    <div class="pill" role="toolbar" aria-label="Demo">
      <button type="button" data-do="move" aria-pressed="true" title="Move (M)">${MOVE}Move</button>
      <i></i>
      <button type="button" data-do="undo" aria-label="Undo" title="Undo (${MOD}Z)" disabled>${UNDO}</button>
      <button type="button" data-do="redo" aria-label="Redo" title="Redo (${MAC ? "⇧⌘Z" : "Ctrl Y"})" disabled>${REDO}</button>
      <button type="button" data-do="reset" aria-label="Reset" title="Put everything back" disabled>${RESET}</button>
      <i></i>
      <div class="seg" role="group" aria-label="Engine">
        <button type="button" data-engine="JS" aria-pressed="true">JS</button>
        <button type="button" data-engine="Rust" aria-pressed="false">Rust</button>
      </div>
      <span class="note" role="status"></span>
      <span class="readout" title="Median time the tool takes per pointer move, over the last drags"><span>–</span>ms / move ·<b>JS</b></span>
      <button type="button" data-do="stress" aria-pressed="false" title="Add ${STRESS.toLocaleString("en")} elements to the page">Stress</button>
      <i></i>
      <button type="button" class="primary" data-do="copy">${COPY}<span class="stack"><span>Copy for agent</span><span hidden>Copied</span></span></button>
      <button type="button" data-do="help" aria-label="Shortcuts" aria-expanded="false" aria-controls="hint">?</button>
    </div>
  </div>
</div>
<div class="sr" role="status"></div>`

const $ = <T extends HTMLElement = HTMLElement>(selector: string) => shadow.querySelector<T>(selector)!
const control = (act: string) => $<HTMLButtonElement>(`[data-do=${act}]:not(.quiet)`)
const status = $(".sr")
const hintOpen = () => !$("#hint").hidden
const fromDemo = (e: Event) => e.composedPath().includes(host)

// Registered before the tool's own listeners, so the demo's keys and Escape on the hint come first, and keys pressed
// on the demo's controls reach only them.
addEventListener(
  "keydown",
  (e) => {
    const from = e.composedPath()[0]
    const typing =
      from instanceof HTMLElement && (from.isContentEditable || /^(input|textarea|select)$/i.test(from.tagName))
    if (e.key === "Escape" && hintOpen()) {
      showHint(false)
      e.preventDefault()
    } else if (!typing && !e.metaKey && !e.ctrlKey && !e.altKey && (e.key === "m" || e.key === "M" || e.key === "?")) {
      if (e.key === "?") showHint(!hintOpen())
      else setMoving(!moving)
      e.preventDefault()
    } else if (!fromDemo(e) || ((e.metaKey || e.ctrlKey) && /^[yz]$/i.test(e.key))) return
    e.stopImmediatePropagation()
  },
  true,
)

// The time the tool's own pointermove handling takes during a drag: window capture runs before its handler on the
// surface, window bubble after.
let pressedAt = 0
type Engine = "JS" | "Rust"
let engineName: Engine = "JS"
const samples: Record<Engine, number[]> = { JS: [], Rust: [] }
const dragging = (e: PointerEvent) => e.buttons === 1 && (e.target as Element).localName === "move-mode"
addEventListener("pointermove", (e) => dragging(e) && (pressedAt = performance.now()), true)

let moving = false
let state: MoveState = { rev: 0, undo: false, redo: false, selected: null }
let entries: MoveEntry[] = []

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
document.documentElement.append(host)

addEventListener("pointermove", (e) => {
  if (!dragging(e) || !pressedAt) return
  const list = samples[engineName]
  list.push(performance.now() - pressedAt)
  if (list.length > 240) list.shift()
  pressedAt = 0
  readout()
})

let reading = 0
function readout() {
  if (reading) return
  reading = requestAnimationFrame(() => {
    reading = 0
    const sorted = samples[engineName].toSorted((a, b) => a - b)
    const mid = sorted.length >> 1
    const median = sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2
    $(".readout b").textContent = engineName
    // Browsers round performance.now() to 0.1 ms or coarser, so a median under that reads as zero.
    $(".readout span").textContent = !sorted.length ? "–" : median < 0.05 ? "<0.1" : median.toFixed(median < 10 ? 2 : 1)
  })
}

function setMoving(on: boolean) {
  moving = on
  if (on) tool.start()
  else tool.stop()
  render(false)
}

function showHint(on: boolean) {
  $("#hint").hidden = !on
  control("help").setAttribute("aria-expanded", String(on))
}

let rust: Promise<MoveEngine> | null = null
async function useEngine(name: Engine) {
  $(".note").textContent = ""
  if (name === "Rust") {
    rust ??= createEngine(ENGINE_WASM)
    const engine = await rust.catch(() => null)
    if (!engine) {
      $(".note").textContent = "Rust could not start in this browser, so moves stay on JS"
      return
    }
    tool.useEngine(engine)
  } else tool.useEngine(null)
  engineName = name
  for (const button of shadow.querySelectorAll<HTMLButtonElement>("[data-engine]"))
    button.setAttribute("aria-pressed", String(button.dataset.engine === name))
  readout()
}

let stress: HTMLElement | null = null
function toggleStress() {
  if (stress) {
    for (const { element } of entries) if (element.closest("[data-stress]")) tool.revert(element)
    tool.select(null)
    stress.remove()
    stress = null
  } else {
    stress = Object.assign(document.createElement("section"), { ariaLabel: "Generated elements" })
    stress.dataset.stress = ""
    stress.style.cssText =
      "display:grid;grid-template-columns:repeat(auto-fill,minmax(200px,1fr));gap:8px;padding:24px 0"
    const group = Array.from(
      { length: 99 },
      (_, i) =>
        `<i data-stress style="height:14px;border-radius:3px;background:oklch(0.9 0.03 ${(i * 37) % 360})"></i>`,
    ).join("")
    stress.innerHTML =
      `<div data-stress style="display:grid;grid-template-columns:repeat(11,1fr);gap:3px;padding:6px;border-radius:8px;background:oklch(0.97 0.004 90)">${group}</div>`.repeat(
        STRESS / 100,
      )
    document.querySelector("main")!.prepend(stress)
    stress.scrollIntoView({
      block: "start",
      behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
    })
  }
  samples.JS.length = samples.Rust.length = 0
  readout()
  control("stress").setAttribute("aria-pressed", String(!!stress))
  status.textContent = stress
    ? `Added ${STRESS.toLocaleString("en")} elements to the page`
    : "Removed the generated elements"
}

const short = (text: string, max = 36) => (text.length > max ? `${text.slice(0, max - 1)}…` : text)
function summary({ target, move, shift, text, format, style, cloned, removed }: MoveChange) {
  const name = short(target.label)
  if (removed) return `Deleted ${name}`
  const parts = [
    move &&
      (move.from.parent.selector === move.to.parent.selector
        ? `moved from ${ordinal(move.from.index)} to ${ordinal(move.to.index)} of ${move.to.of}`
        : `moved into ${short(move.to.parent.label, 28)}`),
    shift &&
      `placed ${[
        shift.dx && `${Math.abs(shift.dx)}px ${shift.dx < 0 ? "left" : "right"}`,
        shift.dy && `${Math.abs(shift.dy)}px ${shift.dy < 0 ? "up" : "down"}`,
        shift.aligned?.length && `aligned ${shift.aligned.map((guide) => guide.edge).join(" and ")}`,
      ]
        .filter(Boolean)
        .join(", ")}`,
    text && `text changed to “${short(text.to, 40)}”`,
    format && `formatted as “${short(format.to, 40)}”`,
    style &&
      `styled ${style
        .slice(0, 2)
        .map(({ prop, to }) => `${prop} ${to}`)
        .join(", ")}${style.length > 2 ? ` and ${style.length - 2} more` : ""}`,
  ].filter(Boolean)
  if (cloned?.to)
    return `Duplicated ${name} as ${ordinal(cloned.to.index)} of ${cloned.to.of}${parts.length ? `, then on the copy: ${parts.join(", ")}` : ""}`
  return `${cloned ? "In a copy, " : ""}${name} ${parts.join(", ")}`
}
function agentText() {
  const blocks = entries.map(({ change }, i) => `${i + 1}. ${formatMoveChange(change).replaceAll("\n", "\n   ")}`)
  const count = `${entries.length} ${entries.length === 1 ? "change" : "changes"}`
  return `${count} made in Move on ${JSON.stringify(document.title)}.\n${MOVE_GUIDE}\n\n${blocks.join("\n\n")}`
}

function render(edited: boolean) {
  control("move").setAttribute("aria-pressed", String(moving))
  control("undo").disabled = !state.undo
  control("redo").disabled = !state.redo
  control("reset").disabled = !entries.length
  if (!edited) return
  const count = entries.length
  $(".count").textContent = count ? `${count} ${count === 1 ? "change" : "changes"}` : "No changes"
  $(".empty").hidden = count > 0
  $(".reads").hidden = count === 0
  $(".summaries").replaceChildren(
    ...entries.map(({ change }) => {
      const item = Object.assign(document.createElement("li"), { textContent: summary(change) })
      if (!v.safeParse(MoveChangeSchema, change).success)
        item.append(
          Object.assign(document.createElement("small"), { textContent: "This change does not fit the schema." }),
        )
      return item
    }),
  )
  const [intro, ...blocks] = agentText().split("\n\n")
  const guide = Object.assign(document.createElement("span"), { className: "guide", textContent: intro })
  $(".text").replaceChildren(guide, `\n\n${blocks.join("\n\n")}`)
  $(".json").textContent = JSON.stringify(
    entries.map(({ change }) => change),
    null,
    1,
  )
}

async function copy() {
  const text = agentText()
  await navigator.clipboard.writeText(text).catch(() => {
    // A sandboxed frame has no clipboard API. The old command still works there, from a selected field.
    const field = document.createElement("textarea")
    field.value = text
    shadow.append(field)
    field.select()
    const copied = document.execCommand("copy")
    field.remove()
    if (!copied) parent.postMessage({ __drop: true, type: "copy", text }, "*")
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
  const button = event.target instanceof Element ? event.target.closest<HTMLElement>("button") : null
  if (!button) return
  if (button.dataset.engine) return void useEngine(button.dataset.engine as Engine)
  if (button.classList.contains("head")) {
    const open = button.getAttribute("aria-expanded") !== "true"
    button.setAttribute("aria-expanded", String(open))
    $(".body").hidden = !open
    return
  }
  const act = button.dataset.do
  if (act === "move") setMoving(!moving)
  else if (act === "undo") tool.undo()
  else if (act === "redo") tool.redo()
  else if (act === "reset") tool.reset()
  else if (act === "stress") toggleStress()
  else if (act === "copy") void copy()
  else if (act === "help") showHint(!hintOpen())
})

// Narrow screens start with the agent panel folded, so the page stays in view.
if (matchMedia("(max-width: 639px)").matches) {
  $(".head").setAttribute("aria-expanded", "false")
  $(".body").hidden = true
}
showHint(true)
setMoving(true)
