import type { MoveChange, MoveEdge, MovePlace, MoveRef } from "./change.ts"
import type { MoveEngine } from "./engine.ts"

export type MoveState = {
  rev: number
  undo: boolean
  redo: boolean
  /** How many elements have edits now. Cheap, unlike `changes()`, so a toolbar can use it to enable Reset. */
  changed: number
  selected: string | null
}
export type MoveEntry = { change: MoveChange; element: Element }
export type MoveEvents = {
  /** Runs after every selection and every edit. `rev` grows only when the page changed. */
  onChange?: (state: MoveState) => void
  /** Escape was pressed with nothing selected. */
  onLeave?: () => void
  /** What just happened, for a live region. */
  say?: (text: string) => void
}
export type MoveEnv = MoveEvents & {
  /** Return true if the host handled this click instead of selecting the element. */
  activate?: (element: Element, event: PointerEvent) => boolean
  /** An element above the page, styled by `MOVE_CSS`, where the tool draws. */
  layer: HTMLElement
  /** A selector that finds the element again in the published page. */
  pathOf: (element: Element) => string
  /** A name a reader recognises, such as `a "Start free"`. */
  labelOf: (element: Element) => string
  /** False for your own interface, so that it can't be selected. */
  isPage: (element: Element) => boolean
  /** The geometry engine, such as the Rust WebAssembly engine from `movemode/engine`. */
  engine?: MoveEngine
  /** False leaves out the style panel and its bar button, for a host that draws its own with `setStyle`. */
  panel?: boolean
  /**
   * How close, in pixels, an edge or center must come to another before the dragged element jumps onto it. 6 by
   * default, 12 from a container's edges and while Shift holds a straight line. A small number is for quick drafts,
   * where a nudge should stay where it was put and only an almost exact match pulls; 0 turns snapping off.
   */
  snap?: number
}
export type MoveTool = {
  start: () => void
  stop: () => void
  undo: () => void
  redo: () => void
  /** Put everything back. */
  reset: () => void
  /** Put one element back and keep the other changes. */
  revert: (element: Element) => void
  select: (element: Element | null) => void
  /** One entry per changed element, each described against the published page. */
  changes: () => MoveEntry[]
  /**
   * Show the page as it was published while `read` runs, for a screenshot. The edits are back when it returns, or when
   * the promise it returns settles.
   */
  published: <T>(read: () => T) => T
  /** Run geometry through this engine from now on, or in plain JavaScript with `null`. */
  useEngine: (engine: MoveEngine | null) => void
  /**
   * Set one CSS property inline on an element as one undo step, as the style panel does. Ignores an invalid value,
   * and a name a change can't carry: only lowercase letters and dashes, up to 40.
   */
  setStyle: (element: Element, prop: string, value: string) => void
  /** The computed values of the properties the style panel edits. */
  styleOf: (element: Element) => Record<string, string>
}

// oxlint-disable unicorn/consistent-function-scoping
/** Names nothing outside its own body, so `createMoveTool.toString()` runs inside a frame you can only send text to. */
export function createMoveTool(env: MoveEnv): MoveTool {
  type Slot = {
    parent: Element
    before: Element | null
    line: { x: number; y: number; w: number; h: number }
    farSq: number
    parentRect?: DOMRect
  }
  type Guide = {
    edge: MoveEdge
    toEdge: MoveEdge
    to: Element
    at: number
    from: number
    till: number
    toRect?: [number, number, number, number]
  }
  type Spot = { dx: number; dy: number; aligned: Guide[]; over: Element | null }
  type Op = {
    batch?: symbol
    el: Element
    kind: "move" | "shift" | "text" | "remove" | "duplicate" | "style"
    ignored?: Set<string>
    ignoredText?: Set<Node>
    rebase?: (restore: () => void) => void
    undo: () => unknown
    redo: () => unknown
  }

  const doc = document
  const REPLACED =
    /^(img|svg|video|canvas|picture|iframe|input|textarea|select|button|object|embed|audio|meter|progress)$/i
  const PHRASING =
    /^(a|abbr|b|bdi|bdo|br|cite|code|data|dfn|em|i|kbd|mark|q|s|samp|small|span|strong|sub|sup|time|u|var|wbr)$/i
  const HINTS = [
    "data-testid",
    "data-component",
    "data-slot",
    "data-comment-id",
    "role",
    "aria-label",
    "href",
    "src",
    "alt",
    "name",
  ]
  const EASE = "cubic-bezier(0.645, 0.045, 0.355, 1)"
  const GLIDE = 220
  const REACH = 24
  const SNAP = Math.max(0, env.snap ?? 6)
  const HOLD = SNAP * 2
  const NEAR = 160
  const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches
  const one = (text: string, max: number) => text.replace(/\s+/g, " ").trim().slice(0, max)
  const textOf = (el: Element, max = 2000) => {
    let out = ""
    const walk = (node: Node) => {
      if (out.length > max) return
      if (node.nodeType === 3) {
        const raw = (node.nodeValue ?? "").replace(/\s+/g, " ")
        out += raw[0] === " " && (!out || out.at(-1) === " ") ? raw.slice(1) : raw
      } else if (node.nodeType === 1 && !/^(script|style|template)$/i.test(node.nodeName)) {
        const block = !PHRASING.test(node.nodeName)
        if (block && out && out.at(-1) !== " ") out += " "
        for (const child of node.childNodes) walk(child)
        if (block && out && out.at(-1) !== " ") out += " "
      }
    }
    walk(el)
    return out.trim().slice(0, max)
  }
  const make = (tag: string, className: string) => Object.assign(doc.createElement(tag), { className })
  const icon = (path: string) => `<svg viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`

  const root = make("div", "mv")
  const surface = make("div", "mv-surface")
  const fx = make("div", "mv-fx")
  // One card for the selection: the bar of actions is its top row, and the style panel opens under it.
  const card = make("div", "mv-card")
  card.setAttribute("role", "group")
  const bar = card.appendChild(make("div", "mv-bar"))
  bar.setAttribute("role", "toolbar")
  bar.setAttribute("aria-label", "Selected element")
  bar.innerHTML =
    `<button type="button" data-do="text" aria-label="Edit text" aria-pressed="false" title="Edit text (double-click or Enter)" aria-keyshortcuts="Enter">${icon('<path d="M4 7V4h16v3"/><path d="M9 20h6"/><path d="M12 4v16"/>')}</button>` +
    `<button type="button" data-do="style" aria-label="Style" aria-expanded="false" title="Style (S)" aria-keyshortcuts="S">${icon('<path d="M21 4h-7M10 4H3M21 12h-9M8 12H3M21 20h-5M12 20H3M14 2v4M8 10v4M16 18v4"/>')}</button>` +
    `<button type="button" data-do="duplicate" aria-label="Duplicate" title="Duplicate (⌘D)" aria-keyshortcuts="Meta+D Control+D">${icon('<rect x="3" y="3" width="18" height="18" rx="3"/><path d="M12 8v8M8 12h8"/>')}</button>` +
    `<button type="button" data-do="remove" aria-label="Delete" title="Delete (Backspace)" aria-keyshortcuts="Backspace Delete">${icon('<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><path d="M10 11v6"/><path d="M14 11v6"/>')}</button>`
  // The three moves sit in a tab tucked under the card's bottom edge, so the open panel never holds them.
  const nav = make("div", "mv-nav")
  nav.setAttribute("role", "toolbar")
  nav.setAttribute("aria-label", "Select parent or child, or move")
  nav.innerHTML =
    `<button type="button" data-do="parent" aria-label="Select the element that holds this one" title="Select parent (Shift Enter or double-click)" aria-keyshortcuts="Shift+Enter">${icon('<path d="M20 20h-7a4 4 0 0 1-4-4V4"/><path d="m14 9-5-5-5 5"/>')}</button>` +
    `<button type="button" data-do="child" aria-label="Select the element inside this one" title="Select child (Enter)" aria-keyshortcuts="Enter">${icon('<path d="M20 4h-7a4 4 0 0 0-4 4v12"/><path d="m14 15-5 5-5-5"/>')}</button>` +
    `<button type="button" data-do="earlier" aria-label="Move earlier" title="Move earlier (arrow keys)" aria-keyshortcuts="ArrowUp ArrowLeft">${icon('<path d="m18 15-6-6-6 6"/>')}</button>` +
    `<button type="button" data-do="later" aria-label="Move later" title="Move later (arrow keys)" aria-keyshortcuts="ArrowDown ArrowRight">${icon('<path d="m6 9 6 6 6-6"/>')}</button>`
  root.append(surface, fx, nav, card)

  let active = false
  let hovered: Element | null = null
  let selected: Element | null = null
  // The elements the parent button climbed from, so the child button goes back down the same way.
  let climbed: Element[] = []
  let peers: Element[] = []
  let marquee: {
    box: DOMRect
    hits: number[]
    candidates: { el: Element; rect: DOMRect }[]
    packed?: { rects: Float64Array; out: Uint32Array }
  } | null = null
  let engine = env.engine ?? null
  // Preallocated scratch buffers shared across pointer moves to avoid per-frame allocations.
  const snapRects = new Float64Array(200 * 5)
  const snapOut = new Float64Array(14)
  const slotOut = new Float64Array(7)
  let chainRects = new Float64Array(64 * 5)
  const resizeOut = new Float64Array(5)
  const placeIn = new Float64Array(20)
  const placeOut = new Float64Array(7)
  let surfaceCursor = ""
  const setCursor = (c: string) => {
    if (surfaceCursor !== c) surface.style.cursor = surfaceCursor = c
  }
  // The selection's rect, read once per frame: a glide, a page transition or a late font can move it between edits.
  let selRect: { el: Element; rev: number; rect: DOMRect } | null = null
  let selFrame = 0
  const selectedRect = (el: Element) => {
    if (selRect?.el === el && selRect.rev === rev) return selRect.rect
    const rect = el.getBoundingClientRect()
    selRect = { el, rev, rect }
    selFrame ||= requestAnimationFrame(() => {
      selFrame = 0
      selRect = null
    })
    return rect
  }
  type DragSlotEntry = {
    els: Element[]
    rects: Float64Array
    count: number
    parentRect: DOMRect
    flexRow: boolean
  }
  let dragCache: {
    slots: Map<Element, DragSlotEntry>
    boxes: Map<Element, DOMRect | null>
    snapBase: { tos: Element[]; set: Set<Element>; count: number } | null
    snapPicked: Element | null | undefined
    snapTos: Element[]
    snapCount: number
  } | null = null
  const resetDragCache = () => {
    dragCache = drag
      ? {
          slots: new Map(),
          boxes: new Map(),
          snapBase: null,
          snapPicked: undefined,
          snapTos: [],
          snapCount: 0,
        }
      : null
  }
  let batch: symbol | undefined
  let press: { x: number; y: number; el: Element | null; under: Element | null; mouse: boolean } | null = null
  let drag: {
    el: Element
    members: ReturnType<typeof dragMember>[]
    free: boolean
    forced: boolean
    copying: boolean
    deep: boolean
    straight: boolean
    line: "x" | "y" | null
    origin: { x: number; y: number; w: number; h: number }
    opacity: string
    guides: Guide[]
    startX: number
    startY: number
    x: number
    y: number
    dx: number
    dy: number
    slot: Slot | null
  } | null = null
  // `place` puts the formatting strip by the words and gives back where it went.
  let editing: { el: Element; finish: (keep: boolean) => void; place: () => DOMRect } | null = null
  // `from` is what was selected before the first click of a double-click, so a second one climbs from there.
  let lastClick: { el: Element | null; at: number; from: Element | null } = { el: null, at: 0, from: null }
  let frame = 0
  let scroller = 0
  let rev = 0
  let busy = 0
  const glides = new Set<Animation>()
  // What moved too far out of view to glide, until `clock`, a glide that started with it, lands.
  const late = new Map<Element, Shift>()
  let clock: Animation | undefined
  const done: Op[] = []
  const undone: Op[] = []
  // While the page shows as published: what puts each edit back, last edit first.
  let lifted: (() => void)[] | null = null
  const shifts = new WeakMap<
    Element,
    Spot & { base: [number, number]; inline: string; expected: string; priority: string; hadStyle: boolean }
  >()
  // Each deleted element, with its style attribute from before, which undo puts back character for character.
  const removed = new WeakMap<Element, string | null>()
  // Each node of a copy, with the published element it copies, the copy that holds it, and the kinds of edit the node
  // it was copied from had then: the copy carries them, and the source has only the published element.
  const twins = new WeakMap<Element, { of: Element; copy: Element; kinds: Set<Op["kind"]> }>()

  // SAFETY: a page's elements are HTML, SVG or MathML elements, and all three carry style.
  const styleOf = (el: Element) => (el as HTMLElement).style
  function setAttr(el: Element, value: string | null) {
    if (value !== null) return el.setAttribute("style", value)
    // Chromium writes a change made through el.style into the attribute only when something next reads it, so
    // removing the attribute first would leave style="" behind. Reading it settles that write.
    el.getAttribute("style")
    el.removeAttribute("style")
  }
  const styleFrom = (text: string | null) => {
    const { style } = doc.createElement("i")
    style.cssText = text ?? ""
    return style
  }
  // If the page replaces a property, even older edits matching its new value no longer own it.
  function supersede(el: Element, prop: string, through?: Set<string>) {
    // During undo the current edit has already been popped. Every redo entry is newer.
    for (const op of through ? done : [...done, ...undone]) {
      if (op.el === el) op.ignored?.add(prop)
      if (through && op.ignored === through) break
    }
    if (prop === "translate") shifts.delete(el)
    if (prop === "display") removed.delete(el)
  }
  function reconcile(el: Element) {
    const live = styleOf(el)
    const shift = shifts.get(el)
    if (shift && (live.translate !== shift.expected || live.getPropertyPriority("translate") !== shift.priority))
      supersede(el, "translate")
    if (removed.has(el) && (live.display !== "none" || live.getPropertyPriority("display") !== "important"))
      supersede(el, "display")
  }
  function restyle(el: Element, from: string | null, to: string | null, ignored?: Set<string>, unwinding = false) {
    if (from === to) return
    if (!ignored?.size && el.getAttribute("style") === from) return setAttr(el, to)
    const was = styleFrom(from)
    const is = styleFrom(to)
    const live = styleOf(el)
    for (const prop of new Set([...was, ...is])) {
      if (ignored?.has(prop)) continue
      const value = was.getPropertyValue(prop)
      const priority = was.getPropertyPriority(prop)
      if (value === is.getPropertyValue(prop) && priority === is.getPropertyPriority(prop)) continue
      if (live.getPropertyValue(prop) !== value || live.getPropertyPriority(prop) !== priority) {
        ignored?.add(prop)
        supersede(el, prop, unwinding ? ignored : undefined)
      } else live.setProperty(prop, is.getPropertyValue(prop), is.getPropertyPriority(prop))
    }
    if (to === null && !el.getAttribute("style")) setAttr(el, null)
  }
  function recordStyle(
    el: Element,
    before: string | null,
    after: string | null,
    shift?: { from: Spot; to: Spot },
    deletion = false,
  ) {
    const ignored = new Set<string>()
    // A reviewer can replace a nudge or a deletion with an explicit inline style.
    const shifted = shift && shifts.get(el)
    const priorShift = !shift && shifts.get(el)
    const priorRemoval = !deletion && removed.has(el)
    const prior = priorShift || priorRemoval ? styleFrom(before) : null
    const replaces = (prop: string) =>
      prior &&
      (prior.getPropertyValue(prop) !== styleOf(el).getPropertyValue(prop) ||
        prior.getPropertyPriority(prop) !== styleOf(el).getPropertyPriority(prop))
    const displaced = priorShift && replaces("translate") ? priorShift : null
    const revealed = priorRemoval && replaces("display") ? removed.get(el) : undefined
    const update = (forward: boolean) => {
      if (displaced && !ignored.has("translate")) {
        if (forward) shifts.delete(el)
        else shifts.set(el, displaced)
      }
      if (revealed !== undefined && !ignored.has("display")) {
        if (forward) removed.delete(el)
        else removed.set(el, revealed)
      }
    }
    update(true)
    const apply = (forward: boolean) => {
      restyle(el, forward ? before : after, forward ? after : before, ignored, !forward)
      update(forward)
      if (shift && shifted && !ignored.has("translate")) {
        const live = styleOf(el)
        shifts.set(el, shifted)
        Object.assign(shifted, forward ? shift.to : shift.from, {
          expected: live.translate,
          priority: live.getPropertyPriority("translate"),
        })
      }
      if (deletion && !ignored.has("display")) {
        if (forward) removed.set(el, before)
        else removed.delete(el)
      }
    }
    commit({
      el,
      ignored,
      kind: shift ? "shift" : deletion ? "remove" : "style",
      undo: () => apply(false),
      redo: () => apply(true),
    })
  }
  const ownsText = (el: Element) => {
    for (let node = el.firstChild; node; node = node.nextSibling)
      if (node.nodeType === 3 && node.nodeValue?.trim()) return true
    return false
  }
  const nameOf = (el: Element) => {
    const classes = typeof el.className === "string" ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 2) : []
    return el.tagName.toLowerCase() + (el.id ? `#${el.id}` : "") + classes.map((name) => `.${name}`).join("")
  }
  const movable = (el: Element | null): el is Element =>
    !!el && el !== doc.body && el !== doc.documentElement && env.isPage(el)
  const editable = (el: Element) =>
    !/^(img|svg|video|canvas|picture|iframe|input|textarea|select)$/i.test(el.tagName) &&
    ownsText(el) &&
    Array.from(el.querySelectorAll("*")).every((child) => PHRASING.test(child.tagName))
  const outOfFlow = (el: Element) => /^(absolute|fixed)$/.test(getComputedStyle(el).position)
  const visibleBox = (el: Element) => {
    if (removed.has(el)) return null
    const box = el.getBoundingClientRect()
    return box.width > 0 || box.height > 0 ? box : null
  }
  const shown = (el: Element) => !!visibleBox(el)
  const flowChildren = (parent: Element, skip?: Element) =>
    Array.from(parent.children).filter(
      (child) => child !== skip && env.isPage(child) && shown(child) && !outOfFlow(child),
    )
  const translateOf = (el: Element): [number, number] => {
    const [x = 0, y = 0] = getComputedStyle(el)
      .translate.split(" ")
      .map((part) => parseFloat(part) || 0)
    return [x, y]
  }

  const inlineText = (el: Element) => !REPLACED.test(el.tagName) && getComputedStyle(el).display === "inline"
  function pick(x: number, y: number, skip?: Element) {
    const hits = doc.elementsFromPoint(x, y)
    let el: Element | null = null
    for (let i = 0, len = hits.length; i < len; i++) {
      const hit = hits[i]!
      if (env.isPage(hit) && !skip?.contains(hit)) {
        el = hit
        break
      }
    }
    if (!movable(el)) return null
    if (el.namespaceURI === "http://www.w3.org/2000/svg") el = el.closest("svg") ?? el
    while (el.parentElement && el.parentElement !== doc.body && inlineText(el) && ownsText(el.parentElement))
      el = el.parentElement
    return el
  }

  function accepts(parent: Element, el: Element) {
    if (!env.isPage(parent) || parent === doc.documentElement || parent === el || el.contains(parent)) return false
    const tag = el.tagName,
      into = parent.tagName
    if (tag === "LI") return /^(UL|OL|MENU)$/.test(into)
    if (tag === "TR") return /^(TBODY|THEAD|TFOOT|TABLE)$/.test(into)
    if (/^(TD|TH)$/.test(tag)) return into === "TR"
    if (/^(TBODY|THEAD|TFOOT)$/.test(tag)) return into === "TABLE"
    if (/^(UL|OL|MENU|TABLE|TBODY|THEAD|TFOOT|TR|SELECT)$/.test(into)) return false
    if (parent === el.parentElement) return true
    return !REPLACED.test(into) && parent.children.length > 0 && !ownsText(parent)
  }

  function slotJs(
    rects: Float64Array,
    count: number,
    pLeft: number,
    pTop: number,
    pRight: number,
    pBottom: number,
    x: number,
    y: number,
    leadX: number,
    leadY: number,
    flexRow: boolean,
    out: Float64Array,
  ) {
    if (count === 0) {
      out[0] = -1
      out[1] = 0
      out[2] = pLeft + 4
      out[3] = pTop + 4
      out[4] = Math.max(8, pRight - pLeft - 8)
      out[5] = 2
      out[6] = 0
      return
    }
    let bestIdx = 0,
      bestSq = Infinity
    for (let n = 0; n < count; n++) {
      const k = n * 5
      const dx = Math.max(rects[k]! - x, 0, x - rects[k + 2]!)
      const dy = Math.max(rects[k + 1]! - y, 0, y - rects[k + 3]!)
      const d = dx * dx + dy * dy
      if (d < bestSq) {
        bestSq = d
        bestIdx = n
        if (d === 0) break
      }
    }
    const bk = bestIdx * 5
    const bl = rects[bk]!,
      bt = rects[bk + 1]!,
      br = rects[bk + 2]!,
      bb = rects[bk + 3]!
    const bh = bb - bt
    const beside = (idx: number) => {
      if (idx < 0 || idx >= count) return false
      const k = idx * 5
      const ot = rects[k + 1]!,
        ob = rects[k + 3]!
      return Math.min(ob, bb) - Math.max(ot, bt) > Math.min(ob - ot, bh) / 2
    }
    const prevIdx = bestIdx - 1
    const nextIdx = bestIdx + 1 < count ? bestIdx + 1 : -1
    const across = beside(prevIdx) || beside(nextIdx) || (prevIdx < 0 && nextIdx < 0 && flexRow)
    const mid = (idx: number) => {
      const k = idx * 5
      return across ? rects[k]! + (rects[k + 2]! - rects[k]!) / 2 : rects[k + 1]! + (rects[k + 3]! - rects[k + 1]!) / 2
    }
    const midBox = mid(bestIdx)
    const first = (across ? x : y) < midBox
    const aligned = (idx: number) => idx >= 0 && (!across || beside(idx))
    const reversed = aligned(nextIdx) ? mid(nextIdx) < midBox : aligned(prevIdx) ? mid(prevIdx) > midBox : false
    const domBefore = first !== reversed
    const sideIdx = domBefore ? prevIdx : nextIdx
    const edge = across ? (first ? bl : br) : first ? bt : bb
    let gap: number | null = null
    if (aligned(sideIdx)) {
      const sk = sideIdx * 5
      gap = first ? (across ? rects[sk + 2]! : rects[sk + 3]!) : across ? rects[sk]! : rects[sk + 1]!
    }
    const at = gap !== null && (first ? gap <= edge : gap >= edge) ? (gap + edge) / 2 : edge + (first ? -4 : 4)
    const later = (idx: number) => {
      if (idx < 0 || idx >= count) return false
      const k = idx * 5
      return rects[k + 1]! >= bb - 1 || (across && beside(idx) && rects[k]! >= br - 1)
    }
    let hasLater = first || later(nextIdx) || later(prevIdx)
    if (!hasLater) {
      const skipStart = Math.max(0, bestIdx - 1)
      const skipEnd = Math.min(count - 1, bestIdx + 1)
      for (let n = 0; n < count; n++) {
        if (n >= skipStart && n <= skipEnd) {
          n = skipEnd
          continue
        }
        if (later(n)) {
          hasLater = true
          break
        }
      }
    }
    const ldx = across ? Math.max(0, leadX - br) : Math.max(bl - x, 0, x - br)
    const ldy = across ? Math.max(bt - y, 0, y - bb) : Math.max(0, leadY - bb)
    const landingSq = ldx * ldx + ldy * ldy
    out[0] = bestIdx
    out[1] = domBefore ? 1 : 0
    out[2] = across ? at - 1 : bl
    out[3] = across ? bt : at - 1
    out[4] = across ? 2 : br - bl
    out[5] = across ? bb - bt : 2
    out[6] = !hasLater ? Math.min(bestSq, landingSq) : bestSq
  }

  function containerJs(rects: Float64Array, count: number, x: number, y: number) {
    for (let i = 0; i < count; i++) {
      const k = i * 5
      const l = rects[k]!,
        t = rects[k + 1]!,
        r = rects[k + 2]!,
        b = rects[k + 3]!,
        flags = rects[k + 4]!
      const edge = Math.min(12, (r - l) / 4, (b - t) / 4)
      const inner = x > l + edge && x < r - edge && y > t + edge && y < b - edge
      const acceptsSelf = (flags & 1) !== 0
      const outside = (flags & 2) !== 0
      if (acceptsSelf && (inner || !outside)) return i * 2
      if (outside) return i * 2 + 1
    }
    return -1
  }

  function dragBoxOf(node: Element): DOMRect | null {
    if (dragCache) {
      const hit = dragCache.boxes.get(node)
      if (hit !== undefined) return hit
      const box = visibleBox(node)
      dragCache.boxes.set(node, box)
      return box
    }
    return visibleBox(node)
  }

  function slotEntry(parent: Element, el: Element): DragSlotEntry {
    const cached = dragCache?.slots.get(parent)
    if (cached) return cached
    const children = parent.children,
      len = children.length
    const els: Element[] = []
    const boxes: DOMRect[] = []
    for (let n = 0; n < len; n++) {
      const child = children[n]!
      if (child === el || !env.isPage(child)) continue
      const b = dragBoxOf(child)
      if (!b || outOfFlow(child)) continue
      els.push(child)
      boxes.push(b)
    }
    const count = els.length
    const rects = new Float64Array(count * 5)
    for (let i = 0; i < count; i++) {
      const b = boxes[i]!,
        k = i * 5
      rects[k] = b.left
      rects[k + 1] = b.top
      rects[k + 2] = b.right
      rects[k + 3] = b.bottom
    }
    const parentRect = dragBoxOf(parent) ?? parent.getBoundingClientRect()
    const flexRow = count === 1 && layoutOf(parent).startsWith("flex row")
    const entry: DragSlotEntry = { els, rects, count, parentRect, flexRow }
    dragCache?.slots.set(parent, entry)
    return entry
  }

  function among(parent: Element, el: Element, x: number, y: number): Slot {
    const { els, rects, count, parentRect, flexRow } = slotEntry(parent, el)
    const leadX = drag ? drag.origin.x + x - drag.startX : parentRect.right
    const leadY = drag ? drag.origin.y + y - drag.startY : parentRect.bottom
    if (engine && count <= engine.capacity)
      engine.slot(
        rects,
        count,
        parentRect.left,
        parentRect.top,
        parentRect.right,
        parentRect.bottom,
        x,
        y,
        leadX,
        leadY,
        flexRow,
        slotOut,
      )
    else
      slotJs(
        rects,
        count,
        parentRect.left,
        parentRect.top,
        parentRect.right,
        parentRect.bottom,
        x,
        y,
        leadX,
        leadY,
        flexRow,
        slotOut,
      )
    const bestIdx = slotOut[0]!
    let before: Element | null = null
    if (bestIdx >= 0) {
      const kid = els[bestIdx]!
      before = slotOut[1]! ? kid : kid.nextElementSibling
      if (before === el) before = el.nextElementSibling
    }
    return {
      parent,
      before,
      line: { x: slotOut[2]!, y: slotOut[3]!, w: slotOut[4]!, h: slotOut[5]! },
      farSq: slotOut[6]!,
      parentRect,
    }
  }

  const alike = (parent: Element, el: Element) => {
    const tag = el.tagName
    const needClass = tag === "DIV" || tag === "SPAN"
    const cls = needClass ? el.classList[0] : undefined
    if (needClass && !cls) return false
    for (let kid = parent.firstElementChild; kid; kid = kid.nextElementSibling)
      if (kid !== el && kid.tagName === tag && (!needClass || kid.classList[0] === cls)) return true
    return false
  }
  function slotAt(x: number, y: number, el: Element, deep: boolean, picked: Element | null): Slot | null {
    const chain: Element[] = []
    for (let node: Element | null = picked ?? doc.body; node && node !== doc.documentElement; node = node.parentElement)
      chain.push(node)
    if (!deep) {
      for (const node of chain) {
        if (env.isPage(node) && (node === el.parentElement || (accepts(node, el) && alike(node, el))))
          return among(node, el, x, y)
      }
    }
    const len = chain.length
    if (len * 5 > chainRects.length) chainRects = new Float64Array(len * 5)
    for (let i = 0; i < len; i++) {
      const node = chain[i]!
      const box = dragBoxOf(node) ?? node.getBoundingClientRect()
      const acceptsSelf = accepts(node, el)
      const outside = node !== doc.body && !!node.parentElement && accepts(node.parentElement, el)
      const k = i * 5
      chainRects[k] = box.left
      chainRects[k + 1] = box.top
      chainRects[k + 2] = box.right
      chainRects[k + 3] = box.bottom
      chainRects[k + 4] = (acceptsSelf ? 1 : 0) | (outside ? 2 : 0)
    }
    const hit =
      engine && len <= engine.capacity ? engine.container(chainRects, len, x, y) : containerJs(chainRects, len, x, y)
    if (hit < 0) return null
    const node = chain[hit >> 1]!
    return among(hit & 1 ? node.parentElement! : node, el, x, y)
  }
  const stays = (slot: Slot | null, el: Element) =>
    !slot || (slot.parent === el.parentElement && (slot.before === el || slot.before === el.nextElementSibling))
  const reorders = (slot: Slot | null, el: Element) =>
    !!slot && !stays(slot, el) && slot.farSq <= REACH * REACH ? slot : null

  function snapTo(
    el: Element,
    box: { x: number; y: number; w: number; h: number },
    x: number,
    y: number,
    reach: number,
    picked?: Element | null,
  ) {
    const sx = scrollX,
      sy = scrollY
    const holder = el.parentElement === doc.body ? null : el.parentElement
    const resolvedPicked = picked === undefined ? pick(x, y, el) : picked
    let tos: Element[]
    let count: number

    if (dragCache) {
      let base = dragCache.snapBase
      if (!base) {
        const baseTos: Element[] = []
        const baseSet = new Set<Element>()
        const addBase = (node: Element, deep: number, home: boolean) => {
          if (baseTos.length >= 200 || dragPeers.has(node) || node === el || baseSet.has(node) || !env.isPage(node))
            return
          const r = dragBoxOf(node)
          if (!r) return
          const k = baseTos.length * 5
          snapRects[k] = r.left
          snapRects[k + 1] = r.top
          snapRects[k + 2] = r.right
          snapRects[k + 3] = r.bottom
          snapRects[k + 4] = (home ? 1 : 0) | (node === holder ? 2 : 0)
          baseSet.add(node)
          baseTos.push(node)
          if (deep)
            for (let kid = node.firstElementChild; kid; kid = kid.nextElementSibling) addBase(kid, deep - 1, home)
        }
        for (
          let node = el.parentElement, up = 0;
          node && node !== doc.documentElement && up < 3;
          node = node.parentElement, up++
        )
          addBase(node, 2, !up)
        base = dragCache.snapBase = { tos: baseTos, set: baseSet, count: baseTos.length }
        dragCache.snapPicked = undefined
      }
      if (base.count >= 200) {
        tos = base.tos
        count = base.count
      } else if (dragCache.snapPicked === resolvedPicked && dragCache.snapCount >= base.count) {
        tos = dragCache.snapTos
        count = dragCache.snapCount
      } else {
        tos = base.tos.slice()
        const seen = new Set(base.set)
        count = base.count
        const addExtra = (node: Element, deep: number) => {
          if (count >= 200 || dragPeers.has(node) || node === el || seen.has(node) || !env.isPage(node)) return
          const r = dragBoxOf(node)
          if (!r) return
          const k = count * 5
          snapRects[k] = r.left
          snapRects[k + 1] = r.top
          snapRects[k + 2] = r.right
          snapRects[k + 3] = r.bottom
          snapRects[k + 4] = node === holder ? 2 : 0
          seen.add(node)
          tos.push(node)
          count++
          if (deep) for (let kid = node.firstElementChild; kid; kid = kid.nextElementSibling) addExtra(kid, deep - 1)
        }
        for (let node = resolvedPicked, up = 0; node && up < 3; node = node.parentElement, up++) addExtra(node, 1)
        dragCache.snapPicked = resolvedPicked
        dragCache.snapTos = tos
        dragCache.snapCount = count
      }
    } else {
      tos = []
      const seen = new Set<Element>()
      count = 0
      const add = (node: Element, deep: number, home: boolean) => {
        if (count >= 200 || dragPeers.has(node) || node === el || seen.has(node) || !env.isPage(node)) return
        const r = visibleBox(node)
        if (!r) return
        const k = count * 5
        snapRects[k] = r.left
        snapRects[k + 1] = r.top
        snapRects[k + 2] = r.right
        snapRects[k + 3] = r.bottom
        snapRects[k + 4] = (home ? 1 : 0) | (node === holder ? 2 : 0)
        seen.add(node)
        tos.push(node)
        count++
        if (deep) for (let kid = node.firstElementChild; kid; kid = kid.nextElementSibling) add(kid, deep - 1, home)
      }
      for (
        let node = el.parentElement, up = 0;
        node && node !== doc.documentElement && up < 3;
        node = node.parentElement, up++
      )
        add(node, 2, !up)
      if (count < 200)
        for (let node = resolvedPicked, up = 0; node && up < 3; node = node.parentElement, up++) add(node, 1, false)
    }

    // In viewport pixels, with the edges as 0, 1, 2 for start, center, end: what the engine reports too.
    type Lead = { to: number; i: number; j: number; at: number; from: number; till: number; by: number }
    const guide = (axis: "x" | "y", lead: Lead | null): (Guide & { by: number }) | null => {
      if (!lead) return null
      const across = axis === "x"
      const names: readonly MoveEdge[] = across ? ["left", "center", "right"] : ["top", "middle", "bottom"]
      const s1 = across ? sy : sx
      const { to, i, j, at, from, till, by } = lead
      const k = to * 5
      return {
        edge: names[i]!,
        toEdge: names[j]!,
        to: tos[to]!,
        at: at + (across ? sx : sy),
        from: from + s1,
        till: till + s1,
        by,
        toRect: [snapRects[k]!, snapRects[k + 1]!, snapRects[k + 2]!, snapRects[k + 3]!],
      }
    }
    const bx = box.x - sx,
      by0 = box.y - sy,
      bx2 = bx + box.w,
      by2 = by0 + box.h
    if (engine) {
      const found = engine.snap(snapRects, count, bx, by0, bx2, by2, reach, HOLD, NEAR, snapOut)
      const read = (n: number) => {
        const o = n * 7
        return found & (1 << n)
          ? {
              to: snapOut[o]!,
              i: snapOut[o + 1]!,
              j: snapOut[o + 2]!,
              at: snapOut[o + 3]!,
              from: snapOut[o + 4]!,
              till: snapOut[o + 5]!,
              by: snapOut[o + 6]!,
            }
          : null
      }
      return { x: guide("x", read(0)), y: guide("y", read(1)) }
    }
    const nearSq = NEAR * NEAR
    const best: { x: (Lead & { apart: number }) | null; y: (Lead & { apart: number }) | null } = { x: null, y: null }
    for (let to = 0; to < count; to++) {
      const k = to * 5
      const l = snapRects[k]!,
        t = snapRects[k + 1]!,
        r = snapRects[k + 2]!,
        b = snapRects[k + 3]!,
        flags = snapRects[k + 4]!
      const gx = Math.max(l - bx2, 0, bx - r),
        gy = Math.max(t - by2, 0, by0 - b),
        apart = gx * gx + gy * gy,
        limit = flags & 2 ? HOLD : reach
      if ((!(flags & 1) && apart > nearSq) || (gx > limit && gy > limit)) continue
      for (let axis = 0; axis < 2; axis++) {
        if ((axis ? gy : gx) > limit) continue
        const key = axis ? "y" : "x"
        const myStart = axis ? by0 : bx,
          myEnd = axis ? by2 : bx2,
          theirStart = axis ? t : l,
          theirEnd = axis ? b : r
        for (let i = 0; i < 3; i++) {
          for (let j = 0; j < 3; j++) {
            if ((i === 1) !== (j === 1)) continue
            const at = j === 0 ? theirStart : j === 1 ? (theirStart + theirEnd) / 2 : theirEnd,
              by = at - (i === 0 ? myStart : i === 1 ? (myStart + myEnd) / 2 : myEnd),
              lead = best[key]
            const closer = !lead || Math.abs(by) < Math.abs(lead.by) - 0.5
            const nearer = !!lead && Math.abs(Math.abs(by) - Math.abs(lead.by)) <= 0.5 && apart < lead.apart
            if (Math.abs(by) > limit || !(closer || nearer)) continue
            best[key] = {
              to,
              i,
              j,
              at,
              from: axis ? Math.min(bx, l) : Math.min(by0, t),
              till: axis ? Math.max(bx2, r) : Math.max(by2, b),
              by,
              apart,
            }
          }
        }
      }
    }
    return { x: guide("x", best.x), y: guide("y", best.y) }
  }

  function put(el: Element, parent: Node, next: Node | null) {
    const before = next && next.parentNode === parent ? next : null
    // SAFETY: only an element, a document or a fragment has moveBefore, and each is a ParentNode.
    if ("moveBefore" in parent && el.isConnected && parent.isConnected) (parent as ParentNode).moveBefore(el, before)
    else parent.insertBefore(el, before)
  }
  function commit(op: Op) {
    op.batch = batch
    done.push(op)
    undone.length = 0
    if (batch) return
    rev++
    changed()
  }
  function together<T>(elements: T[], action: (el: T) => void) {
    batch = Symbol()
    for (const member of elements) action(member)
    batch = undefined
    rev++
    changed()
  }
  type Shift = { dx: number; dy: number; x: number; y: number }
  function play(el: Element, { dx, dy, x, y }: Shift) {
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return
    const glide = el.animate([{ translate: `${x + dx}px ${y + dy}px` }, { translate: `${x}px ${y}px` }], {
      duration: GLIDE,
      easing: EASE,
    })
    glides.add(glide)
    const landed = () => {
      glides.delete(glide)
      if (glide === clock) {
        clock = undefined
        late.clear()
      }
      selRect = null
      redraw()
    }
    glide.addEventListener("finish", landed)
    glide.addEventListener("cancel", landed)
    return glide
  }
  // Called before anything can bring them into view or read their boxes, so they are where they would be by now.
  function glideLate() {
    for (const [el, shift] of late) {
      const glide = play(el, shift)
      if (glide && clock && clock.startTime !== null) glide.startTime = clock.startTime
    }
    late.clear()
  }
  // A glide also turns its element into the box that fixed and absolute boxes inside it are placed against, and a
  // custom element can hide boxes and scrolling from us. Those always glide.
  function outOfView(moves: Map<Element, Shift>) {
    const far = new Set<Element>()
    const plain = new Map<Element, boolean>()
    const isPlain = (parent: Element) => {
      for (let up: Element | null = parent; up; up = up.parentElement) {
        const { transform, rotate, scale, zoom, perspective } = getComputedStyle(up)
        if (up.shadowRoot || up.localName.includes("-") || up.assignedSlot) return false
        if (transform !== "none" || rotate !== "none" || scale !== "none" || zoom !== "1" || perspective !== "none")
          return false
      }
      return true
    }
    const screen = Math.max(innerWidth, innerHeight)
    for (const [el, { dx, dy }] of moves) {
      const parent = el.parentElement!
      if (!plain.has(parent)) plain.set(parent, isPlain(parent))
      if (!plain.get(parent)) continue
      const margin = screen + 2 * Math.hypot(dx, dy)
      const away = (node: Element) => {
        const r = node.getBoundingClientRect()
        if (r.bottom < -margin || r.top > innerHeight + margin) return true
        return r.right < -margin || r.left > innerWidth + margin || !node.getClientRects().length
      }
      if (!away(el)) continue
      const inside = el.getElementsByTagName("*")
      if (inside.length > 50 || el.shadowRoot || el.localName.includes("-")) continue
      const { position, translate } = getComputedStyle(el)
      if (translate.includes("%")) continue
      const unseen = (node: Element) => {
        if (node.shadowRoot || node.localName.includes("-")) return false
        const at = getComputedStyle(node).position
        return at !== "fixed" && (at !== "absolute" || position !== "static") && away(node)
      }
      if (Array.prototype.every.call(inside, unseen)) far.add(el)
    }
    return far
  }
  // A glide that starts nearer the top left can shorten what its container scrolls over, and a container scrolled that
  // far then scrolls back, which moves every box in it.
  function scrollsBack(moves: Map<Element, Shift>) {
    let dx = 0,
      dy = 0
    const parents = new Set<Element>()
    for (const [el, shift] of moves) {
      // A percentage is read as pixels, so that glide starts anywhere.
      const anywhere = getComputedStyle(el).translate.includes("%")
      dx = Math.max(dx, anywhere ? Infinity : Math.abs(shift.dx))
      dy = Math.max(dy, anywhere ? Infinity : Math.abs(shift.dy))
      parents.add(el.parentElement!)
    }
    for (const parent of parents) {
      let turned = false
      for (let up: Element | null = parent; up; up = up.parentElement) {
        const { overflow, transform, rotate, scale } = getComputedStyle(up)
        const page = up === doc.body || up === doc.documentElement
        if (page || overflow !== "visible") {
          const over = (by: number, at: number, range: number) =>
            range > 0 && (turned || (by > 0 && Math.abs(at) + by + 1 > range))
          if (over(dx, up.scrollLeft, up.scrollWidth - up.clientWidth)) return true
          if (over(dy, up.scrollTop, up.scrollHeight - up.clientHeight)) return true
          if (!page) break
        }
        turned ||= transform !== "none" || rotate !== "none" || scale !== "none"
      }
    }
    return false
  }
  function settle(before: Map<Element, DOMRect>) {
    if (still()) return
    const measure = (el: Element): Shift => {
      const was = before.get(el)!
      const now = el.getBoundingClientRect()
      const [x, y] = translateOf(el)
      return { dx: was.left - now.left, dy: was.top - now.top, x, y }
    }
    // Every box is read before the first glide starts, since a read after a start lays the page out again. Two things
    // need a box read after the glides before it: an element inside one that glides, and a container that scrolls back.
    const waiting = new Map<Element, Shift>()
    const startAll = (last = false) => {
      const inTurn = scrollsBack(waiting)
      const far = last && !inTurn && !glides.size ? outOfView(waiting) : null
      for (const [el, shift] of waiting) {
        if (clock && far?.has(el)) late.set(el, shift)
        else {
          const glide = play(el, inTurn ? measure(el) : shift)
          if (far) clock ??= glide
        }
      }
      waiting.clear()
    }
    for (const el of before.keys()) {
      for (let up = el.parentElement; up; up = up.parentElement) if (waiting.has(up)) startAll()
      waiting.set(el, measure(el))
    }
    startAll(true)
  }
  // Keep fallback anchors in case the page removes the immediate sibling.
  function rememberPosition(el: Element, copy = false) {
    const parent = el.parentNode
    const following: Node[] = []
    for (let node = el.nextSibling; node; node = node.nextSibling) following.push(node)
    return () => {
      if ((copy || el.isConnected) && parent?.isConnected)
        put(el, parent, following.find((node) => node.parentNode === parent) ?? null)
    }
  }
  // New siblings and removed anchors do not change which side of each surviving sibling the element is on.
  function matchesPosition(el: Element) {
    const parent = el.parentNode
    const siblings = new Map<Node, boolean>()
    for (let node = el.previousSibling; node; node = node.previousSibling) siblings.set(node, false)
    for (let node = el.nextSibling; node; node = node.nextSibling) siblings.set(node, true)
    return () => {
      if (el.parentNode !== parent) return false
      let following = false
      for (const node of parent?.childNodes ?? []) {
        if (node === el) following = true
        else if (siblings.has(node) && siblings.get(node) !== following) return false
      }
      return true
    }
  }
  function moveTo(el: Element, slot: { parent: Element; before: Element | null }, animate: boolean, from?: DOMRect) {
    glideLate()
    let origin = rememberPosition(el)
    let atSource = matchesPosition(el)
    const ignored = new Set<string>()
    const rects = new Map<Element, DOMRect>()
    if (animate && !still()) {
      for (const parent of el.parentElement === slot.parent ? [slot.parent] : [el.parentElement!, slot.parent])
        for (const mover of flowChildren(parent)) rects.set(mover, mover.getBoundingClientRect())
      rects.set(el, from ?? el.getBoundingClientRect())
    }
    put(el, slot.parent, slot.before)
    let destination = rememberPosition(el)
    let atDestination = matchesPosition(el)
    settle(rects)
    // An element the page took away since stays away.
    commit({
      el,
      kind: "move",
      ignored,
      rebase: (restore) => {
        if (el.isConnected) {
          origin = rememberPosition(el)
          atSource = matchesPosition(el)
          restore()
          destination = rememberPosition(el)
          atDestination = matchesPosition(el)
        }
      },
      undo: () => {
        if (ignored.has("parent")) return
        if (atDestination()) {
          destination = rememberPosition(el)
          origin()
        } else {
          ignored.add("parent")
          supersede(el, "parent", ignored)
        }
      },
      redo: () => {
        if (ignored.has("parent")) return
        if (atSource()) {
          origin = rememberPosition(el)
          destination()
        } else {
          ignored.add("parent")
          supersede(el, "parent")
        }
      },
    })
    if (env.say) {
      const place = placeOf(el)
      env.say(`Moved to ${place.index} of ${place.of} in ${nameOf(slot.parent)}`)
    }
  }
  function step(el: Element, by: -1 | 1) {
    const parent = el.parentElement
    if (!parent || outOfFlow(el)) return
    const kids = flowChildren(parent),
      to = kids[kids.indexOf(el) + by]
    if (to) moveTo(el, { parent, before: by < 0 ? to : to.nextElementSibling }, false)
  }
  function applyShift(el: Element, spot: Spot, base?: [number, number]) {
    let shift = shifts.get(el)
    if (!shift) {
      shift = {
        ...spot,
        base: base ?? translateOf(el),
        inline: styleOf(el).translate,
        expected: "",
        priority: "",
        hadStyle: el.hasAttribute("style"),
      }
      shifts.set(el, shift)
    }
    Object.assign(shift, spot)
    const { dx, dy } = spot
    styleOf(el).translate = dx || dy ? `${shift.base[0] + dx}px ${shift.base[1] + dy}px` : shift.inline
    shift.expected = styleOf(el).translate
    shift.priority = styleOf(el).getPropertyPriority("translate")
    if (!dx && !dy && !shift.hadStyle && el.getAttribute("style") === "") el.removeAttribute("style")
  }
  function shiftBy(
    el: Element,
    dx: number,
    dy: number,
    base?: [number, number],
    landed?: { aligned: Guide[]; over: Element | null },
  ) {
    if (!dx && !dy) return
    reconcile(el)
    const was = shifts.get(el)
    const from: Spot = { dx: was?.dx ?? 0, dy: was?.dy ?? 0, aligned: was?.aligned ?? [], over: was?.over ?? null }
    const to: Spot = {
      dx: from.dx + dx,
      dy: from.dy + dy,
      aligned: landed?.aligned ?? [],
      over: landed ? landed.over : from.over,
    }
    const before = el.getAttribute("style")
    applyShift(el, to, base)
    const after = el.getAttribute("style")
    recordStyle(el, before, after, { from, to })
    if (landed) env.say?.(`Placed ${to.dx}, ${to.dy} from where it was${to.aligned.length ? ", aligned" : ""}`)
  }
  function remove(el: Element) {
    const before = el.getAttribute("style")
    removed.set(el, before)
    styleOf(el).setProperty("display", "none", "important")
    if (selected === el) selected = null
    recordStyle(el, before, el.getAttribute("style"), undefined, true)
    env.say?.(`Deleted ${nameOf(el)}`)
  }
  function editKinds() {
    const edits = new Map<Element, Set<Op["kind"]>>()
    for (const { el, kind, ignored } of done) {
      if (kind === "move" && ignored?.has("parent")) continue
      let kinds = edits.get(el)
      if (!kinds) {
        kinds = new Set()
        edits.set(el, kinds)
      }
      kinds.add(kind)
    }
    return edits
  }
  function copyOf(el: Element, edits: ReturnType<typeof editKinds>, floating = false) {
    // SAFETY: a deep clone of an element is an element.
    const copy = el.cloneNode(true) as Element
    const from = [el, ...el.querySelectorAll("*")]
    const nodes = [copy, ...copy.querySelectorAll("*")]
    for (const [i, node] of nodes.entries()) {
      const source = from[i]!
      const kinds = new Set(twins.get(source)?.kinds)
      for (const kind of edits.get(source) ?? []) if (kind !== "duplicate") kinds.add(kind)
      twins.set(node, { of: twins.get(source)?.of ?? source, copy, kinds })
      const props = styled.get(source)
      if (props) styled.set(node, new Set(props))
      if (removed.has(source)) removed.set(node, removed.get(source) ?? null)
      const shifted = shifts.get(source)
      if (shifted && node !== copy) shifts.set(node, { ...shifted })
      node.removeAttribute("id")
    }
    const shift = shifts.get(el)
    if (shift) styleOf(copy).translate = shift.inline
    const styles = from.map((source) => {
      const css = getComputedStyle(source)
      return copyProps.map((prop) => css.getPropertyValue(prop))
    })
    const rect = floating ? el.getBoundingClientRect() : null
    if (rect) {
      // Keep the original in its layout slot while the copy follows the pointer.
      const style = styleOf(copy)
      style.position = getComputedStyle(el).position === "fixed" ? "fixed" : "absolute"
      style.inset = "0 auto auto 0"
      style.boxSizing = "border-box"
      style.width = `${rect.width}px`
      style.height = `${rect.height}px`
    }
    el.after(copy)
    for (const [i, node] of nodes.entries()) {
      const css = getComputedStyle(node)
      for (const [j, prop] of copyProps.entries()) {
        const value = styles[i]![j]!
        if (value !== css.getPropertyValue(prop)) styleOf(node).setProperty(prop, value)
      }
    }
    if (rect) {
      const at = copy.getBoundingClientRect()
      styleOf(copy).left = `${rect.left - at.left}px`
      styleOf(copy).top = `${rect.top - at.top}px`
    }
    return copy
  }
  function keepCopy(copy: Element) {
    commit({ el: copy, kind: "duplicate", undo: () => copy.remove(), redo: rememberPosition(copy, true) })
  }
  function duplicate(items: Element[]) {
    glideLate()
    for (const { el } of done) reconcile(el)
    const edits = editKinds()
    const rects = new Map<Element, DOMRect>()
    if (!still())
      for (const parent of new Set(items.map((el) => el.parentElement!)))
        for (const kid of flowChildren(parent)) rects.set(kid, kid.getBoundingClientRect())
    const copies: Element[] = []
    together(items, (el) => {
      const copy = copyOf(el, edits)
      if (rects.has(el)) rects.set(copy, rects.get(el)!)
      copies.push(copy)
      keepCopy(copy)
    })
    settle(rects)
    choose(copies)
    env.say?.(copies.length > 1 ? `Duplicated ${copies.length} elements` : `Duplicated ${nameOf(items[0]!)}`)
  }

  const MARKS: Record<string, string> = { strong: "strong,b", em: "em,i", u: "u", s: "s,del,strike", a: "a[href]" }
  const MARKDOWN: [string, string, string][] = [
    ["strong,b", "**", "**"],
    ["em,i", "*", "*"],
    ["u", "<u>", "</u>"],
    ["s,del,strike", "~~", "~~"],
    ["code", "`", "`"],
  ]
  /** The words as inline Markdown, and their shape: the marks with each run of words as `x`, so new words alone don't count as new formatting. */
  function markdownOf(el: Element) {
    let shape = ""
    const walk = (node: Node): string => {
      if (node.nodeType === 3) {
        const words = (node.nodeValue ?? "").replace(/\s+/g, " ")
        if (words.trim() && !shape.endsWith("x")) shape += "x"
        return words.replace(/[\\*_`[\]~<]/g, "\\$&")
      }
      if (node.nodeType !== 1 || /^(script|style|template)$/i.test(node.nodeName)) return ""
      // SAFETY: nodeType 1 is an element.
      const it = node as Element
      if (it.matches("br")) {
        shape += "<br>"
        return "<br>"
      }
      const href = it.matches("a[href]") ? it.getAttribute("href")!.replace(/[\s()]/g, encodeURIComponent) : null
      const mark = MARKDOWN.find(([selector]) => it.matches(selector))
      const open = href === null ? (mark?.[1] ?? "") : "["
      const close = href === null ? (mark?.[2] ?? "") : `](${href})`
      shape += open
      const inner = Array.from(it.childNodes, walk).join("").replace(/\s+/g, " ")
      shape += close
      const [, lead, core, trail] = /^( ?)(.*?)( ?)$/s.exec(inner)!
      return open && core ? lead + open + core + close + trail : inner
    }
    return [Array.from(el.childNodes, walk).join("").replace(/\s+/g, " ").trim().slice(0, 2000), shape] as const
  }

  function isTextOrComment(kid: ChildNode): kid is CharacterData {
    return kid.nodeType === 3 || kid.nodeType === 8
  }

  // The words are edited where they stand, so the page's own nodes and what was recorded on them stay. What undo and
  // redo hold is the tree as it was: each element's children and each text's words, put back on the same nodes.
  function shapeOf(el: Element) {
    const parents = [el, ...el.querySelectorAll("*")].map((node) => [node, Array.from(node.childNodes)] as const)
    const words = parents.flatMap(([, kids]) => kids.filter(isTextOrComment).map((kid) => [kid, kid.data] as const))
    return { root: el, parents: new Map(parents), words: new Map(words) }
  }
  type Shape = ReturnType<typeof shapeOf>
  function restoreShape(from: Shape, to: Shape, ignored?: Set<Node>, forward = false) {
    function wordsChanged(kid: CharacterData) {
      return from.words.has(kid) && to.words.has(kid) && from.words.get(kid) !== to.words.get(kid)
    }
    // If the page replaced an edited branch, undo and redo must not rebuild it from detached nodes.
    if (ignored) {
      for (const [node, prior] of from.parents) {
        const kids = to.parents.get(node)
        const skipBranch = () => {
          ignored?.add(node)
          for (const kid of prior) if (isTextOrComment(kid) && wordsChanged(kid)) ignored?.add(kid)
        }
        // Replaying a split requires the original, joined text still to be in place.
        if (
          kids &&
          prior.some(
            (kid) =>
              isTextOrComment(kid) &&
              wordsChanged(kid) &&
              (kid.parentNode !== node || (kids.length > prior.length && kid.nodeValue !== from.words.get(kid))),
          )
        ) {
          skipBranch()
          continue
        }
        // The mark belongs to the reviewer, but the page may have replaced its contents.
        if (
          !kids &&
          from.root.contains(node) &&
          prior.length === 1 &&
          (node.childNodes.length !== 1 || prior[0]!.parentNode !== node)
        ) {
          const replacements = Array.from(node.childNodes)
          for (const siblings of to.parents.values()) {
            const index = siblings.indexOf(prior[0]!)
            if (index < 0) continue
            siblings.splice(index, 1, ...replacements)
            from.parents.set(node, replacements)
            break
          }
          if (from.parents.get(node) === replacements) continue
        }
        if (prior.some((kid) => kid.parentNode !== node && !kids?.includes(kid))) {
          skipBranch()
        }
      }
    }
    for (const [node, kids] of to.parents) {
      // A detached mark must not pull a live child out of a branch the page replaced.
      if (ignored && (ignored.has(node) || kids.some((kid) => ignored.has(kid) && kid.parentNode !== node))) continue
      const prior = from.parents.get(node) ?? []
      if (kids.length === prior.length && kids.every((kid, i) => kid === prior[i])) continue
      // Replace only the old children still present. Keep the page's additions in their slots and skip removals.
      const known = new Set(prior)
      // Children common to both snapshots keep the order the live page gave them.
      const retained = new Set(kids.filter((kid) => known.has(kid)))
      const live = Array.from(node.childNodes).filter((kid) => retained.has(kid))
      let cursor = 0
      const pending = kids
        .filter((kid) => !known.has(kid) || kid.parentNode === node)
        .map((kid) => (retained.has(kid) ? live[cursor++]! : kid))
      let index = 0
      const next: ChildNode[] = []
      for (const child of node.childNodes) {
        if (!known.has(child)) {
          if (!pending.includes(child)) next.push(child)
        } else if (index < pending.length) {
          // A removed fragment must not consume the next surviving sibling's slot.
          if (known.has(pending[index]!) && !pending.includes(child)) continue
          next.push(pending[index++]!)
          // A single text node can expand into a prefix, a mark and a suffix in the same slot.
          if (isTextOrComment(child) && wordsChanged(child)) {
            while (index < pending.length && !known.has(pending[index]!)) next.push(pending[index++]!)
          }
        }
      }
      next.push(...pending.slice(index))
      if (next.length !== node.childNodes.length || next.some((kid, i) => kid !== node.childNodes[i]))
        node.replaceChildren(...next)
    }
    for (const [kid, data] of to.words) {
      if (ignored?.has(kid) || from.words.get(kid) === data) continue
      if (ignored && from.words.has(kid) && kid.data !== from.words.get(kid)) {
        ignored.add(kid)
        if (forward) for (const op of undone) op.ignoredText?.add(kid)
        for (const op of done) {
          op.ignoredText?.add(kid)
          if (op.ignoredText === ignored) break
        }
      } else if (kid.data !== data) kid.data = data
    }
  }
  function editText(el: Element) {
    if (!editable(el) || editing) return
    // SAFETY: a page's elements are HTML, SVG or MathML elements, and all three can take focus.
    const host = el as HTMLElement
    const was = el.innerHTML
    const attr = el.getAttribute("contenteditable")
    const beforeShape = shapeOf(el)
    const kept = new Set(el.querySelectorAll("*"))
    const hollow = new Set([...kept].filter((node) => !node.firstChild))
    const breaks = getComputedStyle(el).display !== "inline"
    const mod = /Mac|iP/.test(navigator.platform) ? "⌘" : "Ctrl+"
    const strip = make("div", "mv-format mv-float")
    strip.setAttribute("role", "toolbar")
    strip.setAttribute("aria-label", "Text formatting")
    strip.innerHTML =
      [
        ["strong", "Bold", "B", "<b>B</b>"],
        ["em", "Italic", "I", "<i>I</i>"],
        ["u", "Underline", "U", "<u>U</u>"],
        ["s", "Strikethrough", mod === "⌘" ? "⇧X" : "Shift+X", "<s>S</s>"],
        [
          "a",
          "Link",
          "K",
          icon(
            '<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
          ),
        ],
      ]
        .map(
          ([mark, label, key, face]) =>
            `<button type="button" data-mark="${mark}" aria-label="${label}" aria-pressed="false" title="${label} (${mod}${key})">${face}</button>`,
        )
        .join("") +
      `<input type="url" aria-label="Link address" placeholder="Paste a link, or leave empty to remove it" spellcheck="false">`
    const url = strip.querySelector("input")!
    const buttons = strip.querySelectorAll("button")
    buttons[4]!.disabled = !!el.closest("a")
    let linking: Range | null = null

    const markOf = (node: Node, kind: string) => {
      const mark = (node.nodeType === 1 ? (node as Element) : node.parentElement)?.closest(MARKS[kind]!)
      return mark && mark !== el && el.contains(mark) ? mark : null
    }
    const current = () => {
      const selection = getSelection()
      const range = selection?.rangeCount ? selection.getRangeAt(0) : null
      return range && el.contains(range.commonAncestorContainer) ? range.cloneRange() : null
    }
    // Reads only the texts from the range's start to its end. Chromium counts siblings to answer intersectsNode, so
    // asking it about every text makes a long element quadratic.
    const textsOf = (range: Range) => {
      const { startContainer: first, startOffset: firstAt, endContainer: last, endOffset: lastAt } = range
      const texts: Text[] = []
      const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      const textAfter = (node: Node, offset: number) => {
        if (offset && node.firstChild) {
          node = node.childNodes[offset - 1]!
          while (node.lastChild) node = node.lastChild
        }
        walker.currentNode = node
        return walker.nextNode()
      }
      const past = textAfter(last, lastAt)
      let node = first.nodeType === 3 ? (walker.currentNode = first) : textAfter(first, firstAt)
      for (; node && node !== past; node = walker.nextNode()) {
        // SAFETY: The initial node is either a text node (nodeType 3) or, like every later node, returned by SHOW_TEXT.
        const text = node as Text
        if (text.length && !(text === first && firstAt === text.length) && !(text === last && lastAt === 0))
          texts.push(text)
      }
      return texts
    }
    const on = (nodes: Node[], kind: string) => {
      const words = nodes.filter((node) => node.textContent?.trim())
      return nodes.length > 0 && (words.length ? words : nodes).every((node) => markOf(node, kind))
    }
    const show = (range: Range) => {
      getSelection()?.removeAllRanges()
      getSelection()?.addRange(range)
    }
    const pressed = () => {
      const range = current()
      const nodes = !range ? [] : range.collapsed ? [range.startContainer] : textsOf(range)
      for (const button of buttons) button.setAttribute("aria-pressed", String(on(nodes, button.dataset.mark!)))
    }
    const place = () => {
      const r = el.getBoundingClientRect()
      const w = strip.offsetWidth,
        h = strip.offsetHeight
      const top = r.top - h - 8 > 4 ? r.top - h - 8 : r.bottom + 8
      const x = Math.max(4, Math.min(innerWidth - w - 4, r.left)),
        y = Math.max(4, Math.min(innerHeight - h - 4, top))
      strip.style.cssText = `left:${x}px;top:${y}px`
      return new DOMRect(x, y, w, h)
    }
    // The strip is placed in the next frame, with the outline, after the page's layout is read.
    const edited = () => {
      pressed()
      redraw()
    }
    // Moves the selected words out of a mark, splitting it, and keeps the rest of it marked.
    const unmark = (mark: Element, texts: Text[]) => {
      const range = doc.createRange()
      range.setStartAfter(texts.at(-1)!)
      range.setEnd(mark, mark.childNodes.length)
      const tail = mark.cloneNode(false)
      tail.appendChild(range.extractContents())
      range.setStartBefore(texts[0]!)
      range.setEnd(mark, mark.childNodes.length)
      mark.after(range.extractContents(), ...(tail.firstChild ? [tail] : []))
      if (!mark.firstChild) mark.remove()
    }
    // A mark splits words into separate nodes. Remember which pieces belong to the same original text.
    const pieces = new Map<Text, Text[]>()
    const insideText = (node: Node, offset: number): node is Text =>
      node.nodeType === 3 && offset > 0 && offset < (node.nodeValue?.length ?? 0)
    function split(text: Text, at: number) {
      const tail = text.splitText(at)
      const group = pieces.get(text) ?? [text]
      group.splice(group.indexOf(text) + 1, 0, tail)
      pieces.set(text, group)
      pieces.set(tail, group)
      return tail
    }
    function format(kind: string, href = "", range = current()) {
      if (!range) return
      if (kind === "a" && range.collapsed) {
        const link = markOf(range.startContainer, "a")
        if (link) range.selectNodeContents(link)
      }
      if (range.collapsed) return
      const { endContainer: last, endOffset: lastAt } = range
      if (insideText(last, lastAt)) split(last, lastAt)
      const { startContainer: first, startOffset: firstAt } = range
      if (insideText(first, firstAt)) range.setStartBefore(split(first, firstAt))
      const texts = textsOf(range)
      if (!texts.length) return
      const off = kind === "a" || on(texts, kind)
      // A word can sit in two marks of a kind, as in <b><strong>, so this runs until none holds it.
      for (let marks = off ? texts.map((text) => markOf(text, kind)) : []; marks.some(Boolean);) {
        for (const mark of new Set(marks))
          if (mark)
            unmark(
              mark,
              texts.filter((text) => mark.contains(text)),
            )
        marks = texts.map((text) => markOf(text, kind))
      }
      if (kind === "a" ? href : !off)
        for (const text of texts) {
          const mark = doc.createElement(kind)
          if (href) mark.setAttribute("href", href)
          text.replaceWith(mark)
          mark.append(text)
        }
      range.setStart(texts[0]!, 0)
      range.setEnd(texts.at(-1)!, texts.at(-1)!.length)
      show(range)
      edited()
    }
    const openLink = () => {
      const range = current()
      if (!range || buttons[4]!.disabled) return
      linking = range
      url.value = markOf(range.startContainer, "a")?.getAttribute("href") ?? ""
      strip.dataset.link = ""
      place()
      url.focus()
      url.select()
    }
    const closeLink = (href?: string) => {
      const range = linking
      if (!range) return
      linking = null
      delete strip.dataset.link
      host.focus({ preventScroll: true })
      show(range)
      if (href === undefined) place()
      else if (
        !href.trim() ||
        /^(https?:|mailto:|tel:|#|[^:]*$|[^:]*[/?#])/i.test(href.trim().replace(/[\p{Cc}\s]/gu, ""))
      )
        format("a", href.trim(), range)
      else {
        show(range)
        env.say?.("A link can start with http, https, mailto, tel or #, or be a relative address")
      }
    }
    const insert = (node: Node) => {
      const range = current()
      if (!range) return
      range.deleteContents()
      range.insertNode(node)
      range.setStartAfter(node)
      range.collapse(true)
      show(range)
      edited()
    }
    // Only what Move made or emptied goes: the page's own markup stays as it was unless the reviewer changed it.
    const tidy = () => {
      for (const node of [...el.querySelectorAll("*")].reverse()) {
        if (!node.firstChild && !hollow.has(node) && !/^(br|wbr)$/i.test(node.tagName) && !REPLACED.test(node.tagName))
          node.remove()
        else if (!kept.has(node)) {
          const kind = Object.keys(MARKS).find((name) => node.matches(MARKS[name]!))
          if (kind) node.removeAttribute("style")
          if (kind && markOf(node.parentNode!, kind)) node.replaceWith(...node.childNodes)
        }
      }
      const twin = (node: Element, next: ChildNode | null): next is Element =>
        next instanceof Element &&
        next.tagName === node.tagName &&
        !(kept.has(node) && kept.has(next)) &&
        next.attributes.length === node.attributes.length &&
        Array.from(node.attributes).every((it) => next.getAttribute(it.name) === it.value)
      for (const node of el.querySelectorAll("*"))
        for (let next = node.nextSibling; twin(node, next); next = node.nextSibling) {
          node.append(...next.childNodes)
          next.remove()
        }
      el.normalize()
    }
    const blurred = () => {
      if (!linking) finish(true)
    }
    const guard = (e: Event) => {
      const target = e.target
      if (!(target instanceof Node) || !el.contains(target)) {
        if (e.type === "pointerdown" && target instanceof Element && !root.contains(target) && env.isPage(target)) {
          e.preventDefault()
          e.stopPropagation()
          finish(true)
        }
        return
      }
      // The page's own handlers don't see the editing: no key, input, paste or click reaches them.
      e.stopPropagation()
      if (e.type === "click" || e.type === "drop") e.preventDefault()
      else if (e.type === "paste") {
        e.preventDefault()
        insert(
          doc.createTextNode(((e as ClipboardEvent).clipboardData?.getData("text/plain") ?? "").replace(/\s+/g, " ")),
        )
      } else if (e.type === "input") edited()
      else if (e.type === "keydown") {
        const key = e as KeyboardEvent
        if (key.isComposing) return
        const letter = key.key.toLowerCase()
        const kind =
          !(key.metaKey || key.ctrlKey) || key.altKey
            ? undefined
            : key.shiftKey
              ? letter === "x"
                ? "s"
                : undefined
              : ({ b: "strong", i: "em", u: "u", k: "a" } as Record<string, string>)[letter]
        if (key.key === "Escape") finish(false)
        else if (key.key === "Enter" && key.shiftKey && breaks) insert(doc.createElement("br"))
        else if (key.key === "Enter") finish(true)
        else if (kind === "a") openLink()
        else if (kind) format(kind)
        else return
        key.preventDefault()
      }
    }
    const GUARDED = [
      "keydown",
      "keypress",
      "keyup",
      "beforeinput",
      "input",
      "paste",
      "drop",
      "pointerdown",
      "pointerup",
      "mousedown",
      "mouseup",
      "click",
      "dblclick",
    ]
    const finish = (keep: boolean) => {
      if (editing?.el !== el) return
      editing = null
      linking = null
      for (const type of GUARDED) removeEventListener(type, guard, true)
      doc.removeEventListener("selectionchange", pressed)
      el.removeEventListener("blur", blurred)
      strip.remove()
      delete surface.dataset.editing
      if (attr === null) el.removeAttribute("contenteditable")
      else el.setAttribute("contenteditable", attr)
      doc.adoptedStyleSheets = doc.adoptedStyleSheets.filter((sheet) => sheet !== ringless)
      if (current()) getSelection()?.removeAllRanges()
      if (keep) tidy()
      if (!keep || !textOf(el) || el.innerHTML === was) restoreShape(shapeOf(el), beforeShape)
      else {
        const afterShape = shapeOf(el)
        // Normally join the pieces again so earlier edits see the text node they recorded.
        // If the page changed a piece, unwrap the live nodes instead.
        const preserve: (() => void)[] = []
        for (const group of new Set(pieces.values())) {
          const first = group[0]!
          const live = group.filter((piece) => afterShape.words.has(piece))
          if (live.length < 2) continue
          for (const [container, kids] of beforeShape.parents) {
            const index = kids.indexOf(first)
            if (index < 0) continue
            // Only join pieces that still occupy consecutive slots, including their formatting marks.
            const slots = new Set(
              live.map((piece) => {
                let slot: Node = piece
                while (slot.parentNode && slot.parentNode !== container) slot = slot.parentNode
                return slot
              }),
            )
            const consecutive = () => {
              let previous: Node | undefined
              for (const slot of slots) {
                if (slot.parentNode !== container || (previous && previous.nextSibling !== slot)) return false
                previous = slot
              }
              return true
            }
            preserve.push(() => {
              if (beforeShape.words.get(first) === afterShape.words.get(first)) return
              if (
                consecutive() &&
                live.every((piece) => {
                  const parent = piece.parentElement
                  return (
                    piece.data === afterShape.words.get(piece) &&
                    el.contains(piece) &&
                    parent &&
                    (beforeShape.parents.has(parent) ||
                      parent.childNodes.length === afterShape.parents.get(parent)?.length)
                  )
                })
              )
                return
              const at = kids.indexOf(first)
              if (at < 0) return
              kids.splice(at, 1, ...live)
              for (const piece of live) beforeShape.words.set(piece, afterShape.words.get(piece)!)
            })
            break
          }
        }
        const ignoredText = new Set<Node>()
        commit({
          el,
          kind: "text",
          ignoredText,
          undo: () => {
            for (const keepPieces of preserve) keepPieces()
            restoreShape(afterShape, beforeShape, ignoredText)
          },
          redo: () => restoreShape(beforeShape, afterShape, ignoredText, true),
        })
        env.say?.("Text changed")
      }
      redraw()
    }
    strip.addEventListener("mousedown", (e) => {
      if (e.target !== url) e.preventDefault()
    })
    strip.addEventListener("click", (e) => {
      const kind = e.target instanceof Element ? e.target.closest("button")?.dataset.mark : undefined
      if (kind === "a") openLink()
      else if (kind) format(kind)
    })
    url.addEventListener("keydown", (e) => {
      e.stopPropagation()
      if (e.key !== "Enter" && e.key !== "Escape") return
      e.preventDefault()
      closeLink(e.key === "Enter" ? url.value : undefined)
    })
    url.addEventListener("blur", () => closeLink())
    for (const type of GUARDED) addEventListener(type, guard, true)
    doc.addEventListener("selectionchange", pressed)
    el.addEventListener("blur", blurred)
    editing = { el, finish, place }
    surface.dataset.editing = ""
    el.setAttribute("contenteditable", "plaintext-only")
    // The browser rings the element it focuses for typing, inside the .mv-editing outline: one outline is enough. The
    // rule lives in the document only while editing, so the page's markup stays as it was.
    const ringless = new CSSStyleSheet()
    ringless.replaceSync("[contenteditable]:focus{outline:none!important}")
    doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, ringless]
    root.append(strip)
    host.focus({ preventScroll: true })
    const all = doc.createRange()
    all.selectNodeContents(el)
    show(all)
    edited()
  }

  // The style panel. Each field below is one control, and each edit writes inline styles on every selected element.
  type Field = {
    prop: string
    label: string
    /** The accessible name, when the label alone is too short. */
    name?: string
    kind: "num" | "color" | "seg" | "pick"
    /** What the field shows in place of its label: SVG paths, or a letter or two. */
    glyph?: string
    when?: (el: Element) => boolean
    wide?: true
  }
  const flexed = (el: Element) => getComputedStyle(el).display.includes("flex")
  const laidOut = (el: Element) => /flex|grid/.test(getComputedStyle(el).display)
  const worded = (el: Element) =>
    !REPLACED.test(el.tagName) &&
    !!textOf(el, 1) &&
    Array.from(el.querySelectorAll("*")).every((child) => PHRASING.test(child.tagName))
  const FIELDS: Record<string, Field[]> = {
    Layout: [
      { prop: "display", label: "Display", kind: "seg", wide: true },
      { prop: "flex-direction", label: "Direction", kind: "seg", when: flexed },
      {
        prop: "gap",
        label: "Gap",
        kind: "num",
        glyph: '<path d="M4 4v16M20 4v16"/><path d="M9 12h6"/>',
        when: laidOut,
      },
      {
        prop: "justify-content",
        label: "Justify",
        name: "Justify content",
        kind: "pick",
        glyph:
          '<path d="M3 4v16M21 4v16"/><rect x="7" y="8" width="4" height="8" rx="1"/><rect x="13" y="8" width="4" height="8" rx="1"/>',
        when: laidOut,
      },
      {
        prop: "align-items",
        label: "Align",
        name: "Align items",
        kind: "pick",
        glyph:
          '<path d="M4 3h16"/><rect x="6" y="7" width="5" height="12" rx="1"/><rect x="13" y="7" width="5" height="7" rx="1"/>',
        when: laidOut,
      },
    ],
    Typography: [
      {
        prop: "font-size",
        label: "Size",
        name: "Font size",
        kind: "num",
        glyph: '<path d="M3 7V5h11v2M8.5 5v14M6.5 19h4"/><path d="M14 12h7M17.5 12v7M16 19h3"/>',
        when: worded,
      },
      { prop: "font-weight", label: "Weight", name: "Font weight", kind: "pick", when: worded },
      {
        prop: "line-height",
        label: "Line",
        name: "Line height",
        kind: "num",
        glyph: '<path d="M4 3h16M4 21h16"/><path d="M12 7v10M9 9.5 12 7l3 2.5M9 14.5l3 2.5 3-2.5"/>',
        when: worded,
      },
      {
        prop: "letter-spacing",
        label: "Tracking",
        kind: "num",
        glyph: '<path d="M3 4v16M21 4v16"/><path d="M7 12h10M9.5 9 7 12l2.5 3M14.5 9l2.5 3-2.5 3"/>',
        when: worded,
      },
      { prop: "text-align", label: "Align", name: "Text align", kind: "seg", when: worded },
      { prop: "color", label: "Color", name: "Text color", kind: "color", when: worded },
    ],
    Fill: [
      { prop: "background-color", label: "Color", name: "Background color", kind: "color" },
      {
        prop: "opacity",
        label: "Opacity",
        kind: "num",
        glyph: '<circle cx="12" cy="12" r="8.5"/><path d="M12 3.5a8.5 8.5 0 0 1 0 17z" fill="currentColor"/>',
      },
    ],
    Border: [
      { prop: "border-color", label: "Color", name: "Border color", kind: "color" },
      {
        prop: "border-width",
        label: "Width",
        name: "Border width",
        kind: "num",
        glyph: '<path d="M4 5h16"/><path d="M4 11h16" stroke-width="2.5"/><path d="M4 18h16" stroke-width="3.5"/>',
      },
      {
        prop: "border-style",
        label: "Style",
        name: "Border style",
        kind: "pick",
        glyph: '<path d="M3 12h3.5M10.25 12h3.5M17.5 12H21"/>',
      },
      {
        prop: "border-radius",
        label: "Radius",
        name: "Border radius",
        kind: "num",
        glyph: '<path d="M4 20v-8a8 8 0 0 1 8-8h8"/>',
      },
    ],
  }
  const panelProps = Object.values(FIELDS).flatMap((fields) => fields.map(({ prop }) => prop))
  // A copy loses its ids and may no longer match selectors like :first-child.
  // Leave matching styles in the cascade so they still follow theme changes.
  const copyProps = [
    ...panelProps,
    ..."background-image background-size background-position background-repeat box-shadow padding font-family font-style text-transform text-decoration text-shadow white-space fill stroke".split(
      " ",
    ),
  ]
  // Segments that show an icon; their text stays in the button for its name and for the value it reads.
  const SEG_GLYPHS: Record<string, string> = {
    left: '<path d="M4 6h16M4 12h10M4 18h14"/>',
    center: '<path d="M4 6h16M7 12h10M5 18h14"/>',
    right: '<path d="M4 6h16M10 12h10M6 18h14"/>',
    justify: '<path d="M4 6h16M4 12h16M4 18h16"/>',
    row: '<path d="M4 12h16M15 7l5 5-5 5"/>',
    column: '<path d="M12 4v16M7 15l5 5 5-5"/>',
  }
  const WEIGHTS = "Thin,Extra Light,Light,Regular,Medium,Semibold,Bold,Extra Bold,Black".split(",")
  const OPTIONS: Record<string, string> = {
    "flex-direction": "row column",
    "justify-content": "normal start center end space-between space-around space-evenly",
    "align-items": "normal start center end stretch baseline",
    "font-weight": "100 200 300 400 500 600 700 800 900",
    "text-align": "left center right justify",
    "border-style": "none solid dashed dotted",
  }
  const SIDES = ["top", "right", "bottom", "left"]
  const FOUR = ["padding", "margin", "border-width", "border-style", "border-color", "border-radius"]
  const longhands = (prop: string) =>
    !FOUR.includes(prop)
      ? [prop]
      : prop === "border-radius"
        ? ["top-left", "top-right", "bottom-right", "bottom-left"].map((corner) => `border-${corner}-radius`)
        : prop.startsWith("border-")
          ? SIDES.map((side) => `border-${side}-${prop.slice(7)}`)
          : SIDES.map((side) => `${prop}-${side}`)
  const baseOf = (prop: string) => FOUR.find((base) => longhands(base).includes(prop)) ?? prop
  let ink: OffscreenCanvasRenderingContext2D | null = null
  // Any CSS color as #rrggbb, or #rrggbbaa when it is see-through.
  const hex = (color: string) => {
    // Computed colors are rgb() or rgba(), read as they are; a canvas reads every other one.
    const rgb = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(color)
    if (rgb) {
      const alpha = rgb[4] === undefined ? 255 : Math.round(Math.min(1, +rgb[4]) * 255)
      return `#${[...rgb.slice(1, 4).map(Number), ...(alpha < 255 ? [alpha] : [])]
        .map((n) => n.toString(16).padStart(2, "0"))
        .join("")}`
    }
    ink ??= new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true })!
    // A value the canvas refuses leaves the sentinel in place, and is given back as it came.
    ink.fillStyle = "#010203"
    ink.fillStyle = color
    if (ink.fillStyle === "#010203" && color.replace(/\s/g, "").toLowerCase() !== "#010203") return color
    ink.clearRect(0, 0, 1, 1)
    ink.fillRect(0, 0, 1, 1)
    const [r = 0, g = 0, b = 0, a = 0] = ink.getImageData(0, 0, 1, 1).data
    return `#${(a < 255 ? [r, g, b, a] : [r, g, b]).map((n) => n.toString(16).padStart(2, "0")).join("")}`
  }
  const tidy = (value: string, scale: number) =>
    value.replace(/-?\d*\.\d+/g, (n) => String(Math.round(+n * scale) / scale))
  /** A computed value as the record gives it: colors in hex, numbers to two decimals. */
  const shownAs = (prop: string, value: string) => (prop.endsWith("color") ? hex(value) : tidy(value, 100))
  function readStyle(style: CSSStyleDeclaration, prop: string): string | null {
    const values = longhands(prop).map((long) => style.getPropertyValue(long))
    if (values.some((value) => value !== values[0])) return null
    const value = values[0]!
    if (prop === "opacity") return `${Math.round(+value * 100)}%`
    if (prop === "text-align" && /^(start|end)$/.test(value))
      return (value === "start") === (style.direction === "rtl") ? "right" : "left"
    // The panel is shorter than the record: numbers to one decimal, and a color nothing shows through is transparent.
    if (!prop.endsWith("color")) return tidy(value, 10)
    const color = hex(value)
    return color.endsWith("00") && color.length === 9 ? "transparent" : color
  }

  // One gesture on a field (focus to Enter or blur, one color-picker session) is one undo step for every element it
  // changed. Undo puts each element's style attribute back as it was, character for character.
  let gesture: { prop: string; els: Element[]; before: (string | null)[] } | null = null
  const styled = new WeakMap<Element, Set<string>>()
  const targets = () => (selected ? [selected, ...peers] : [])
  function preview(prop: string, value: string, els = targets()) {
    if (gesture && gesture.prop !== prop) endGesture(true)
    gesture ??= { prop, els, before: els.map((el) => el.getAttribute("style")) }
    for (const el of gesture.els) styleOf(el).setProperty(prop, value)
    selRect = panelFor = barFor = null
    redraw()
  }
  function endGesture(keep: boolean) {
    const was = gesture
    gesture = null
    if (!was) return
    const { prop, els, before } = was
    const after = els.map((el) => el.getAttribute("style"))
    if (after.every((value, i) => value === before[i])) return
    if (!keep) {
      els.forEach((el, i) => setAttr(el, before[i]!))
      return changed()
    }
    together(els, (el) => {
      const i = els.indexOf(el)
      const props = styled.get(el) ?? styled.set(el, new Set()).get(el)!
      props.add(baseOf(prop))
      recordStyle(el, before[i]!, after[i]!)
    })
    env.say?.(`Changed ${prop}`)
  }
  /** Ends the text edit and the style gesture in progress, keeping or dropping what they changed. */
  function finishEdits(keep: boolean) {
    editing?.finish(keep)
    endGesture(keep)
    endCanvas(keep)
  }
  const apply = (prop: string, value: string) => {
    preview(prop, value)
    endGesture(true)
  }
  function setStyle(el: Element, prop: string, value: string) {
    if (lifted || !/^[a-z-]{1,40}$/.test(prop) || !CSS.supports(prop, value)) return
    endGesture(true)
    preview(prop, value, [el])
    endGesture(true)
  }
  type StyleNow = { base: string; now: string[]; set: string[] }[]
  const styleNow = (el: Element): StyleNow => {
    const style = getComputedStyle(el)
    return [...styled.get(el)!].map((base) => ({
      base,
      now: longhands(base).map((prop) => style.getPropertyValue(prop)),
      set: longhands(base).map((prop) => styleOf(el).getPropertyValue(prop)),
    }))
  }
  // Values come from the page, so only what a CSS value of these properties holds goes into the record.
  const cssValue = (prop: string, value: string) =>
    shownAs(prop, value)
      .replace(/[^\w#.,%()/ +*:"'?&=~@-]/g, "")
      .slice(0, 80)
  /** Read on the published page: each property from its computed value there to the value the reviewer set. */
  function styleRecord(el: Element, props: StyleNow) {
    const style = getComputedStyle(el)
    return props
      .flatMap(({ base, now, set }) => {
        const rows = longhands(base).map((prop, i) => {
          const was = style.getPropertyValue(prop)
          return { prop, from: cssValue(prop, was), to: cssValue(prop, set[i] || now[i]!), moved: was !== now[i] }
        })
        const first = rows[0]!
        if (!rows.some((row) => row.moved)) return []
        if (rows.every((row) => row.from === first.from && row.to === first.to))
          return [{ prop: base, from: first.from, to: first.to }]
        return rows.filter((row) => row.moved).map(({ prop, from, to }) => ({ prop, from, to }))
      })
      .slice(0, 24)
  }
  // Sized and spaced on the canvas rather than in the panel, and still read by `styleOf`.
  const BOXED = ["width", "height", "padding", "margin"]
  const computedOf = (el: Element) => {
    const style = getComputedStyle(el)
    return Object.fromEntries(
      [...panelProps, ...BOXED]
        .flatMap((prop) => [prop, ...longhands(prop)])
        .map((prop) => [prop, style.getPropertyValue(prop)]),
    )
  }

  const panelOn = env.panel !== false
  // The panel folds into the bar's style button, and opens under the bar in the same card.
  let panelOpen = false
  const tag = <K extends keyof HTMLElementTagNameMap>(name: K, className = "", attrs: Record<string, string> = {}) => {
    const node = doc.createElement(name)
    node.className = className
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value)
    return node
  }
  const panel = tag("div", "mv-panel", { role: "group", "aria-label": "Style" })
  panel.hidden = true
  const panelBody = panel.appendChild(tag("div", "mv-panel-body"))
  const styleButton = bar.querySelector<HTMLElement>("[data-do=style]")!
  if (panelOn) card.append(panel)
  else styleButton.remove()

  // A typed number takes the unit the field showed; opacity is a percentage.
  const valueFor = (field: Field, text: string, last: string) => {
    if (field.prop === "opacity") {
      const n = parseFloat(text)
      return Number.isFinite(n) ? String(Math.min(100, Math.max(0, n)) / 100) : ""
    }
    return field.kind !== "color" && /^-?\d*\.?\d+$/.test(text)
      ? text + (/^-?[\d.]+([a-z%]*)$/i.exec(last)?.[1] || "px")
      : text
  }
  const fillInput = (input: HTMLInputElement, value: string | null) => {
    const text = value ?? "",
      hint = value === null ? "Mixed" : ""
    if (input.value !== text || input.dataset.shown !== text) input.value = input.dataset.shown = text
    if (input.placeholder !== hint) input.placeholder = hint
  }
  function enter(input: HTMLInputElement, field: Field, prop: string) {
    const text = input.value.trim(),
      last = input.dataset.shown ?? ""
    if (text === last) return gesture?.prop === prop ? endGesture(true) : undefined
    const value = valueFor(field, text, last)
    if (value && CSS.supports(prop, value)) return apply(prop, value)
    endGesture(false)
    panelFor = null
    fillPanel()
  }
  const numberIn = (input: HTMLInputElement) => /^(-?\d*\.?\d+)([a-z%]*)$/i.exec(input.value.trim())
  /** Shows the field's number moved by `steps` from `from`, and previews it on the page. */
  function stepField(
    input: HTMLInputElement,
    field: Field,
    prop: string,
    from: RegExpExecArray,
    steps: number,
    e: KeyboardEvent | PointerEvent,
  ) {
    let n = Math.round((+from[1]! + (e.shiftKey ? 10 : e.altKey ? 0.1 : 1) * steps) * 100) / 100
    if (prop === "opacity") n = Math.min(100, Math.max(0, n))
    const text = `${n}${from[2]}`
    const value = valueFor(field, text, text)
    if (!CSS.supports(prop, value)) return
    input.value = input.dataset.shown = text
    preview(prop, value)
  }
  // Dragging a number field's glyph sideways scrubs its value, one step every 2px, as one undo step.
  function scrub(glyph: HTMLElement, input: HTMLInputElement, field: Field) {
    let from: { x: number; match: RegExpExecArray } | null = null
    glyph.dataset.scrub = ""
    glyph.addEventListener("pointerdown", (e) => {
      const match = numberIn(input)
      if (e.button || !match) return
      e.preventDefault()
      from = { x: e.clientX, match }
      glyph.setPointerCapture(e.pointerId)
    })
    glyph.addEventListener("pointermove", (e) => {
      const steps = from && Math.trunc((e.clientX - from.x) / 2)
      if (from && (steps || gesture)) stepField(input, field, field.prop, from.match, steps!, e)
    })
    for (const type of ["pointerup", "pointercancel"])
      glyph.addEventListener(type, () => {
        if (!from) return
        from = null
        if (gesture?.prop === field.prop) endGesture(true)
        else input.focus()
      })
  }
  function textInput(field: Field, prop: string, name: string) {
    const input = tag("input", "mv-input", {
      type: "text",
      "aria-label": name,
      spellcheck: "false",
      autocomplete: "off",
    })
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") enter(input, field, prop)
      else if (e.key === "Escape") {
        endGesture(false)
        input.value = input.dataset.shown ?? ""
        input.blur()
      } else if (field.kind !== "color" && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
        const match = numberIn(input)
        if (match) stepField(input, field, prop, match, e.key === "ArrowUp" ? 1 : -1, e)
      } else return
      e.preventDefault()
    })
    input.addEventListener("blur", () => enter(input, field, prop))
    return input
  }
  const common = (styles: CSSStyleDeclaration[], prop: string) => {
    const values = styles.map((style) => readStyle(style, prop))
    return values.every((value) => value === values[0]) ? (values[0] ?? null) : null
  }
  /** The choices a field offers, with the current value first when it is none of them. */
  const choices = (field: Field, els: Element[], value: string | null) => {
    const options = (
      OPTIONS[field.prop] ??
      (els.some((el) => REPLACED.test(el.tagName)) ? "inline block none" : "block flex grid none")
    ).split(" ")
    return value === null || options.includes(value) ? options : [value, ...options]
  }
  // A control reads every value it shows first and returns what writes them, so that the panel reads the page's
  // styles once and lays itself out once.
  type Control = {
    row: HTMLElement
    when?: (el: Element) => boolean
    read: (styles: CSSStyleDeclaration[], els: Element[]) => () => void
  }
  const controls: Control[] = []
  const sections: HTMLElement[] = []
  // Each field is one 28px box with its glyph inside, as in a design tool's inspector: no caption rows.
  const fieldBox = (row: HTMLElement, field: Field) => {
    const box = row.appendChild(tag("span", "mv-in"))
    if (field.glyph)
      box.append(
        Object.assign(tag("span", "mv-glyph", { "aria-hidden": "true" }), {
          innerHTML: field.glyph.startsWith("<") ? icon(field.glyph) : field.glyph,
        }),
      )
    return box
  }

  // A color field's swatch opens the page's palette: the colors its visible elements use, most used first, then the
  // colors the custom properties on :root hold. It is read when it opens and kept until the page changes.
  type Swatch = { hex: string; name?: string }
  let paletteCache: Swatch[] | null = null
  const paletteWatch = new MutationObserver(() => {
    paletteCache = null
    paletteWatch.disconnect()
  })
  const seeThrough = (color: string) => color.length === 9 && color.endsWith("00")
  function readPalette() {
    if (paletteCache) return paletteCache
    const raw = new Map<string, number>()
    const count = (color: string) => raw.set(color, (raw.get(color) ?? 0) + 1)
    // Bound the walk separately so hidden elements do not spend the budget for style reads.
    const all = doc.body.getElementsByTagName("*")
    for (let i = 0, visible = 0; i < 6000 && visible < 1500; i++) {
      const el = all[i]
      if (!el) break
      if (!env.isPage(el) || !el.checkVisibility({ visibilityProperty: true })) continue
      visible++
      const style = getComputedStyle(el)
      if (ownsText(el)) count(style.color)
      count(style.backgroundColor)
      for (const side of SIDES)
        if (
          parseFloat(style.getPropertyValue(`border-${side}-width`)) &&
          style.getPropertyValue(`border-${side}-style`) !== "none"
        )
          count(style.getPropertyValue(`border-${side}-color`))
    }
    const counts = new Map<string, number>()
    for (const [color, n] of raw) {
      const value = hex(color)
      if (!seeThrough(value)) counts.set(value, (counts.get(value) ?? 0) + n)
    }
    const names = new Map<string, string>()
    const rootStyle = getComputedStyle(doc.documentElement)
    for (const prop of rootStyle) {
      const value = prop.startsWith("--") ? rootStyle.getPropertyValue(prop).trim() : ""
      // A canvas reads only a literal color; a keyword or a var() would come back as the last color it drew.
      if (!/^(#[\da-f]{3,8}|(rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([^()]*\))$/i.test(value)) continue
      if (!CSS.supports("color", value)) continue
      const color = hex(value)
      if (seeThrough(color) || names.has(color)) continue
      names.set(color, prop)
      if (!counts.has(color)) counts.set(color, 0)
    }
    paletteCache = [...counts]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 24)
      .map(([color]) => ({ hex: color, name: names.get(color) }))
    paletteWatch.observe(doc.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ["style", "class", "hidden"],
    })
    return paletteCache
  }
  const PALETTE_COLUMNS = 8
  const veil = tag("div", "mv-veil")
  const palette = tag("div", "mv-palette mv-float", { role: "dialog" })
  palette.innerHTML =
    `<div class="mv-swatches" role="group"></div>` +
    `<p class="mv-see"><i></i><span></span><small></small></p>` +
    `<label class="mv-other"><input type="color" class="mv-swatch" aria-label="Other color"><span>Other color</span></label>`
  veil.hidden = palette.hidden = true
  const swatches = palette.querySelector<HTMLElement>(".mv-swatches")!
  const see = palette.querySelector<HTMLElement>(".mv-see")!
  const otherColor = palette.querySelector<HTMLInputElement>(".mv-other input")!
  // Outside the card: its backdrop-filter and overflow would clip a fixed popover.
  root.append(veil, palette)
  let paletteOf: { swatch: HTMLInputElement; prop: string; now: string } | null = null
  // Focus moved by opening the palette shows nothing on the page; a swatch the pointer or the keys reach previews.
  let quiet = false
  /** Shows a color under the swatches: its hex, and the custom property it came from. */
  function seeColor(color: string, name = "") {
    see.querySelector("i")!.style.background = color
    see.querySelector("span")!.textContent = color
    see.querySelector("small")!.textContent = name
  }
  function restorePalette() {
    if (gesture && gesture.prop === paletteOf?.prop) endGesture(false)
  }
  function closePalette() {
    if (!paletteOf) return
    restorePalette()
    const { swatch } = paletteOf
    const inside = palette.contains((palette.getRootNode() as Document | ShadowRoot).activeElement)
    paletteOf = null
    veil.hidden = palette.hidden = true
    swatch.setAttribute("aria-expanded", "false")
    if (inside) swatch.focus()
  }
  function openPalette(swatch: HTMLInputElement, prop: string, name: string, now: string) {
    endGesture(true)
    paletteOf = { swatch, prop, now }
    palette.setAttribute("aria-label", `${name} palette`)
    swatches.replaceChildren(
      ...readPalette().map(({ hex: color, name: from }) => {
        const button = tag("button", "mv-chip", {
          type: "button",
          "aria-label": from ? `${color} ${from}` : color,
          "aria-pressed": String(color === now),
          title: from ? `${color} ${from}` : color,
        })
        button.dataset.color = color
        if (from) button.dataset.name = from
        button.style.background = color
        return button
      }),
    )
    otherColor.value = now.startsWith("#") ? now.slice(0, 7) : "#000000"
    seeColor(now)
    veil.hidden = palette.hidden = false
    swatch.setAttribute("aria-expanded", "true")
    // Under the swatch, else over it, else beside the card at the swatch's height, always inside the screen, and moved
    // back by any offset an ancestor adds.
    const at = swatch.getBoundingClientRect()
    const w = palette.offsetWidth,
      h = palette.offsetHeight
    const keepX = (x: number) => Math.max(8, Math.min(innerWidth - w - 8, x))
    const keepY = (y: number) => Math.max(8, Math.min(innerHeight - h - 8, y))
    let x = keepX(at.left - 8),
      y = at.bottom + 6
    if (y + h > innerHeight - 8) y = at.top - 6 - h
    if (y < 8) {
      const box = card.getBoundingClientRect()
      x = keepX(box.right + 6 + w <= innerWidth - 8 ? box.right + 6 : box.left - 6 - w)
      y = keepY(at.top + at.height / 2 - h / 2)
    }
    palette.style.left = `${x}px`
    palette.style.top = `${y}px`
    const off = palette.getBoundingClientRect()
    palette.style.left = `${2 * x - off.left}px`
    palette.style.top = `${2 * y - off.top}px`
    quiet = true
    ;(
      swatches.querySelector<HTMLElement>("[aria-pressed=true]") ??
      swatches.querySelector("button") ??
      otherColor
    ).focus()
    quiet = false
  }
  const chipOf = (e: Event) => (e.target instanceof HTMLElement && e.target.matches(".mv-chip") ? e.target : null)
  function previewChip(e: Event) {
    const chip = chipOf(e)
    if (!chip || !paletteOf) return
    seeColor(chip.dataset.color!, chip.dataset.name)
    if (!quiet) preview(paletteOf.prop, chip.dataset.color!)
  }
  function leaveChips() {
    if (!paletteOf) return
    restorePalette()
    seeColor(paletteOf.now)
  }
  swatches.addEventListener("pointerover", previewChip)
  swatches.addEventListener("pointerleave", leaveChips)
  swatches.addEventListener("focusin", previewChip)
  swatches.addEventListener("focusout", (e) => {
    if (!(e.relatedTarget instanceof Node && swatches.contains(e.relatedTarget))) leaveChips()
  })
  swatches.addEventListener("click", (e) => {
    const chip = chipOf(e)
    if (!chip || !paletteOf) return
    apply(paletteOf.prop, chip.dataset.color!)
    closePalette()
  })
  palette.addEventListener("keydown", (e) => {
    const chip = chipOf(e)
    const chips = [...swatches.children] as HTMLElement[]
    const i = chip ? chips.indexOf(chip) : -1
    const by = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -PALETTE_COLUMNS, ArrowDown: PALETTE_COLUMNS }[e.key]
    if (e.key === "Escape") closePalette()
    else if (by && i >= 0) chips[Math.max(0, Math.min(chips.length - 1, i + by))]!.focus()
    else return
    e.preventDefault()
    e.stopPropagation()
  })
  palette.addEventListener("focusout", (e) => {
    if (e.relatedTarget instanceof Node && !palette.contains(e.relatedTarget)) closePalette()
  })
  veil.addEventListener("pointerdown", (e) => {
    e.preventDefault()
    closePalette()
  })
  otherColor.addEventListener("input", () => paletteOf && preview(paletteOf.prop, otherColor.value))
  otherColor.addEventListener("change", () => {
    if (gesture?.prop === paletteOf?.prop) endGesture(true)
    closePalette()
  })

  for (const [title, fields] of Object.entries(FIELDS)) {
    const section = panelBody.appendChild(tag("section"))
    section.append(Object.assign(tag("h3"), { textContent: title }))
    const grid = section.appendChild(tag("div", "mv-grid"))
    sections.push(section)
    for (const field of fields) {
      const { prop, kind } = field
      const name = field.name ?? field.label
      const row = grid.appendChild(tag("div", "mv-field", { title: name }))
      if (field.wide) row.dataset.wide = ""
      const control: Control = { row, when: field.when, read: () => () => {} }
      controls.push(control)
      if (kind === "num") {
        const box = fieldBox(row, field)
        const input = box.appendChild(textInput(field, prop, name))
        if (box.firstChild !== input) scrub(box.firstChild as HTMLElement, input, field)
        control.read = (styles) => {
          const value = common(styles, prop)
          return () => fillInput(input, value)
        }
      } else if (kind === "color") {
        const box = fieldBox(row, field)
        const swatch = tag("input", "mv-swatch", {
          type: "color",
          "aria-label": `${name} picker`,
          "aria-haspopup": "dialog",
          "aria-expanded": "false",
        })
        const input = textInput(field, prop, name)
        box.append(swatch, input)
        // The swatch opens the page's palette in place of the browser's picker, which the palette still offers.
        swatch.addEventListener("click", (e) => {
          e.preventDefault()
          if (paletteOf?.swatch === swatch) closePalette()
          else openPalette(swatch, prop, name, input.dataset.shown ?? "")
        })
        swatch.addEventListener("input", () => preview(prop, swatch.value))
        for (const type of ["change", "blur"])
          swatch.addEventListener(type, () => gesture?.prop === prop && endGesture(true))
        control.read = (styles) => {
          const value = common(styles, prop)
          return () => {
            fillInput(input, value)
            const color = value?.startsWith("#") ? value.slice(0, 7) : "#000000"
            if (swatch.value !== color) swatch.value = color
            const clear = !value || value === "transparent"
            if (swatch.hasAttribute("data-clear") !== clear) swatch.toggleAttribute("data-clear", clear)
          }
        }
      } else if (kind === "seg" || kind === "pick") {
        const box =
          kind === "seg"
            ? row.appendChild(tag("div", "mv-seg", { role: "group", "aria-label": name }))
            : fieldBox(row, field).appendChild(tag("select", "mv-input", { "aria-label": name }))
        if (box instanceof HTMLSelectElement) {
          box.after(
            Object.assign(tag("span", "mv-chev", { "aria-hidden": "true" }), {
              innerHTML: icon('<path d="m7 10 5 5 5-5"/>'),
            }),
          )
          box.addEventListener("change", () => apply(prop, box.value))
        } else
          box.addEventListener("click", (e) => {
            const button = e.target instanceof Element ? e.target.closest("button") : null
            if (button?.getAttribute("aria-pressed") === "false") apply(prop, button.value)
          })
        control.read = (styles, els) => {
          const value = common(styles, prop)
          const options = choices(field, els, value)
          return () => {
            if (box.dataset.options !== options.join()) {
              box.dataset.options = options.join()
              box.replaceChildren(
                ...(kind === "pick"
                  ? [
                      Object.assign(tag("option", "", { disabled: "", hidden: "" }), {
                        value: "",
                        textContent: "Mixed",
                      }),
                    ]
                  : []),
                ...options.map((option) => {
                  if (kind === "pick")
                    return Object.assign(tag("option"), {
                      value: option,
                      textContent: (prop === "font-weight" && WEIGHTS[+option / 100 - 1]) || option,
                    })
                  const button = Object.assign(tag("button", "", { title: option }), {
                    type: "button",
                    value: option,
                    textContent: option,
                  })
                  if (SEG_GLYPHS[option]) {
                    button.className = "mv-iconic"
                    button.insertAdjacentHTML("afterbegin", icon(SEG_GLYPHS[option]))
                  }
                  return button
                }),
              )
            }
            if (box instanceof HTMLSelectElement) {
              if (box.value !== (value ?? "")) box.value = value ?? ""
            } else
              for (const button of box.children) {
                const on = String(button.textContent === value)
                if (button.getAttribute("aria-pressed") !== on) button.setAttribute("aria-pressed", on)
              }
          }
        }
      }
    }
  }

  // What the panel shows: it reads the page again only when the selection or the page changes.
  let panelFor: { els: Element[]; rev: number } | null = null
  function fillPanel() {
    if (!panelOn) return
    if (styleButton.getAttribute("aria-expanded") !== String(panelOpen))
      styleButton.setAttribute("aria-expanded", String(panelOpen))
    if (panel.hidden !== (!active || !panelOpen || !selected)) panel.hidden = !panel.hidden
    card.toggleAttribute("data-open", !panel.hidden)
    if (card.hidden && !panel.hidden) card.hidden = false
    if (panel.hidden) return void (panelFor = null)
    const els = targets()
    if (panelFor?.rev === rev && panelFor.els.length === els.length && panelFor.els.every((el, i) => el === els[i]))
      return
    panelFor = { els, rev }
    const styles = els.map((el) => getComputedStyle(el))
    const fits = new Map<(el: Element) => boolean, boolean>()
    const writes = controls.map(({ when, read }) => {
      if (when && !fits.has(when)) fits.set(when, els.every(when))
      return els.length && (!when || fits.get(when)) ? read(styles, els) : null
    })
    const show = (el: HTMLElement, on: boolean) => {
      if (el.hidden === on) el.hidden = !on
    }
    const name = !selected ? "" : peers.length ? `${els.length} elements` : nameOf(selected)
    if (card.getAttribute("aria-label") !== name) card.setAttribute("aria-label", name)
    for (const [i, { row }] of controls.entries()) {
      show(row, !!writes[i])
      writes[i]?.()
    }
    for (const section of sections) show(section, !!section.querySelector(".mv-field:not([hidden])"))
    redraw()
  }
  function togglePanel() {
    endGesture(true)
    panelOpen = !panelOpen
    fillPanel()
    redraw()
  }
  /** Folds the panel from inside it, and gives the focus back to the button that opens it. */
  function foldPanel() {
    togglePanel()
    if (!bar.hidden) styleButton.focus()
  }
  // The move tab: its visible height, and how far its edge tucks beneath the card.
  const TAB = 22,
    TUCK = 9
  function placeJs(p: Float64Array, out: Float64Array) {
    const rLeft = p[0]!,
      rTop = p[1]!,
      rRight = p[2]!,
      rBottom = p[3]!
    const vw = p[4]!,
      vh = p[5]!
    const closedW = p[6]!,
      closedH = p[7]!
    const openW = p[8]!,
      openH = p[9]!
    const rowW = p[10]!,
      rowH = p[11]!
    const navW = p[12]!,
      navH = p[13]!
    const pinnedX = p[14]!,
      pinnedY = p[15]!
    const flags = p[16]! | 0
    const prevMode = Math.min(5, p[17]! | 0)
    const barEdgePad = p[18]!,
      barSpan = p[19]!
    const open = (flags & 1) !== 0
    const full = (flags & 2) !== 0
    const barHidden = (flags & 4) !== 0
    const isPinned = (flags & 8) !== 0
    const hasPrev = (flags & 16) !== 0
    const prevAbove = (flags & 32) !== 0
    const room = vh - 16 - TAB
    const sizeW = full ? openW : closedW
    const sizeH = full ? openH : closedH
    const w = sizeW,
      h = Math.min(sizeH, room)
    let x: number,
      y: number,
      tall: number,
      up = false,
      left = false,
      hasDir = false,
      dirAbove = false,
      dirMode = 0
    if (isPinned) {
      x = Math.max(8, Math.min(vw - w - 8, pinnedX))
      y = Math.max(8, Math.min(vh - h - 8 - TAB, pinnedY))
      tall = h
    } else {
      const keepX = (kx: number) => Math.max(8, Math.min(vw - rowW - 8, kx))
      const keepY = (ky: number) => Math.max(8, Math.min(vh - rowH - 8, ky))
      const gap = 4 + TAB
      const s0x = keepX(rLeft),
        s0y = keepY(rTop - gap - rowH)
      const s1x = keepX(rLeft),
        s1y = keepY(rBottom + gap)
      const s2x = keepX(rRight + 8),
        s2y = keepY(rTop)
      const s3x = keepX(rLeft - 8 - rowW),
        s3y = keepY(rTop)
      const cover = (sx: number, sy: number) =>
        Math.max(0, Math.min(sx + rowW, rRight) - Math.max(sx, rLeft)) *
        Math.max(0, Math.min(sy + rowH, rBottom) - Math.max(sy, rTop))
      let rx = s0x,
        ry = s0y,
        bestCover = cover(s0x, s0y)
      const c1 = cover(s1x, s1y)
      if (c1 < bestCover) {
        bestCover = c1
        rx = s1x
        ry = s1y
      }
      const c2 = cover(s2x, s2y)
      if (c2 < bestCover) {
        bestCover = c2
        rx = s2x
        ry = s2y
      }
      if (cover(s3x, s3y) < bestCover) {
        rx = s3x
        ry = s3y
      }
      if (!open) {
        x = rx
        y = ry
        tall = h
      } else {
        const above = ry + rowH <= rTop + 1
        const roomUp = ry + rowH - 8,
          roomDown = vh - 8 - TAB - ry
        const need = Math.min(h, 120)
        const fits = (mode: number) =>
          mode === 0
            ? roomUp >= h && sizeH <= room
            : mode === 1
              ? roomDown >= h && sizeH <= room
              : mode === 2
                ? rRight + 8 + w <= vw - 8
                : mode === 3
                  ? rLeft - 8 - w >= 8
                  : mode === 4
                    ? roomUp >= need
                    : roomDown >= need
        let mode: number
        if (hasPrev && prevAbove === above && fits(prevMode)) mode = prevMode
        else {
          const order = above ? [0, 2, 3, 1, 4, 5] : [1, 2, 3, 0, 5, 4]
          mode = order.find(fits) ?? (roomUp > roomDown ? 4 : 5)
        }
        hasDir = true
        dirAbove = above
        dirMode = mode
        left = mode === 3 || (mode !== 2 && rx + w > vw - 8)
        if (mode === 2 || mode === 3) {
          x = mode === 2 ? rRight + 8 : rLeft - 8 - w
          y = Math.max(8, Math.min(vh - 8 - TAB - h, rTop))
          tall = h
        } else {
          up = mode === 0 || mode === 4
          tall = Math.min(h, up ? roomUp : roomDown)
          x = Math.max(8, left ? rx + rowW - w : rx)
          y = up ? ry + rowH - tall : ry
        }
      }
    }
    const cx = full && left ? x + w - closedW : x
    const cy = full && up ? y + tall - closedH : y
    const cw = full ? closedW : w
    const ch = full ? closedH : tall
    const maxH = !full && tall < h ? tall : room
    const mid =
      !barHidden && barEdgePad >= 0
        ? left && !full
          ? cx + cw - barEdgePad - barSpan / 2
          : cx + barEdgePad + barSpan / 2
        : cx + cw / 2
    const ax = Math.max(0, Math.min(vw - navW, mid - navW / 2))
    const belowY = cy + ch - TUCK,
      aboveY = cy - TAB
    const inView = (sy: number) => sy >= 0 && sy + navH <= vh
    const rowOnTop = open ? !up : cy + ch / 2 > (rTop + rBottom) / 2
    const hangTop = rowOnTop ? inView(aboveY) || !inView(belowY) : !inView(belowY) && inView(aboveY)
    const ny = hangTop ? aboveY : belowY
    out[0] = cx
    out[1] = cy
    out[2] = maxH
    out[3] = ax
    out[4] = ny
    out[5] = (up ? 1 : 0) | (left ? 2 : 0) | (hangTop ? 4 : 0) | (hasDir ? 8 : 0) | (dirAbove ? 16 : 0)
    out[6] = dirMode
  }
  panel.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !(e.target instanceof HTMLInputElement)) foldPanel()
  })
  panel.addEventListener(
    "wheel",
    (e) => {
      if (panelBody.scrollHeight <= panelBody.clientHeight) e.preventDefault()
    },
    { passive: false },
  )
  // Nothing done in the card or the palette over it reaches the page's own handlers.
  for (const type of [
    "pointerdown",
    "pointerup",
    "mousedown",
    "mouseup",
    "click",
    "dblclick",
    "contextmenu",
    "keydown",
    "keyup",
    "keypress",
    "beforeinput",
    "input",
    "change",
    "paste",
    "wheel",
  ])
    for (const box of [card, nav, palette, veil]) box.addEventListener(type, (e) => e.stopPropagation())

  // The card moves by its empty area, as a window does, and not by a button or a field.
  card.addEventListener(
    "pointerdown",
    (e) => {
      const at = e.target instanceof Element ? e.target : null
      if (e.button !== 0 || isSheet() || !at || at.closest("button,input,select,label,.mv-in,.mv-seg")) return
      e.preventDefault()
      e.stopPropagation()
      const r = card.getBoundingClientRect()
      const dx = e.clientX - r.left,
        dy = e.clientY - r.top
      card.setPointerCapture(e.pointerId)
      card.dataset.moving = ""
      const move = (m: PointerEvent) => {
        pinned = [m.clientX - dx, m.clientY - dy]
        redraw()
      }
      const end = () => {
        delete card.dataset.moving
        card.removeEventListener("pointermove", move)
        card.removeEventListener("pointerup", end)
        card.removeEventListener("pointercancel", end)
      }
      card.addEventListener("pointermove", move)
      card.addEventListener("pointerup", end)
      card.addEventListener("pointercancel", end)
    },
    true,
  )
  const barButtons = [
    ...bar.querySelectorAll<HTMLButtonElement>("[data-do]"),
    ...nav.querySelectorAll<HTMLButtonElement>("[data-do]"),
  ]
  const textButton = bar.querySelector<HTMLButtonElement>("[data-do=text]")!
  // What the bar last showed, so that it is written again only when that changes.
  let barShown: typeof barFor = null
  const sizes = new Map<string, [number, number]>()
  const openSizes = new Map<number, [number, number]>()
  let chrome: {
    navW: number
    navH: number
    closedW: number
    closedH: number
    barH: number
    barSpan: number
    barEdgePad: number
  } | null = null
  const fxCls: string[] = []
  const fxStyle: string[] = []
  const fxText: string[] = []
  let fxShown = 0
  let lastCardCss = ""
  let lastNavCss = ""
  let lastCardUp: boolean | null = null
  let lastCardLeft: boolean | null = null
  let lastNavTop: boolean | null = null
  const isFlow = (el: Element) => env.isPage(el) && shown(el) && !outOfFlow(el)
  const nextFlow = (n: Element | null) => {
    while (n && !isFlow(n)) n = n.nextElementSibling
    return n
  }
  const sizeOf = (el: HTMLElement, key: string, idx: number) => {
    let s = sizes.get(key)
    if (!s) {
      // Measured where nothing squeezes it, so a bar last drawn at the right edge isn't measured narrower.
      el.style.cssText = ""
      fxStyle[idx] = ""
      s = [el.offsetWidth, el.offsetHeight]
      if (s[0] && s[1]) sizes.set(key, s)
    }
    return s
  }
  const qBoxes: [string, number, number, number, number][] = []
  const qTags: [string, number, number, string?][] = []
  function drawBox(className: string, left: number, top: number, width: number, height: number) {
    qBoxes.push([className, left, top, width, height])
  }
  function drawTag(text: string, x: number, y: number, className?: string) {
    qTags.push([text, x, y, className])
  }
  const outline = (el: Element, className: string) => {
    const r = el.getBoundingClientRect()
    drawBox(className, r.left, r.top, r.width, r.height)
    return r
  }
  function draw() {
    frame = 0
    if (hovered && !hovered.isConnected) hovered = null
    if (selected && (!selected.isConnected || removed.has(selected))) selected = null
    peers = selected ? peers.filter((el) => el.isConnected && !removed.has(el)) : []
    if (!active) {
      card.hidden = nav.hidden = true
      fx.replaceChildren()
      fxCls.length = fxStyle.length = fxText.length = 0
      fxShown = 0
      sizes.clear()
      openSizes.clear()
      chrome = null
      lastCardCss = lastNavCss = ""
      lastCardUp = lastCardLeft = lastNavTop = null
      return
    }
    qBoxes.length = qTags.length = 0
    const flush = () => {
      const kids = fx.children
      let i = 0
      const slot = (cls: string) => {
        const idx = i++
        let el = kids[idx] as HTMLElement | undefined
        if (!el) {
          el = fx.appendChild(make("div", cls))
          fxCls[idx] = cls
          fxStyle[idx] = ""
          fxText[idx] = ""
        } else if (fxCls[idx] !== cls) el.className = fxCls[idx] = cls
        return [el, idx] as const
      }
      for (const [cls, left, top, w, h] of qBoxes) {
        const [el, idx] = slot(cls)
        if (fxText[idx] !== "") {
          if (el.firstChild) el.textContent = ""
          fxText[idx] = ""
        }
        const css = `left:${left}px;top:${top}px;width:${w > 0 ? w : 0}px;height:${h > 0 ? h : 0}px`
        if (fxStyle[idx] !== css) el.style.cssText = fxStyle[idx] = css
      }
      for (const [text, x, y, cls = "mv-tag"] of qTags) {
        const [el, idx] = slot(cls)
        if (fxText[idx] !== text) el.textContent = fxText[idx] = text
        const [tw, th] = sizeOf(el, `t${text.replace(/\d/g, "0")}`, idx)
        const css = `left:${Math.max(2, Math.min(innerWidth - tw - 2, x))}px;top:${Math.max(2, Math.min(innerHeight - th - 2, y))}px`
        if (fxStyle[idx] !== css) el.style.cssText = fxStyle[idx] = css
      }
      for (let j = i; j < fxShown; j++) {
        ;(kids[j] as HTMLElement).style.display = "none"
        fxStyle[j] = "display:none"
      }
      fxShown = i
      const row = !selected || !!drag || !!marquee || peers.length > 0
      if (bar.hidden !== row) bar.hidden = row
      // While the bar is away, an open panel stays where it was.
      if (card.hidden !== (row && panel.hidden)) card.hidden = !card.hidden
      if (nav.hidden !== (row || card.hidden)) nav.hidden = !nav.hidden
    }
    if (marquee) {
      const { box, hits, candidates } = marquee
      drawBox("mv-marquee", box.x, box.y, box.width, box.height)
      for (const idx of hits) {
        const r = candidates[idx]!.rect
        drawBox("mv-sel", r.left, r.top, r.width, r.height)
      }
      return flush()
    }
    for (const el of drag ? dragPeers : peers) outline(el, "mv-sel")
    if (editing) {
      // The card stays by the words with its bar, clear of them and of the formatting strip.
      const r = outline(editing.el, "mv-editing")
      const size = cardSize(true)
      const strip = editing.place()
      showBar(editing.el)
      flush()
      const top = Math.min(r.top, strip.top),
        left = Math.min(r.left, strip.left)
      return placeCard(
        new DOMRect(left, top, Math.max(r.right, strip.right) - left, Math.max(r.bottom, strip.bottom) - top),
        size,
      )
    }
    if (drag) {
      drawBox("mv-origin", drag.origin.x - scrollX, drag.origin.y - scrollY, drag.origin.w, drag.origin.h)
      if (drag.free) {
        const rLeft = drag.origin.x - scrollX + drag.dx
        const rBottom = drag.origin.y - scrollY + drag.dy + drag.origin.h
        const total = shifts.get(drag.el)
        const dx = (total?.dx ?? 0) + drag.dx,
          dy = (total?.dy ?? 0) + drag.dy
        for (const guide of drag.guides) {
          const upright = /^(left|center|right)$/.test(guide.edge)
          if (guide.toRect)
            drawBox(
              "mv-snap",
              guide.toRect[0],
              guide.toRect[1],
              guide.toRect[2] - guide.toRect[0],
              guide.toRect[3] - guide.toRect[1],
            )
          else outline(guide.to, "mv-snap")
          if (upright)
            drawBox("mv-guide", guide.at - scrollX, guide.from - scrollY - 8, 1, guide.till - guide.from + 16)
          else drawBox("mv-guide", guide.from - scrollX - 8, guide.at - scrollY, guide.till - guide.from + 16, 1)
        }
        drawTag(`${dx < 0 ? "←" : "→"} ${Math.abs(dx)}  ${dy < 0 ? "↑" : "↓"} ${Math.abs(dy)}`, rLeft, rBottom + 6)
      } else if (drag.slot) {
        const { line, parent, parentRect } = drag.slot
        if (parent !== drag.el.parentElement) {
          const r = parentRect ?? parent.getBoundingClientRect()
          drawBox("mv-into", r.left, r.top, r.width, r.height)
          drawTag(`into ${nameOf(parent)}`, r.left, r.top - 22)
        }
        drawBox("mv-line", line.x, line.y, line.w, line.h)
      }
      return flush()
    }
    if (hovered && hovered !== selected && !peers.includes(hovered)) {
      const r = outline(hovered, "mv-hover")
      drawTag(nameOf(hovered), r.left, r.top - 20 < 2 ? r.top + 2 : r.top - 20)
    }
    if (glides.size) redraw()
    if (!selected) {
      pinned = null
      return flush()
    }
    const r = glides.size ? outline(selected, "mv-sel") : selectedRect(selected)
    if (!glides.size) drawBox("mv-sel", r.left, r.top, r.width, r.height)
    if (peers.length) {
      drawTag(String(peers.length + 1), r.left, r.top - 22)
      const size = cardSize(false)
      flush()
      return placeCard(r, size)
    }
    drawCanvas(r)
    // Every read comes before the first write, so that the frame lays out once.
    const size = cardSize(true)
    showBar(selected)
    flush()
    placeCard(r, size)
  }
  /** Writes what the bar shows for `el`, when that changed: its name, the buttons it can use, and the edit button. */
  function showBar(el: Element) {
    const info = barOf(el)
    if (barShown?.name !== info.name) card.setAttribute("aria-label", info.name)
    const writing = String(!!editing)
    if (textButton.getAttribute("aria-pressed") !== writing) textButton.setAttribute("aria-pressed", writing)
    if (barShown === info) return
    barShown = info
    for (const button of barButtons) {
      const off = !info.able[button.dataset.do!]
      if (button.disabled !== off) button.disabled = off
    }
    const axis = info.across ? "x" : "y"
    if (nav.dataset.axis !== axis) nav.dataset.axis = axis
  }
  // Where the user dragged the card. It stays there, inside the viewport, until nothing is selected.
  let pinned: [number, number] | null = null
  /** The card's size with nothing cut, read before the frame writes, or null when the frame changes what it shows. */
  function cardSize(withBar: boolean): [number, number] | null {
    if (card.hidden || bar.hidden === withBar || isSheet()) return null
    if (panel.hidden && withBar && chrome) return [chrome.closedW, chrome.closedH]
    // A max-height from a smaller room last frame may have cut the panel.
    return [card.offsetWidth, card.offsetHeight - panelBody.clientHeight + panelBody.scrollHeight]
  }
  const isSheet = () => innerWidth < 640 && !panel.hidden
  // True while the panel is opened and folded again only to measure it, so that no frame is asked for.
  let probing = false
  let openFor: { els: Element[]; rev: number; size: [number, number] } | null = null
  /** The card's size with the style panel open: cached by which field groups are visible for this selection. */
  function openSize(): [number, number] {
    const els = targets()
    if (openFor?.rev === rev && openFor.els.length === els.length && openFor.els.every((el, i) => el === els[i]))
      return openFor.size
    let flex = true,
      laid = true,
      word = true
    for (const el of els) {
      const display = getComputedStyle(el).display
      if (!display.includes("flex")) flex = false
      if (!display.includes("flex") && !display.includes("grid")) laid = false
      if (word && !worded(el)) word = false
    }
    const key = (flex ? 1 : 0) | (laid ? 2 : 0) | (word ? 4 : 0) | (bar.hidden ? 8 : 0)
    const cached = openSizes.get(key)
    if (cached) {
      openFor = { els, rev, size: cached }
      return cached
    }
    probing = true
    panelOpen = true
    fillPanel()
    card.style.cssText = ""
    lastCardCss = ""
    const size: [number, number] = [
      card.offsetWidth,
      card.offsetHeight - panelBody.clientHeight + panelBody.scrollHeight,
    ]
    panelOpen = false
    fillPanel()
    probing = false
    openSizes.set(key, size)
    openFor = { els, rev, size }
    return size
  }
  // Where the open panel goes: up or down from its row, or beside the selection. Chosen when it opens, kept while it fits whole.
  let openDir: { mode: number; above: boolean; el: Element | null } | null = null
  function placeCard(r: DOMRect, size: [number, number] | null) {
    if (card.hidden) return
    // Closed, the card is placed for the open panel, so that opening Style grows it in place and moves nothing.
    const full = panelOn && panel.hidden && !pinned && !bar.hidden && innerWidth >= 640 ? openSize() : null
    if (isSheet()) {
      card.style.cssText = ""
      lastCardCss = ""
      const top = card.getBoundingClientRect().top
      if (lastNavTop !== true) nav.toggleAttribute("data-top", (lastNavTop = true))
      const navCss = `left:8px;top:${Math.max(0, top - TAB)}px`
      if (lastNavCss !== navCss) nav.style.cssText = lastNavCss = navCss
      return
    }
    if (!chrome && !bar.hidden) {
      if (!size && panel.hidden) {
        card.style.cssText = ""
        lastCardCss = ""
      }
      const navW = nav.offsetWidth,
        navH = nav.offsetHeight,
        barH = bar.offsetHeight
      const first = bar.firstElementChild?.getBoundingClientRect(),
        last = bar.lastElementChild?.getBoundingClientRect()
      const cardRect = card.getBoundingClientRect()
      const closedW = panel.hidden ? card.offsetWidth : 0,
        closedH = panel.hidden ? card.offsetHeight : 0
      if (navW && navH && first && last) {
        const barSpan = last.right - first.left
        const barEdgePad = card.hasAttribute("data-left") ? cardRect.right - last.right : first.left - cardRect.left
        if (closedW && closedH) chrome = { navW, navH, closedW, closedH, barH, barSpan, barEdgePad }
        if (!size && closedW && closedH) size = [closedW, closedH]
      }
    }
    if (!size) {
      if (panel.hidden && !bar.hidden && chrome) size = [chrome.closedW, chrome.closedH]
      else {
        // Shown this frame: measured where nothing squeezes it.
        card.style.cssText = ""
        lastCardCss = ""
        size = [card.offsetWidth, card.offsetHeight - panelBody.clientHeight + panelBody.scrollHeight]
      }
    }
    let navW: number, navH: number, barH: number, barSpan: number, barEdgePad: number
    if (chrome) {
      ;({ navW, navH, barH, barSpan, barEdgePad } = chrome)
    } else {
      navW = nav.offsetWidth
      navH = nav.offsetHeight
      barH = bar.hidden ? 0 : bar.offsetHeight
      const first = bar.firstElementChild?.getBoundingClientRect(),
        last = bar.lastElementChild?.getBoundingClientRect()
      const cardRect = first && last ? card.getBoundingClientRect() : null
      barSpan = first && last ? last.right - first.left : 0
      barEdgePad =
        first && last && cardRect
          ? card.hasAttribute("data-left")
            ? cardRect.right - last.right
            : first.left - cardRect.left
          : -1
    }
    const open = !panel.hidden || !!full
    const [closedW, closedH] = size
    const openW = full ? full[0] : closedW
    const openH = full ? full[1] : closedH
    const rowH = bar.hidden ? 0 : barH + 2
    const rowW = open && !bar.hidden && barEdgePad >= 0 ? barSpan + 10 : openW
    const hasPrev = !!openDir && openDir.el === selected
    placeIn[0] = r.left
    placeIn[1] = r.top
    placeIn[2] = r.right
    placeIn[3] = r.bottom
    placeIn[4] = innerWidth
    placeIn[5] = innerHeight
    placeIn[6] = closedW
    placeIn[7] = closedH
    placeIn[8] = openW
    placeIn[9] = openH
    placeIn[10] = rowW
    placeIn[11] = rowH
    placeIn[12] = navW
    placeIn[13] = navH
    placeIn[14] = pinned ? pinned[0] : 0
    placeIn[15] = pinned ? pinned[1] : 0
    placeIn[16] =
      (open ? 1 : 0) |
      (full ? 2 : 0) |
      (bar.hidden ? 4 : 0) |
      (pinned ? 8 : 0) |
      (hasPrev ? 16 : 0) |
      (hasPrev && openDir!.above ? 32 : 0)
    placeIn[17] = hasPrev ? openDir!.mode : 0
    placeIn[18] = barEdgePad
    placeIn[19] = barSpan

    if (engine) engine.place(placeIn, placeOut)
    else placeJs(placeIn, placeOut)

    const cx = placeOut[0]!,
      cy = placeOut[1]!,
      maxH = placeOut[2]!,
      nx = placeOut[3]!,
      ny = placeOut[4]!,
      outFlags = placeOut[5]! | 0,
      dirMode = placeOut[6]! | 0
    const up = (outFlags & 1) !== 0
    const left = (outFlags & 2) !== 0
    const hangTop = (outFlags & 4) !== 0
    openDir = outFlags & 8 ? { above: (outFlags & 16) !== 0, el: selected, mode: dirMode } : null

    if (lastCardUp !== up) card.toggleAttribute("data-up", (lastCardUp = up))
    if (lastCardLeft !== left) card.toggleAttribute("data-left", (lastCardLeft = left))
    const cardCss = `left:${cx}px;top:${cy}px;max-height:${maxH}px`
    if (lastCardCss !== cardCss) card.style.cssText = lastCardCss = cardCss
    if (lastNavTop !== hangTop) nav.toggleAttribute("data-top", (lastNavTop = hangTop))
    const navCss = `left:${nx}px;top:${ny}px`
    if (lastNavCss !== navCss) nav.style.cssText = lastNavCss = navCss
  }
  // What the bar shows for the selection: read again only when the selection or the page changes.
  let barFor: {
    el: Element
    rev: number
    name: string
    across: boolean
    able: Record<string, boolean>
  } | null = null
  function barOf(el: Element) {
    if (barFor?.el === el && barFor.rev === rev && !glides.size) return barFor
    const parent = el.parentElement
    const first = nextFlow(parent?.firstElementChild ?? null)
    const second = first && nextFlow(first.nextElementSibling)
    const inFlow = !!second && (el === first || el === second || isFlow(el))
    barFor = {
      el,
      rev,
      name: nameOf(el),
      across: !!second && Math.abs(first.getBoundingClientRect().top - second.getBoundingClientRect().top) < 4,
      able: {
        parent: movable(parent),
        child: !!child(el),
        earlier: inFlow && el !== first,
        later: inFlow && (el === first || !!nextFlow(el.nextElementSibling)),
        text: editable(el),
        duplicate: true,
        style: true,
        remove: true,
      },
    }
    return barFor
  }

  // On the canvas: eight resize handles on the selection, and its padding and margin as zones a drag edits. They
  // write inline px through the style record, as the panel does, and one drag is one undo step.
  type Side = 0 | 1 | 2 | 3 // top, right, bottom, left, as CSS lists them
  type Zone = { kind: "size"; dir: string } | { kind: "padding" | "margin"; side: Side }
  const HANDLE = 8
  const GRAB = 6
  const CURSOR: Record<string, string> = {
    n: "ns",
    s: "ns",
    e: "ew",
    w: "ew",
    ne: "nesw",
    sw: "nesw",
    nw: "nwse",
    se: "nwse",
  }
  // The selection's box model in px, read again only when the selection or the page changes.
  type Edges = {
    el: Element
    rev: number
    sized: boolean
    content: boolean
    pad: number[]
    border: number[]
    margin: number[]
    packed: Float64Array
    reachTop: number
    reachRight: number
    reachBottom: number
    reachLeft: number
  }
  const DIRS = ["nw", "ne", "se", "sw", "n", "e", "s", "w"] as const
  const SX = [-1, 1, 1, -1, 0, 1, 0, -1]
  const SY = [-1, -1, 1, 1, -1, 0, 1, 0]
  let edgesFor: Edges | null = null
  let zone: Zone | null = null
  let canvas: {
    zone: Zone
    el: Element
    before: string | null
    props: Set<string>
    live: boolean
    x0: number
    y0: number
    x: number
    y: number
    w0: number
    h0: number
    shift: boolean
    alt: boolean
    edges: Edges
    size: [number, number]
  } | null = null
  function edgesOf(el: Element) {
    if (edgesFor?.el === el && edgesFor.rev === rev) return edgesFor
    const style = getComputedStyle(el)
    const four = (name: string, suffix = "") =>
      SIDES.map((side) => parseFloat(style.getPropertyValue(`${name}-${side}${suffix}`)) || 0)
    const pad = four("padding")
    const border = four("border", "-width")
    const margin = four("margin").map((n) => Math.max(0, n))
    const packed = new Float64Array(12)
    packed[0] = pad[0]!
    packed[1] = pad[1]!
    packed[2] = pad[2]!
    packed[3] = pad[3]!
    packed[4] = border[0]!
    packed[5] = border[1]!
    packed[6] = border[2]!
    packed[7] = border[3]!
    packed[8] = margin[0]!
    packed[9] = margin[1]!
    packed[10] = margin[2]!
    packed[11] = margin[3]!
    const minReach = Math.max(GRAB, HANDLE / 2 + 1)
    edgesFor = {
      el,
      rev,
      // Width and height do nothing on an inline box, so it gets no handles.
      sized: REPLACED.test(el.tagName) || style.display !== "inline",
      content: style.boxSizing !== "border-box",
      pad,
      border,
      margin,
      packed,
      reachTop: Math.max(margin[0]!, minReach),
      reachRight: Math.max(margin[1]!, minReach),
      reachBottom: Math.max(margin[2]!, minReach),
      reachLeft: Math.max(margin[3]!, minReach),
    }
    return edgesFor
  }
  /** The sides a spacing drag edits: all four with Shift, just this one with Alt, else the equal ones as of `band`. */
  function linkedSides(band: number[], side: Side, shift = false, alt = false) {
    if (shift || (!alt && band.every((n) => n === band[0]))) return [0, 1, 2, 3]
    return alt || band[side] !== band[(side + 2) % 4] ? [side] : [side, (side + 2) % 4]
  }
  const canvasOn = () => !!selected && !peers.length && !editing && !drag && !marquee && !gesture
  function handlesOf(r: DOMRect) {
    const cx = r.left + r.width / 2,
      cy = r.top + r.height / 2
    return [
      ["nw", r.left, r.top],
      ["ne", r.right, r.top],
      ["se", r.right, r.bottom],
      ["sw", r.left, r.bottom],
      ["n", cx, r.top],
      ["e", r.right, cy],
      ["s", cx, r.bottom],
      ["w", r.left, cy],
    ] as const
  }
  function zoneJs(
    left: number,
    top: number,
    right: number,
    bottom: number,
    x: number,
    y: number,
    sized: boolean,
    handleReach: number,
    grab: number,
    edges: Float64Array,
  ) {
    if (sized) {
      const cx = left + (right - left) / 2,
        cy = top + (bottom - top) / 2
      const hx = [left, right, right, left, cx, right, cx, left]
      const hy = [top, top, bottom, bottom, top, cy, bottom, cy]
      for (let dir = 0; dir < 8; dir++)
        if (Math.abs(x - hx[dir]!) <= handleReach && Math.abs(y - hy[dir]!) <= handleReach) return (1 << 4) | dir
    }
    const inside = x >= left && x <= right && y >= top && y <= bottom
    const d0 = inside ? y - top - edges[4]! : x >= left && x <= right ? top - y : -1
    const d1 = inside ? right - edges[5]! - x : y >= top && y <= bottom ? x - right : -1
    const d2 = inside ? bottom - edges[6]! - y : x >= left && x <= right ? y - bottom : -1
    const d3 = inside ? x - left - edges[7]! : y >= top && y <= bottom ? left - x : -1
    const depths = [d0, d1, d2, d3]
    const bandOff = inside ? 0 : 8
    let bestSide = -1,
      bestD = 0
    for (let side = 0; side < 4; side++) {
      const d = depths[side]!
      if (d >= 0 && d <= Math.max(edges[bandOff + side]!, grab) && (bestSide < 0 || d < bestD)) {
        bestSide = side
        bestD = d
      }
    }
    return bestSide < 0 ? 0 : ((inside ? 2 : 3) << 4) | bestSide
  }
  function resizeJs(
    kind: number,
    index: number,
    dx: number,
    dy: number,
    w0: number,
    h0: number,
    flags: number,
    edges: Float64Array,
    out: Float64Array,
  ) {
    const shift = (flags & 1) !== 0
    const alt = (flags & 2) !== 0
    const content = (flags & 4) !== 0
    if (kind === 1) {
      const dir = Math.min(7, index)
      const sx = SX[dir]!,
        sy = SY[dir]!
      const by = alt ? 2 : 1
      let w = w0 + sx * dx * by,
        h = h0 + sy * dy * by
      if (shift && sx && sy && w0 && h0) {
        if (Math.abs(w / w0) > Math.abs(h / h0)) h = (w * h0) / w0
        else w = (h * w0) / h0
      }
      const extraW = content ? edges[1]! + edges[3]! + edges[5]! + edges[7]! : 0
      const extraH = content ? edges[0]! + edges[2]! + edges[4]! + edges[6]! : 0
      const cw = Math.max(1, Math.round(w - extraW))
      const ch = Math.max(1, Math.round(h - extraH))
      out[0] = (sx ? 1 : 0) | (sy ? 2 : 0)
      out[1] = cw
      out[2] = ch
      out[3] = sx ? cw + extraW : w0
      out[4] = sy ? ch + extraH : h0
      return
    }
    const side = Math.min(3, index)
    const bandOff = kind === 2 ? 0 : 8
    const b0 = edges[bandOff]!,
      b1 = edges[bandOff + 1]!,
      b2 = edges[bandOff + 2]!,
      b3 = edges[bandOff + 3]!
    const outDelta = (side === 0 || side === 3 ? -1 : 1) * (side % 2 ? dx : dy)
    const was = edges[bandOff + side]!
    const value = Math.max(0, Math.round(was + (kind === 2 ? -outDelta : outDelta)))
    out[0] =
      shift || (!alt && b1 === b0 && b2 === b0 && b3 === b0)
        ? 0b1111
        : alt || edges[bandOff + side]! !== edges[bandOff + ((side + 2) % 4)]!
          ? 1 << side
          : (1 << side) | (1 << ((side + 2) % 4))
    out[1] = value
    out[2] = out[3] = out[4] = 0
  }
  function zoneAt(x: number, y: number): Zone | null {
    if (!canvasOn()) return null
    const r = selectedRect(selected!)
    const e = edgesOf(selected!)
    if (
      x < r.left - e.reachLeft ||
      x > r.right + e.reachRight ||
      y < r.top - e.reachTop ||
      y > r.bottom + e.reachBottom
    )
      return null
    const hit = engine
      ? engine.zone(r.left, r.top, r.right, r.bottom, x, y, e.sized, HANDLE / 2 + 1, GRAB, e.packed)
      : zoneJs(r.left, r.top, r.right, r.bottom, x, y, e.sized, HANDLE / 2 + 1, GRAB, e.packed)
    if (!hit) return null
    const kind = hit >> 4
    const idx = hit & 15
    if (kind === 1) return { kind: "size", dir: DIRS[idx]! }
    return { kind: kind === 2 ? "padding" : "margin", side: idx as Side }
  }
  const sameZone = (a: Zone | null, b: Zone | null) =>
    a === b ||
    (!!a && !!b && a.kind === b.kind && (a.kind === "size" ? a.dir : a.side) === (b.kind === "size" ? b.dir : b.side))
  const cursorOf = (z: Zone) => `${z.kind === "size" ? CURSOR[z.dir] : z.side % 2 ? "ew" : "ns"}-resize`
  /** Over a handle or a spacing zone of the selection: shows it and returns true, so the page under it isn't hovered. */
  function hoverCanvas(x: number, y: number) {
    const at = selected && !peers.length ? zoneAt(x, y) : null
    if (!sameZone(at, zone)) {
      zone = at
      redraw()
    }
    if (!at) return false
    setCursor(cursorOf(at))
    if (hovered) {
      hovered = null
      redraw()
    }
    return true
  }
  /** A press on a handle or a zone arms a canvas drag, which starts once the pointer moves. */
  function armCanvas(x: number, y: number) {
    const at = zoneAt(x, y)
    if (!at) return false
    const el = selected!
    const r = selectedRect(el)
    canvas = {
      zone: at,
      el,
      before: el.getAttribute("style"),
      props: new Set(),
      live: false,
      x0: x,
      y0: y,
      x,
      y,
      w0: r.width,
      h0: r.height,
      shift: false,
      alt: false,
      edges: edgesOf(el),
      size: [r.width, r.height],
    }
    return true
  }
  function moveCanvas(x: number, y: number, e: { shiftKey: boolean; altKey: boolean }) {
    if (!canvas) return
    canvas.x = x
    canvas.y = y
    canvas.shift = e.shiftKey
    canvas.alt = e.altKey
    if (!canvas.live) {
      if (Math.hypot(x - canvas.x0, y - canvas.y0) <= 2) return
      canvas.live = true
      press = null
      hovered = null
    }
    const { zone: z, el, edges, w0, h0, shift, alt } = canvas
    const dx = x - canvas.x0,
      dy = y - canvas.y0
    const style = styleOf(el)
    const set = (prop: string, value: number) => {
      canvas!.props.add(prop)
      style.setProperty(prop, `${value}px`)
    }
    const kind = z.kind === "size" ? 1 : z.kind === "padding" ? 2 : 3
    const idx = z.kind === "size" ? DIRS.indexOf(z.dir as (typeof DIRS)[number]) : z.side
    const flags = (shift ? 1 : 0) | (alt ? 2 : 0) | (edges.content ? 4 : 0)
    if (engine) engine.resize(kind, idx, dx, dy, w0, h0, flags, edges.packed, resizeOut)
    else resizeJs(kind, idx, dx, dy, w0, h0, flags, edges.packed, resizeOut)
    const mask = resizeOut[0]! | 0
    if (z.kind === "size") {
      if (mask & 1) set("width", resizeOut[1]!)
      if (mask & 2) set("height", resizeOut[2]!)
      canvas.size = [resizeOut[3]!, resizeOut[4]!]
    } else {
      const value = resizeOut[1]!
      for (let s = 0; s < 4; s++) if (mask & (1 << s)) set(`${z.kind}-${SIDES[s]}`, value)
      edgesFor = null
    }
    setCursor(cursorOf(z))
    selRect = panelFor = null
    redraw()
  }
  function endCanvas(keep: boolean) {
    const was = canvas
    canvas = null
    if (!was?.live) return
    const { el, before, props } = was
    const after = el.getAttribute("style")
    if (after === before) return redraw()
    if (!keep) {
      setAttr(el, before)
      return changed()
    }
    const bases = styled.get(el) ?? styled.set(el, new Set()).get(el)!
    for (const prop of props) bases.add(baseOf(prop))
    recordStyle(el, before, after)
    env.say?.(`Changed ${[...props].join(", ")}`)
  }
  /** Ctrl or Cmd with Alt and an arrow resizes the selection by 1px, or 10px with Shift, as one undo step. */
  function resizeBy(dx: number, dy: number) {
    if (!canvasOn() || !edgesOf(selected!).sized) return
    const r = selected!.getBoundingClientRect()
    const dir = dx ? "e" : "s"
    const x = dx ? r.right : r.left + r.width / 2,
      y = dy ? r.bottom : r.top + r.height / 2
    if (!armCanvas(x, y)) return
    // The handle under (x, y) may be a corner on a tiny box: the arrow says which side grows.
    Object.assign(canvas!, { zone: { kind: "size", dir }, live: true })
    moveCanvas(x + dx, y + dy, { shiftKey: false, altKey: false })
    endCanvas(true)
  }
  /** What the canvas draws over the selection `r`: the spacing zone under the pointer, the handles and their tags. */
  function drawCanvas(r: DOMRect) {
    const live = canvas?.live ? canvas : null
    if (!live && !canvasOn()) return
    const edges = edgesOf(selected!)
    const z = live?.zone ?? zone
    if (z && z.kind !== "size") {
      const { pad, border, margin } = edges
      const band = z.kind === "padding" ? pad : margin
      const sides = linkedSides(
        z.kind === "padding" ? (live?.edges ?? edges).pad : (live?.edges ?? edges).margin,
        z.side,
        live?.shift,
        live?.alt,
      )
      // Padding sits inside the border, margin outside the border box.
      const [t, rt, b, l]: [number, number, number, number] =
        z.kind === "padding"
          ? [r.top + border[0]!, r.right - border[1]!, r.bottom - border[2]!, r.left + border[3]!]
          : [r.top, r.right, r.bottom, r.left]
      const o = z.kind === "padding" ? 1 : -1
      const cls = `mv-space mv-${z.kind}`
      for (const side of sides) {
        const n = Math.max(1, band[side]!)
        const box: [number, number, number, number] =
          side === 0
            ? [l, o > 0 ? t : t - n, rt - l, n]
            : side === 2
              ? [l, o > 0 ? b - n : b, rt - l, n]
              : side === 1
                ? [o > 0 ? rt - n : rt, t, n, b - t]
                : [o > 0 ? l : l - n, t, n, b - t]
        drawBox(`${cls} mv-${SIDES[side]}`, ...box)
        if (side === z.side)
          drawTag(
            String(Math.round(band[side]!)),
            box[0] + box[2] / 2 - 8,
            box[1] + box[3] / 2 - 9,
            `mv-tag mv-tag-${z.kind}`,
          )
      }
    }
    if (edges.sized)
      for (const [, hx, hy] of handlesOf(r)) drawBox("mv-handle", hx - HANDLE / 2, hy - HANDLE / 2, HANDLE, HANDLE)
    if (live?.zone.kind === "size")
      drawTag(
        `${Math.round(live.size[0])} × ${Math.round(live.size[1])}`,
        live.x + 14,
        live.y + 16,
        "mv-tag mv-tag-size",
      )
  }

  const redraw = () => {
    if (!frame && !probing) frame = requestAnimationFrame(draw)
  }
  function changed() {
    selRect = null
    redraw()
    fillPanel()
    env.onChange?.({
      rev,
      undo: done.length > 0,
      redo: undone.length > 0,
      changed: new Set(done.map((op) => op.el)).size,
      selected: selected && nameOf(selected),
    })
  }
  function select(el: Element | null, climb?: Element[]) {
    climbed = climb ?? []
    editing?.finish(true)
    peers = []
    selected = el
    glideLate()
    el?.scrollIntoView({ block: "nearest", inline: "nearest" })
    changed()
  }

  let dragPeers = new Set<Element>(),
    dragFloating = false,
    dragDx = 0,
    dragDy = 0,
    dragFaded = false
  function dragMember(el: Element) {
    return {
      el,
      attr: el.getAttribute("style"),
      base: translateOf(el),
      isStatic: getComputedStyle(el).position === "static",
    }
  }
  function lift({ el, isStatic }: ReturnType<typeof dragMember>) {
    const style = styleOf(el)
    style.setProperty("transition", "none", "important")
    style.setProperty("pointer-events", "none", "important")
    style.setProperty("will-change", "translate")
    if (isStatic) style.setProperty("position", "relative")
    style.setProperty("z-index", "2147483000")
  }
  function beginDrag(el: Element, x: number, y: number) {
    if (el !== selected) peers = []
    selected = el
    hovered = null
    dragPeers = new Set(peers)
    dragFloating = outOfFlow(el)
    dragDx = dragDy = Number.NaN
    dragFaded = false
    surface.dataset.drag = ""
    // Lifting one member can change a sibling's computed style.
    const members = [el, ...peers].map(dragMember)
    const rect = el.getBoundingClientRect()
    drag = {
      el,
      members,
      origin: { x: rect.left + scrollX, y: rect.top + scrollY, w: rect.width, h: rect.height },
      opacity: styleOf(el).getPropertyValue("opacity"),
      free: false,
      forced: false,
      copying: false,
      deep: false,
      straight: false,
      line: null,
      guides: [],
      startX: x + scrollX,
      startY: y + scrollY,
      x,
      y,
      dx: 0,
      dy: 0,
      slot: null,
    }
    for (const member of members) lift(member)
    resetDragCache()
    scroller = requestAnimationFrame(autoScroll)
  }
  function holdKeys(e: PointerEvent | KeyboardEvent) {
    if (!drag) return
    if (drag.copying !== e.altKey) {
      if (drag.copying) {
        for (const { el } of drag.members) el.remove()
        drag.members = [selected!, ...peers].map(dragMember)
      } else {
        for (const { el, attr } of drag.members) setAttr(el, attr)
        for (const { el } of done) reconcile(el)
        const edits = editKinds()
        drag.members = drag.members.map(({ el }) => dragMember(copyOf(el, edits, true)))
      }
      drag.copying = e.altKey
      surface.dataset.drag = drag.copying ? "copy" : ""
      drag.el = drag.members[0]!.el
      dragPeers = new Set(drag.members.slice(1).map(({ el }) => el))
      for (const member of drag.members) lift(member)
      dragDx = dragDy = Number.NaN
      dragFaded = false
      resetDragCache()
    }
    drag.deep = e.metaKey || e.ctrlKey
    drag.forced = peers.length > 0 || e.altKey || dragFloating
    drag.straight = e.shiftKey
  }
  function updateDrag(pointerX: number, pointerY: number) {
    if (!drag) return
    drag.x = pointerX
    drag.y = pointerY
    const from = { x: drag.startX - scrollX, y: drag.startY - scrollY }
    const wider = Math.abs(pointerX - from.x) >= Math.abs(pointerY - from.y)
    drag.line = drag.straight ? (wider ? "x" : "y") : null
    const x = drag.line === "y" ? from.x : pointerX,
      y = drag.line === "x" ? from.y : pointerY
    drag.dx = Math.round(x + scrollX - drag.startX)
    drag.dy = Math.round(y + scrollY - drag.startY)
    const picked = drag.forced ? undefined : pick(x, y, drag.el)
    drag.slot = drag.forced ? null : reorders(slotAt(x, y, drag.el, drag.deep, picked ?? null), drag.el)
    drag.free = !drag.slot
    drag.guides = []
    if (drag.free) {
      const { origin } = drag
      if (Math.abs(drag.dx) <= SNAP) drag.dx = 0
      if (Math.abs(drag.dy) <= SNAP) drag.dy = 0
      const snap = SNAP
        ? snapTo(
            drag.el,
            { ...origin, x: origin.x + drag.dx, y: origin.y + drag.dy },
            x,
            y,
            drag.line ? HOLD : SNAP,
            picked,
          )
        : { x: null, y: null }
      if (drag.dx && snap.x) drag.dx += Math.round(snap.x.by)
      if (drag.dy && snap.y) drag.dy += Math.round(snap.y.by)
      drag.guides = [drag.dx ? snap.x : null, drag.dy ? snap.y : null].flatMap((guide) => (guide ? [guide] : []))
    }
    if (drag.dx !== dragDx || drag.dy !== dragDy) {
      dragDx = drag.dx
      dragDy = drag.dy
      for (const { el, base } of drag.members) styleOf(el).translate = `${base[0] + drag.dx}px ${base[1] + drag.dy}px`
    }
    if (!drag.free !== dragFaded) {
      dragFaded = !drag.free
      styleOf(drag.el).setProperty("opacity", dragFaded ? "0.88" : drag.opacity)
    }
    redraw()
  }
  function autoScroll() {
    if (!drag) return
    const EDGE = 56
    const speed = (near: number) => Math.ceil((Math.min(EDGE, near) / EDGE) * 16)
    const by =
      drag.line === "x"
        ? 0
        : drag.y < EDGE
          ? -speed(EDGE - drag.y)
          : drag.y > innerHeight - EDGE
            ? speed(drag.y - (innerHeight - EDGE))
            : 0
    if (by) {
      const was = scrollY
      scrollBy(0, by)
      if (scrollY !== was) {
        resetDragCache()
        updateDrag(drag.x, drag.y)
      }
    }
    scroller = requestAnimationFrame(autoScroll)
  }
  function endDrag(keep: boolean) {
    if (!drag) return
    glideLate()
    const { el, free, slot, dx, dy, guides, members, copying } = drag
    cancelAnimationFrame(scroller)
    const left = !(keep && free) && !still() ? el.getBoundingClientRect() : undefined
    const over = new Map<Element, Element | null>()
    if (keep && free) {
      for (const { el: member } of members) {
        const rect = member.getBoundingClientRect()
        const x = rect.left + rect.width / 2
        const y = rect.top + rect.height / 2
        if (member.parentElement && !within(member.parentElement, x, y)) over.set(member, pick(x, y, member))
      }
    }
    drag = null
    dragCache = null
    dragPeers.clear()
    delete surface.dataset.drag
    // Back where it started without a transition, then with the page's own, so that nothing glides back.
    for (const { el: member, attr } of members) {
      setAttr(member, attr)
      styleOf(member).setProperty("transition", "none", "important")
    }
    el.getBoundingClientRect()
    for (const { el: member, attr } of members) setAttr(member, attr)
    const place = ({ el: member, base }: ReturnType<typeof dragMember>) =>
      shiftBy(member, dx, dy, base, { aligned: member === el ? guides : [], over: over.get(member) ?? null })
    if (copying) {
      if (keep) {
        together(members, (member) => {
          keepCopy(member.el)
          place(member)
        })
        return choose(members.map((member) => member.el))
      }
      for (const member of members) member.el.remove()
    } else if (keep && free && members.length > 1 && (dx || dy)) together(members, place)
    else if (keep && free) place(members[0]!)
    else if (keep && slot) moveTo(el, slot, true, left)
    else if (left) settle(new Map([[el, left]]))
    changed()
  }

  const within = (el: Element, x: number, y: number) => {
    const r = el.getBoundingClientRect()
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
  }
  const blank = (el: Element) =>
    el.children.length > 0 &&
    !ownsText(el) &&
    !REPLACED.test(el.tagName) &&
    el.tagName !== "A" &&
    el.getAttribute("role") !== "button"
  function choose(items: Element[]) {
    selected = items[0] ?? null
    peers = items.slice(1)
    hovered = null
    changed()
  }
  function boxSelect(x: number, y: number) {
    if (!press) return
    const box = new DOMRect(Math.min(x, press.x), Math.min(y, press.y), Math.abs(x - press.x), Math.abs(y - press.y))
    // Snapshot once per gesture. Document order lets a fully enclosed group claim its descendants.
    let candidates = marquee?.candidates
    if (!candidates) {
      candidates = []
      const all = doc.body.getElementsByTagName("*")
      const vh = innerHeight,
        vw = innerWidth
      for (let i = 0, len = all.length; i < len; i++) {
        const el = all[i]!
        const rect = el.getBoundingClientRect()
        if (
          rect.top < vh &&
          rect.bottom > 0 &&
          rect.left < vw &&
          rect.right > 0 &&
          rect.width &&
          rect.height &&
          env.isPage(el) &&
          !inlineText(el) &&
          el.checkVisibility({ visibilityProperty: true }) &&
          !(el.closest("svg") && el.tagName !== "svg")
        )
          candidates.push({ el, rect })
      }
    }
    const hits: number[] = []
    let packed = marquee?.packed
    if (engine && candidates.length <= engine.capacity) {
      if (!packed) {
        // The fifth number is the index just past the candidate's last descendant among the candidates.
        const len = candidates.length
        const rects = new Float64Array(len * 5)
        const open: number[] = []
        for (let i = 0; i < len; i++) {
          const { el, rect } = candidates[i]!
          while (open.length && !candidates[open.at(-1)!]!.el.contains(el)) rects[open.pop()! * 5 + 4] = i
          open.push(i)
          const k = i * 5
          rects[k] = rect.left
          rects[k + 1] = rect.top
          rects[k + 2] = rect.right
          rects[k + 3] = rect.bottom
          rects[k + 4] = len
        }
        packed = { rects, out: new Uint32Array(len) }
      }
      const { rects, out } = packed
      const found = engine.enclosed(rects, candidates.length, box.left, box.top, box.right, box.bottom, out)
      for (let i = 0; i < found; i++) hits.push(out[i]!)
    } else {
      let lastHit: Element | null = null
      for (let i = 0, len = candidates.length; i < len; i++) {
        const { el, rect } = candidates[i]!
        if (
          rect.left >= box.left &&
          rect.top >= box.top &&
          rect.right <= box.right &&
          rect.bottom <= box.bottom &&
          !lastHit?.contains(el)
        ) {
          hits.push(i)
          lastHit = el
        }
      }
    }
    marquee = { box, candidates, hits, packed }
    redraw()
  }
  surface.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || busy) return
    if (editing) return editing.finish(true)
    if (armCanvas(e.clientX, e.clientY) && e.pointerType !== "touch") surface.setPointerCapture(e.pointerId)
    const under = pick(e.clientX, e.clientY)
    const inside = selected && [selected, ...peers].some((item) => within(item, e.clientX, e.clientY))
    const el = inside ? selected : under && !blank(under) ? under : null
    press = { x: e.clientX, y: e.clientY, el, under, mouse: e.pointerType !== "touch" }
    if (press.mouse) surface.setPointerCapture(e.pointerId)
  })
  surface.addEventListener("pointermove", (e) => {
    if (canvas) {
      moveCanvas(e.clientX, e.clientY, e)
      if (canvas.live) return
    }
    if (drag) {
      holdKeys(e)
      return updateDrag(e.clientX, e.clientY)
    }
    if (press?.mouse && (marquee || Math.hypot(e.clientX - press.x, e.clientY - press.y) > 4)) {
      if (!press.el) return boxSelect(e.clientX, e.clientY)
      beginDrag(press.el, press.x, press.y)
      holdKeys(e)
      return updateDrag(e.clientX, e.clientY)
    }
    if (press || (selected && hoverCanvas(e.clientX, e.clientY))) return
    const hit = pick(e.clientX, e.clientY)
    const over = hit && !blank(hit) ? hit : null
    setCursor(over ? "grab" : "crosshair")
    if (over !== hovered) {
      hovered = over
      redraw()
    }
  })
  surface.addEventListener("pointerup", (e) => {
    const was = press
    press = null
    if (canvas?.live) return endCanvas(true)
    canvas = null
    if (drag) return endDrag(true)
    if (!was) return
    if (marquee) {
      const { hits, candidates } = marquee
      marquee = null
      return choose(hits.map((i) => candidates[i]!.el))
    }
    const item = was.under
    if (item && e.shiftKey) {
      const items = selected ? [selected, ...peers] : []
      const rest = items.filter((other) => !other.contains(item) && !item.contains(other))
      return choose(items.includes(item) ? rest : [...rest, item])
    }
    if (item && env.activate?.(item, e)) {
      lastClick.el = null
      return choose([])
    }
    if (item && lastClick.el === item && e.timeStamp - lastClick.at < 400) {
      const from = lastClick.from?.contains(item) ? lastClick.from : item
      lastClick = { el: null, at: 0, from: null }
      if (editable(item)) return editText(item)
      return movable(from.parentElement) ? up(from) : select(from)
    }
    lastClick = { el: item, at: e.timeStamp, from: selected }
    select(item)
  })
  surface.addEventListener("pointercancel", () => {
    endCanvas(false)
    press = marquee = null
    endDrag(false)
    redraw()
  })
  surface.addEventListener("pointerleave", () => {
    if (press || drag || canvas) return
    hovered = zone = null
    redraw()
  })

  const child = (el: Element) => Array.from(el.children).find((kid) => env.isPage(kid) && shown(kid)) ?? null
  function sibling(el: Element, by: -1 | 1) {
    const kids = el.parentElement
      ? Array.from(el.parentElement.children).filter((kid) => env.isPage(kid) && shown(kid))
      : []
    return kids[(kids.indexOf(el) + by + kids.length) % kids.length] ?? null
  }
  const up = (el: Element) => select(el.parentElement, [...climbed, el])
  // Down goes back to the element the climb came from, or else to the first child.
  const below = (el: Element) => (climbed.at(-1)?.parentElement === el ? climbed.at(-1)! : child(el))
  const acts: Record<string, (el: Element) => void> = {
    parent: (el) => movable(el.parentElement) && up(el),
    child: (el) => {
      const kid = below(el)
      if (kid) select(kid, kid === climbed.at(-1) ? climbed.slice(0, -1) : [])
    },
    earlier: (el) => step(el, -1),
    later: (el) => step(el, 1),
    text: (el) => editText(el),
    duplicate: (el) => duplicate([el]),
    style: () => togglePanel(),
    remove: (el) => remove(el),
  }
  // While words are edited, the bar keeps their focus and selection: the style button leaves the editing on, the edit
  // button ends it, and any other button ends it before it acts.
  for (const box of [bar, nav])
    box.addEventListener("mousedown", (e) => {
      if (editing && e.target instanceof Element && e.target.closest("button")) e.preventDefault()
    })
  for (const box of [bar, nav])
    box.addEventListener("click", (e) => {
      const button = e.target instanceof Element ? e.target.closest("button") : null
      if (!button || !selected) return
      const act = button.dataset.do!
      if (editing && act !== "style") {
        editing.finish(true)
        if (act === "text") return
      }
      if (act === "parent" || act === "child") hovered = null
      acts[act]!(selected)
      // The bar hides on the next frame, but the keyboard should return to the page immediately.
      if (act === "remove") button.blur()
    })
  // The parent or child button under the pointer or the focus outlines the element it selects.
  const point = (e: Event) => {
    const to =
      e.type.endsWith("out") || !(e.target instanceof Element) ? null : e.target.closest("button:not(:disabled)")
    const act = to instanceof HTMLElement ? to.dataset.do : undefined
    const el = !selected ? null : act === "parent" ? selected.parentElement : act === "child" ? below(selected) : null
    if (el === hovered) return
    hovered = el
    redraw()
  }
  for (const type of ["pointerover", "pointerout", "focusin", "focusout"])
    for (const box of [bar, nav]) box.addEventListener(type, point)
  function onKey(e: KeyboardEvent) {
    const from = e.composedPath()[0]
    if (busy) return
    if (from instanceof HTMLElement && (from.isContentEditable || /^(input|textarea|select)$/i.test(from.tagName)))
      return
    if (from instanceof Node && (panel.contains(from) || palette.contains(from))) return
    // A key on the host's own interface is the host's, even with an element selected.
    if (from instanceof Element && from !== doc.body && !root.contains(from) && !env.isPage(from)) return
    // In the bar, Tab moves between its buttons and Escape leaves them for the selection on the page.
    const inBar = from instanceof HTMLElement && (bar.contains(from) || nav.contains(from))
    if (inBar && e.key === "Tab") return
    const onButton = from instanceof HTMLElement && from.tagName === "BUTTON"
    const mod = e.metaKey || e.ctrlKey
    let used = true
    if (e.key === "F6" && !mod && !e.altKey) {
      const first = bar.hidden ? null : bar.querySelector<HTMLElement>("button:not(:disabled)")
      if (inBar) {
        from.blur()
        env.say?.("Page")
      } else if (first && selected) {
        first.focus()
        env.say?.(`${nameOf(selected)} actions`)
      } else env.say?.(selected ? "No actions here" : "Nothing selected. Press Enter to select an element")
    } else if (inBar && e.key === "Escape") from.blur()
    else if (e.key === "Escape" && canvas?.live) endCanvas(false)
    else if (e.key === "Escape" && panelOn && panelOpen && selected && !peers.length && !drag) togglePanel()
    else if (e.key === "Escape") {
      press = marquee = null
      redraw()
      if (drag) endDrag(false)
      else if (selected) select(null)
      else env.onLeave?.()
    } else if (drag || canvas?.live) used = false
    else if (mod && e.key.toLowerCase() === "z" && !e.shiftKey) undo()
    else if (mod && /^[yz]$/i.test(e.key)) redo()
    else if (mod && !e.altKey && e.key.toLowerCase() === "d" && selected) duplicate([selected, ...peers])
    else if (panelOn && !mod && !e.altKey && e.key.toLowerCase() === "s") togglePanel()
    else if (mod && e.altKey && selected && e.key.startsWith("Arrow")) {
      const by = e.shiftKey ? 10 : 1
      resizeBy(
        e.key === "ArrowLeft" ? -by : e.key === "ArrowRight" ? by : 0,
        e.key === "ArrowUp" ? -by : e.key === "ArrowDown" ? by : 0,
      )
    } else if (!selected && !mod && e.key === "Enter" && !root.contains(from as Node)) {
      const focus = doc.activeElement
      const first = focus && focus !== doc.body && focus !== doc.documentElement && env.isPage(focus) && shown(focus)
      const el = first ? focus : child(doc.body)
      if (el) select(el)
      else used = false
    } else if (mod || !selected) used = false
    else if (e.key.startsWith("Arrow")) {
      const dx = e.key === "ArrowLeft" ? -1 : e.key === "ArrowRight" ? 1 : 0
      const dy = e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : 0
      const by = e.shiftKey ? 10 : 1
      if (peers.length) {
        const members = [selected, ...peers].map((el) => {
          reconcile(el)
          return { el, base: shifts.get(el)?.base ?? translateOf(el) }
        })
        together(members, ({ el, base }) => shiftBy(el, dx * by, dy * by, base))
      } else if (e.altKey || outOfFlow(selected)) shiftBy(selected, dx * by, dy * by)
      else step(selected, dx + dy < 0 ? -1 : 1)
    } else if (peers.length) used = false
    else if (e.key === "Enter" && !onButton) {
      if (e.shiftKey) acts.parent!(selected)
      else if (editable(selected)) editText(selected)
      else acts.child!(selected)
    } else if (e.key === "Tab") select(sibling(selected, e.shiftKey ? -1 : 1))
    else if (e.key === "Backspace" || e.key === "Delete") remove(selected)
    else used = false
    if (!used) return
    e.preventDefault()
    e.stopPropagation()
  }

  function onHold(e: KeyboardEvent) {
    if (canvas?.live && /^(Shift|Alt)$/.test(e.key)) {
      e.preventDefault()
      return moveCanvas(canvas.x, canvas.y, e)
    }
    if (!drag || !/^(Shift|Alt|Control|Meta)$/.test(e.key)) return
    e.preventDefault()
    holdKeys(e)
    updateDrag(drag.x, drag.y)
  }

  function historyChanged() {
    glideLate()
    rev++
    lastClick = { el: null, at: 0, from: null }
    climbed = selected ? climbed.filter((el) => el.isConnected) : []
    // A group hides the single-item bar, so it can still refer to a discarded copy.
    barFor = barShown = openFor = openDir = edgesFor = null
    if (!selected?.isConnected && !peers.length) selected = null
    if (!selected || !peers.length) return changed()
    const members = new Set([selected, ...peers])
    choose(
      [...members].filter((el) => {
        for (let parent = el.parentElement; parent; parent = parent.parentElement) if (members.has(parent)) return false
        return el.isConnected && !removed.has(el)
      }),
    )
  }
  function replay(source: Op[], destination: Op[], action: "undo" | "redo") {
    finishEdits(true)
    if (!source.length || drag || marquee || lifted) return
    let op: Op
    do {
      op = source.pop()!
      op[action]()
      destination.push(op)
    } while (op.batch && source.at(-1)?.batch === op.batch)
    historyChanged()
  }
  const undo = () => replay(done, undone, "undo")
  const redo = () => replay(undone, done, "redo")
  function layoutOf(parent: Element) {
    const style = getComputedStyle(parent)
    if (style.display.includes("flex"))
      return `flex ${style.flexDirection.replace("-", " ")}${style.flexWrap === "nowrap" ? "" : ", wraps"}`
    if (style.display.includes("grid"))
      return `grid, ${style.gridTemplateColumns.split(" ").filter(Boolean).length} columns`
    return style.display.startsWith("table") ? "table" : "block"
  }
  function siblingsOf(parent: Element) {
    const kids = Array.from(parent.children).filter(
      (kid) =>
        env.isPage(kid) &&
        !removed.has(kid) &&
        !/^(script|style|template|link|meta|noscript|base|title)$/i.test(kid.localName),
    )
    return { kids, layout: layoutOf(parent) }
  }
  type Siblings = ReturnType<typeof siblingsOf>
  function placeOf(el: Element, parents?: Map<Element, Siblings>) {
    const parent = el.parentElement!
    let siblings = parents?.get(parent)
    if (!siblings) {
      siblings = siblingsOf(parent)
      parents?.set(parent, siblings)
    }
    const { kids, layout } = siblings
    const at = kids.indexOf(el)
    return {
      parent,
      kids,
      index: at + 1,
      of: kids.length,
      after: kids[at - 1],
      before: kids[at + 1],
      layout,
    }
  }
  const pageBox = (el: Element) => {
    const r = el.getBoundingClientRect()
    // The schema's bound, so a box far down a very long page is still a valid change.
    const px = (n: number) => Math.max(-1_000_000, Math.min(1_000_000, Math.round(n)))
    return { x: px(r.left + scrollX), y: px(r.top + scrollY), w: px(r.width), h: px(r.height) }
  }
  // What is on the page now for one edit, to put back as it is: the page may have changed the element since the edit.
  function liftEdit({ el, kind, ignored, ignoredText, undo: takeBack, rebase }: Op, rebasing = false) {
    if (kind === "text") {
      const restore = shapeOf(el)
      takeBack()
      const publishedShape = shapeOf(el)
      return () => restoreShape(publishedShape, restore, ignoredText)
    }
    if (kind === "move" || kind === "duplicate") {
      const restore = rememberPosition(el, kind === "duplicate")
      takeBack()
      if (rebasing && rebase && !ignored?.has("parent")) return () => rebase(restore)
      const stillPublished = matchesPosition(el)
      return () => {
        if (ignored?.has("parent")) return
        if (stillPublished()) {
          if (rebase) rebase(restore)
          else restore()
        } else if (kind === "move") supersede(el, "parent")
      }
    }
    const attr = el.getAttribute("style")
    const shift = shifts.get(el)
    const spot = shift && { ...shift }
    const was = removed.get(el)
    takeBack()
    const publishedAttr = el.getAttribute("style")
    return () => {
      restyle(el, publishedAttr, attr, ignored)
      if (!ignored?.has("translate")) {
        if (shift) shifts.set(el, Object.assign(shift, spot))
        else shifts.delete(el)
      }
      if (!ignored?.has("display")) {
        if (was !== undefined) removed.set(el, was)
        else removed.delete(el)
      }
    }
  }
  /** Shows the page as published, until `showEdits()`. */
  function showPublished() {
    lifted = []
    for (const op of done.toReversed()) lifted.unshift(liftEdit(op))
  }
  function showEdits() {
    for (const putBack of lifted ?? []) putBack()
    lifted = null
  }
  function changes(): MoveEntry[] {
    // Measure the edited page even when a screenshot is waiting, then resume the screenshot.
    if (!lifted) return measureChanges()
    showEdits()
    try {
      return measureChanges()
    } finally {
      showPublished()
    }
  }
  function measureChanges(): MoveEntry[] {
    finishEdits(true)
    for (const { el } of done) reconcile(el)
    let edits = editKinds()
    const did = (el: Element, kind: Op["kind"]) => edits.get(el)?.has(kind) || !!twins.get(el)?.kinds.has(kind)
    // A copy also holds what was done inside the element it copies. A deleted copy leaves nothing to make, and neither
    // does what it holds.
    const els = [
      ...new Set(
        [...edits.keys()].flatMap((el) =>
          twins.get(el)?.copy === el
            ? [el, ...[...el.querySelectorAll("*")].filter((node) => twins.get(node)?.kinds.size || removed.has(node))]
            : [el],
        ),
      ),
    ].filter((el) => {
      const copy = twins.get(el)?.copy
      // The page can also take an edited element away, or draw it again, while the reviewer uses it.
      return el.isConnected && (!copy || !removed.has(copy))
    })
    if (!els.length) return []
    // onChange fires while a drop still glides into place, and the boxes are of where things land. Setting the time,
    // unlike finish(), sends no finish event when the time is set back before the next frame.
    const gliding = [...glides].map((glide) => [glide, glide.currentTime] as const)
    for (const [glide] of gliding) glide.currentTime = GLIDE
    const at = { x: scrollX, y: scrollY }
    const parents = new Map<Element, Siblings>()
    const now = new Map(
      els.map((el) => {
        const gone = removed.has(el)
        const shift = shifts.get(el)
        const copied = twins.get(el)?.copy === el
        return [
          el,
          {
            parent: el.parentElement!,
            place: did(el, "move") && !gone && !copied ? placeOf(el, parents) : null,
            copy: copied ? placeOf(el, parents) : null,
            style: did(el, "style") ? styleNow(el) : null,
            box: gone ? null : pageBox(el),
            text: did(el, "text") ? textOf(el) : "",
            format: did(el, "text") ? markdownOf(el) : null,
            gone,
            dx: shift?.dx ?? 0,
            dy: shift?.dy ?? 0,
            aligned: shift?.aligned.filter(({ to }) => to.isConnected) ?? [],
            over: shift?.over?.isConnected ? shift.over : null,
          },
        ] as const
      }),
    )
    // The source has no copy, so a copy and its nodes are named by the published elements they copy.
    const source = (el: Element) => twins.get(el)?.of ?? el
    const labels = new Map<Element, string>()
    const label = (el: Element) => {
      const it = source(el)
      return labels.get(it) ?? labels.set(it, one(env.labelOf(it), 200)).get(it)!
    }
    const names = new Map<Element, MoveRef>()
    const ref = (el: Element) => {
      const it = source(el)
      return names.get(it) ?? names.set(it, { selector: one(env.pathOf(it), 2000), label: label(it) }).get(it)!
    }
    const where = (place: ReturnType<typeof placeOf>): MovePlace => ({
      parent: ref(place.parent),
      index: place.index,
      of: place.of,
      ...(place.after ? { after: ref(place.after) } : {}),
      ...(place.before ? { before: ref(place.before) } : {}),
      layout: place.layout,
    })
    const record = (el: Element): MoveEntry[] => {
      const is = now.get(el)!
      const twin = twins.get(el)
      const src = source(el)
      if (!src.isConnected) return []
      const wasPlace = is.place ? placeOf(src, parents) : null
      const retexted = did(el, "text")
      const wasText = textOf(src, retexted ? 2000 : 200)
      const wasFormat = retexted ? markdownOf(src) : null
      const same = (a?: Element, b?: Element) => a === (b && source(b))
      const style = is.style ? styleRecord(src, is.style) : []
      const moved =
        !!wasPlace &&
        did(el, "move") &&
        !(
          same(wasPlace.parent, is.place!.parent) &&
          same(wasPlace.before, is.place!.before) &&
          same(wasPlace.after, is.place!.after)
        )
      const classes =
        typeof src.className === "string" ? src.className.trim().split(/\s+/).filter(Boolean).slice(0, 8) : []
      const attrs = HINTS.flatMap((name): [string, string][] => {
        const value = src.getAttribute(name)
        return value ? [[name, one(value, 160)]] : []
      }).slice(0, 6)
      const change: MoveChange = {
        target: {
          ...ref(src),
          tag: src.tagName
            .toLowerCase()
            .replace(/[^\w.:-]/g, "-")
            .replace(/^[^a-z]/, "x")
            .slice(0, 41),
          ...(src.id ? { id: one(src.id, 120) } : {}),
          ...(classes.length ? { classes: classes.map((name) => name.slice(0, 64)) } : {}),
          ...(attrs.length ? { attrs } : {}),
          ...(wasText ? { text: wasText.slice(0, 200) } : {}),
        },
        ...(moved
          ? {
              move: {
                from: where(wasPlace),
                to: where(is.place!),
                order: is.place!.kids.slice(0, 12).map(label),
              },
            }
          : {}),
        ...(is.dx || is.dy
          ? {
              shift: {
                dx: is.dx,
                dy: is.dy,
                ...(is.aligned.length
                  ? {
                      aligned: is.aligned.map(({ edge, toEdge, to }) => ({
                        edge,
                        toEdge,
                        to: ref(to),
                        ...(to === is.parent ? { holder: true as const } : {}),
                      })),
                    }
                  : {}),
                ...(is.over ? { over: ref(is.over) } : {}),
              },
            }
          : {}),
        ...(wasText !== is.text && retexted ? { text: { from: wasText, to: is.text } } : {}),
        ...(wasFormat && is.format && wasFormat[1] !== is.format[1]
          ? { format: { from: wasFormat[0], to: is.format[0] } }
          : {}),
        ...(style.length ? { style } : {}),
        ...(twin ? { cloned: is.copy ? { to: where(is.copy) } : { within: ref(twin.copy) } } : {}),
        ...(is.gone ? { removed: true as const } : {}),
        box: { before: pageBox(src), ...(is.gone ? {} : { after: is.box! }) },
        viewport: { w: innerWidth, h: innerHeight },
      }
      return change.move ||
        change.shift ||
        change.text ||
        change.format ||
        change.style ||
        change.removed ||
        change.cloned?.to
        ? [{ change, element: el }]
        : []
    }
    showPublished()
    // Unwinding may have retired moves that the page superseded.
    edits = editKinds()
    parents.clear()
    try {
      return els.flatMap(record)
    } finally {
      showEdits()
      scrollTo(at.x, at.y)
      for (const [glide, time] of gliding) glide.currentTime = time
    }
  }
  function published<T>(read: () => T): T {
    finishEdits(true)
    for (const glide of glides) glide.finish()
    const at = { x: scrollX, y: scrollY }
    const back = () => {
      if (--busy === 0) showEdits()
      scrollTo(at.x, at.y)
    }
    if (busy++ === 0) showPublished()
    let waits = false
    try {
      const result = read()
      // SAFETY: Optional access handles nullish values, and we check that then is callable before treating result as a promise.
      if (typeof (result as PromiseLike<unknown> | null)?.then !== "function") return result
      waits = true
      // SAFETY: `T` is the promise `read` returned, and this one settles as it does.
      return Promise.resolve(result).finally(back) as T
    } finally {
      if (!waits) back()
    }
  }
  function revert(el: Element) {
    if (lifted) return
    // Putting a copy back takes it off the page with everything done inside it.
    const rest = done.filter((op) => op.el !== el && twins.get(op.el)?.copy !== el)
    const keep = new Set(rest)
    // A later move may have moved the earlier move's insertion anchor. Unwind those moves first.
    const first = done.findIndex((op) => !keep.has(op) && (op.kind === "move" || op.kind === "duplicate"))
    const resume: (() => void)[] = []
    for (let i = done.length - 1; i >= 0; i--) {
      const op = done[i]!
      if (!keep.has(op)) op.undo()
      else if (first >= 0 && i > first && op.kind === "move") {
        resume.push(liftEdit(op, true))
      }
    }
    for (const putBack of resume.reverse()) putBack()
    done.length = undone.length = 0
    for (const op of rest) done.push(op)
    historyChanged()
  }
  function reset() {
    press = marquee = zone = null
    endDrag(false)
    finishEdits(false)
    // `published` shows the page put back already, and has nothing left to bring back.
    if (lifted) lifted = []
    else for (const op of done.toReversed()) op.undo()
    done.length = undone.length = 0
    peers = []
    selected = hovered = null
    historyChanged()
  }

  const onScroll = (e?: Event) => {
    glideLate()
    selRect = null
    if (drag) resetDragCache()
    if (e?.type === "resize") {
      sizes.clear()
      openSizes.clear()
      chrome = null
      barFor = null
      lastCardCss = lastNavCss = ""
    }
    if (selected || hovered || drag || marquee || editing || glides.size) redraw()
  }
  function start() {
    if (active) return
    for (const { el } of done) reconcile(el)
    active = true
    surfaceCursor = ""
    card.hidden = nav.hidden = true
    env.layer.append(root)
    addEventListener("keydown", onKey, true)
    addEventListener("keydown", onHold, true)
    addEventListener("keyup", onHold, true)
    addEventListener("scroll", onScroll, true)
    addEventListener("resize", onScroll)
    changed()
  }
  function stop() {
    if (!active) return
    glideLate()
    // Words and a field's scrub stay as one step. A color only previewed, or a handle mid-drag, goes back.
    closePalette()
    endCanvas(false)
    finishEdits(true)
    endDrag(false)
    active = false
    surfaceCursor = ""
    selRect = null
    peers = []
    marquee = press = hovered = selected = zone = null
    removeEventListener("keydown", onKey, true)
    removeEventListener("keydown", onHold, true)
    removeEventListener("keyup", onHold, true)
    removeEventListener("scroll", onScroll, true)
    removeEventListener("resize", onScroll)
    root.remove()
    changed()
  }

  function useEngine(next: MoveEngine | null) {
    engine = next
  }

  return {
    start,
    stop,
    undo,
    redo,
    reset,
    revert,
    select,
    changes,
    published,
    useEngine,
    setStyle,
    styleOf: computedOf,
  }
}

/** Reads --hi, --hi-fill, --sf and, if set, --guide and the --mv-* properties from the shadow root that holds the layer. */
export const MOVE_CSS: string =
  ".mv{position:fixed;inset:0;pointer-events:none;font:500 11px/16px ui-sans-serif,system-ui,sans-serif;-webkit-font-smoothing:antialiased}" +
  ".mv-surface{position:fixed;inset:0;pointer-events:auto;cursor:default;user-select:none;touch-action:pan-x pan-y pinch-zoom}.mv-surface[data-drag]{cursor:grabbing!important;touch-action:none}.mv-surface[data-drag=copy]{cursor:copy!important}" +
  ".mv-fx>*{position:fixed;box-sizing:border-box;pointer-events:none}" +
  ".mv-marquee{border:1px solid var(--hi);background:color-mix(in oklab,var(--hi) 12%,transparent)}.mv-hover{outline:1.5px solid var(--hi);outline-offset:-.75px}.mv-sel{outline:2px solid var(--hi);outline-offset:-1px}.mv-editing{outline:2px solid var(--hi);outline-offset:3px;border-radius:2px}" +
  ".mv-origin{border:1.5px dashed color-mix(in oklab,var(--hi) 70%,transparent);border-radius:3px;background:color-mix(in oklab,var(--hi) 7%,transparent)}" +
  ".mv-into{outline:1.5px dashed var(--hi);outline-offset:2px;border-radius:3px;background:color-mix(in oklab,var(--hi) 5%,transparent)}" +
  ".mv-line{border-radius:2px;background:var(--hi);box-shadow:0 0 0 1.5px var(--sf)}" +
  ".mv-guide{background:var(--guide,#e5398c)}.mv-snap{outline:1px solid var(--guide,#e5398c);outline-offset:-.5px}" +
  // Resize handles, and the padding (purple) and margin (orange) zones under the pointer, as Figma draws them.
  ".mv-handle{border:1px solid var(--hi);border-radius:1px;background:#fff;box-shadow:0 0 0 .5px rgb(0 0 0/12%)}" +
  ".mv-space{--mv-zone:152 80 255}.mv-margin{--mv-zone:240 132 40}.mv-space{background:rgb(var(--mv-zone)/.28)}" +
  ".mv-space.mv-top{box-shadow:inset 0 -1px rgb(var(--mv-zone))}.mv-space.mv-bottom{box-shadow:inset 0 1px rgb(var(--mv-zone))}.mv-space.mv-left{box-shadow:inset -1px 0 rgb(var(--mv-zone))}.mv-space.mv-right{box-shadow:inset 1px 0 rgb(var(--mv-zone))}" +
  ".mv-margin.mv-top{box-shadow:inset 0 1px rgb(var(--mv-zone))}.mv-margin.mv-bottom{box-shadow:inset 0 -1px rgb(var(--mv-zone))}.mv-margin.mv-left{box-shadow:inset 1px 0 rgb(var(--mv-zone))}.mv-margin.mv-right{box-shadow:inset -1px 0 rgb(var(--mv-zone))}" +
  ".mv-tag.mv-tag-padding{background:#9850ff}.mv-tag.mv-tag-margin{background:#e0782a}" +
  ".mv-tag{padding:2px 5px;border-radius:4px;background:var(--hi-fill);color:#fff;font:500 10px/14px ui-monospace,SFMono-Regular,Menlo,monospace;font-variant-numeric:tabular-nums;white-space:pre;max-width:60vw;overflow:hidden;text-overflow:ellipsis}" +
  // The card is a dark pill on any page: the bar is its top row, and the style panel opens under it on the same
  // surface. Every --mv-* property is optional and falls back to the look below.
  ".mv{color-scheme:var(--mv-scheme,light dark)}" +
  ".mv-card{--mv-ring:var(--mv-pill-ring,rgb(255 255 255/12%));position:fixed;top:0;left:0;box-sizing:border-box;display:flex;flex-direction:column;max-width:calc(100vw - 8px);border:1px solid var(--mv-ring);border-radius:var(--mv-pill-radius,12px);background:var(--mv-pill-bg,rgb(17 17 17/92%));color:var(--mv-pill-ink,#d4d4d4);color-scheme:dark;box-shadow:var(--mv-pill-shadow,0 8px 24px rgb(0 0 0/25%));backdrop-filter:var(--mv-pill-blur,blur(8px));font:500 12px/16px ui-sans-serif,system-ui,sans-serif;overflow:hidden;pointer-events:auto;user-select:none}.mv-card[hidden],.mv-card [hidden],.mv-nav[hidden]{display:none}.mv-card[data-open]{width:240px}.mv-card[data-moving]{cursor:grabbing}" +
  ".mv-nav{position:fixed;top:0;left:0;box-sizing:border-box;display:flex;align-items:center;gap:0;padding:8px 1px 0;border:1px solid var(--mv-nav-ring,var(--mv-pill-ring,rgb(255 255 255/12%)));border-radius:8px;background:var(--mv-nav-bg,var(--mv-pill-bg,rgb(17 17 17/92%)));--_mv-tab-ink:var(--mv-nav-ink);color:var(--_mv-tab-ink,var(--mv-pill-ink,#d4d4d4));color-scheme:dark;font:500 12px/16px ui-sans-serif,system-ui,sans-serif;pointer-events:auto;user-select:none}.mv-nav[data-top]{padding:0 1px 8px}.mv-card[data-up]{flex-direction:column-reverse}.mv-card[data-up] .mv-panel{box-shadow:inset 0 -1px var(--mv-ring)}.mv-card[data-left] .mv-bar{justify-content:flex-end}" +
  ".mv-bar{display:flex;flex:none;align-items:center;gap:2px;padding:4px;font:500 12px/1 ui-sans-serif,system-ui,sans-serif;cursor:grab}" +
  ":is(.mv-bar,.mv-nav) button,.mv-seg button{all:unset;box-sizing:border-box;position:relative;display:inline-flex;flex:none;align-items:center;justify-content:center;min-width:28px;height:28px;padding:0 8px;border-radius:8px;cursor:pointer;transition:background-color 150ms var(--mv-ease,cubic-bezier(.23,1,.32,1)),color 150ms var(--mv-ease,cubic-bezier(.23,1,.32,1))}" +
  ":is(.mv-bar,.mv-nav) [data-do]{width:28px;padding:0}:is(.mv-bar,.mv-nav) button::before{content:'';position:absolute;inset:-5px 0}" +
  "@media(hover:hover){:is(.mv-bar,.mv-nav) button:not(:disabled,[aria-pressed=true],[aria-expanded=true]):hover{background:var(--mv-pill-hover,rgb(255 255 255/8%));color:var(--_mv-tab-ink,var(--mv-pill-ink-hover,#fafafa))}}" +
  ":is(.mv-bar,.mv-nav) button:is([aria-pressed=true],[aria-expanded=true]){background:var(--mv-pill-on,#fafafa);color:var(--mv-pill-on-ink,#0a0a0a)}" +
  ":is(.mv-bar,.mv-nav) button:focus-visible{outline:1px solid var(--_mv-tab-ink,var(--mv-pill-focus,rgb(255 255 255/45%)));outline-offset:-1px}" +
  ":is(.mv-bar,.mv-nav,.mv-seg) button:not(:disabled):active{scale:.96}:is(.mv-bar,.mv-nav,.mv-seg) button:disabled{opacity:.5;cursor:default}" +
  ":is(.mv-bar,.mv-nav) svg{width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round}:is(.mv-bar,.mv-nav)[data-axis=x] [data-do=earlier] svg,:is(.mv-bar,.mv-nav)[data-axis=x] [data-do=later] svg{rotate:-90deg}" +
  // A floating surface for panels next to the bar. It follows the color scheme: light-dark() reads --mv-scheme.
  ".mv-float{--mv-ring:var(--mv-float-ring,light-dark(rgb(0 0 0/10%),rgb(255 255 255/10%)));box-sizing:border-box;border-radius:12px;background:var(--mv-float-bg,light-dark(#fff,#171717));color:var(--mv-float-ink,light-dark(#404040,#e5e5e5));box-shadow:0 0 0 1px var(--mv-ring),var(--mv-float-shadow,0 4px 6px -1px rgb(0 0 0/10%),0 2px 4px -2px rgb(0 0 0/10%));font:500 12px/16px ui-sans-serif,system-ui,sans-serif;pointer-events:auto}" +
  ".mv-input{box-sizing:border-box;height:28px;margin:0;padding:0 8px;border:1px solid var(--mv-ring);border-radius:6px;background:none;color:inherit;font:400 12px/26px ui-sans-serif,system-ui,sans-serif;outline:0}" +
  ".mv-seg{display:inline-flex;gap:2px}.mv-seg button{border-radius:6px}" +
  "@media(hover:hover){.mv-seg button:not(:disabled,[aria-pressed=true]):hover{background:var(--mv-float-hover,light-dark(rgb(0 0 0/5%),rgb(255 255 255/8%)))}}" +
  ".mv-seg button[aria-pressed=true]{background:var(--mv-seg-on,light-dark(#171717,#fafafa));color:var(--mv-seg-on-ink,light-dark(#fafafa,#0a0a0a))}" +
  ":is(.mv-input,.mv-seg button):focus-visible{outline:1px solid var(--mv-float-focus,light-dark(rgb(0 0 0/40%),rgb(255 255 255/45%)));outline-offset:-1px}" +
  ".mv-label{color:var(--mv-float-muted,light-dark(#737373,#a3a3a3));font:500 11px/16px ui-monospace,SFMono-Regular,Menlo,monospace;letter-spacing:.08em;text-transform:uppercase}" +
  "@media(prefers-reduced-motion:reduce){.mv-seg button{transition:none}}" +
  "@media(prefers-reduced-motion:reduce){:is(.mv-bar,.mv-nav) button{transition:none}}" +
  ".mv-nav button{min-width:20px;height:20px;padding:0;border-radius:5px}.mv-nav [data-do]{width:22px}.mv-nav svg{width:12px;height:12px;stroke-width:2}" +
  ".mv-surface[data-editing]{pointer-events:none}" +
  ".mv-format{position:fixed;display:flex;align-items:center;gap:1px;padding:3px;pointer-events:auto;user-select:none}" +
  ".mv-format button{all:unset;display:grid;place-items:center;width:28px;height:28px;border-radius:6px;font:600 13px/1 ui-sans-serif,system-ui,sans-serif;cursor:pointer}.mv-format button:disabled{opacity:.3;cursor:default}" +
  ".mv-format button[aria-pressed=true]{background:var(--mv-seg-on,light-dark(#171717,#fafafa));color:var(--mv-seg-on-ink,light-dark(#fafafa,#0a0a0a))}.mv-format button:focus-visible{outline:1px solid var(--mv-float-focus,light-dark(rgb(0 0 0/40%),rgb(255 255 255/45%)));outline-offset:-1px}" +
  ".mv-format svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round}" +
  ".mv-format input{all:unset;box-sizing:border-box;width:18rem;height:28px;padding:0 8px;font:400 12px/28px ui-sans-serif,system-ui,sans-serif}.mv-format[data-link] button,.mv-format:not([data-link]) input{display:none}" +
  // The style panel opens under the bar in the card, and the card is a bottom sheet on a narrow screen.
  ".mv-panel{--mv-muted:var(--mv-float-muted,light-dark(#737373,#a3a3a3));--mv-strong:var(--mv-float-strong,light-dark(#0a0a0a,#fafafa));--mv-field:var(--mv-float-field,color-mix(in oklab,currentColor 6%,transparent));--mv-chip:var(--mv-float-chip,light-dark(#fff,rgb(255 255 255/14%)));display:flex;flex:1;flex-direction:column;min-height:0;box-shadow:inset 0 1px var(--mv-ring)}" +
  ".mv-panel-body{flex:1;min-height:0;overflow:auto;overscroll-behavior:contain;padding:0 12px;scrollbar-width:thin}" +
  ".mv-panel section{padding:8px 0 10px}.mv-panel section~section{box-shadow:inset 0 1px var(--mv-ring)}" +
  ".mv-panel h3{margin:0 0 6px;color:var(--mv-strong);font:600 11px/16px ui-sans-serif,system-ui,sans-serif}" +
  ".mv-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px 8px}.mv-field{display:flex;min-width:0}.mv-field[data-wide]{grid-column:1/-1}" +
  ".mv-in{position:relative;display:flex;flex:1;align-items:center;min-width:0;height:28px;border-radius:.5rem;background:var(--mv-field);box-shadow:inset 0 0 0 1px transparent;transition:box-shadow 150ms var(--mv-ease,cubic-bezier(.23,1,.32,1))}" +
  "@media(hover:hover){.mv-in:hover{box-shadow:inset 0 0 0 1px var(--mv-ring)}}.mv-in:focus-within{box-shadow:inset 0 0 0 1px var(--mv-float-focus,light-dark(rgb(0 0 0/40%),rgb(255 255 255/45%)))}" +
  ".mv-glyph{display:grid;flex:none;place-items:center;width:26px;height:28px;color:var(--mv-muted);font:500 11px/1 ui-sans-serif,system-ui,sans-serif}.mv-glyph[data-scrub]{cursor:ew-resize;touch-action:none}" +
  ".mv-panel svg{width:14px;height:14px;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round;stroke-linejoin:round}" +
  ".mv-panel .mv-in .mv-input{flex:1;width:0;min-width:0;height:28px;padding:0 6px 0 0;border:0;border-radius:0;background:none;font-variant-numeric:tabular-nums;outline:0;text-overflow:ellipsis}.mv-in>.mv-input:first-child{padding-left:8px}.mv-panel .mv-input::placeholder{color:var(--mv-muted)}" +
  ".mv-panel .mv-in .mv-input~.mv-input{padding:0 2px;text-align:center}" +
  ".mv-panel select.mv-input{appearance:none;padding-right:22px;cursor:pointer}.mv-chev{position:absolute;right:6px;display:grid;color:var(--mv-muted);pointer-events:none}.mv-chev svg{width:12px;height:12px}" +
  ".mv-panel .mv-seg{display:flex;flex:1;gap:0;min-width:0;height:28px;padding:2px;border-radius:.5rem;background:var(--mv-field)}" +
  ".mv-panel .mv-seg button{flex:1;min-width:0;height:24px;padding:0 4px;border-radius:6px;color:var(--mv-muted);font:500 11px/1 ui-sans-serif,system-ui,sans-serif}.mv-panel .mv-seg .mv-iconic{font-size:0}" +
  "@media(hover:hover){.mv-panel .mv-seg button:not([aria-pressed=true]):hover{background:none;color:var(--mv-strong)}}" +
  ".mv-panel .mv-seg button[aria-pressed=true]{background:var(--mv-chip);color:var(--mv-strong);box-shadow:0 0 0 1px var(--mv-ring),0 1px 2px rgb(0 0 0/6%)}" +
  ".mv-swatch{box-sizing:border-box;flex:none;width:18px;height:18px;margin:0 6px 0 5px;padding:0;border:0;border-radius:4px;background:none;cursor:pointer}.mv-swatch::-webkit-color-swatch-wrapper{padding:0}.mv-swatch::-webkit-color-swatch{border:1px solid var(--mv-ring);border-radius:4px}.mv-swatch::-moz-color-swatch{border:1px solid var(--mv-ring);border-radius:4px}" +
  ".mv-swatch[data-clear]::-webkit-color-swatch{background:linear-gradient(to top right,#fff 45%,#e5484d 45% 55%,#fff 55%)!important}.mv-swatch[data-clear]::-moz-color-swatch{background:linear-gradient(to top right,#fff 45%,#e5484d 45% 55%,#fff 55%)!important}" +
  ".mv-tool{all:unset;box-sizing:border-box;display:grid;flex:none;place-items:center;width:28px;height:28px;border-radius:.5rem;color:var(--mv-muted);cursor:pointer;transition:background-color 150ms var(--mv-ease,cubic-bezier(.23,1,.32,1)),color 150ms var(--mv-ease,cubic-bezier(.23,1,.32,1))}.mv-in .mv-tool{width:24px;height:24px;margin-right:2px;border-radius:6px}" +
  "@media(hover:hover){.mv-tool:not([aria-pressed=true]):hover{background:var(--mv-float-hover,color-mix(in oklab,currentColor 6%,transparent));color:var(--mv-strong,inherit)}}.mv-tool[aria-pressed=true]{background:var(--mv-float-pressed,color-mix(in oklab,currentColor 9%,transparent));color:var(--mv-strong,inherit)}" +
  ":is(.mv-tool,.mv-swatch):focus-visible{outline:1px solid var(--mv-float-focus,light-dark(rgb(0 0 0/40%),rgb(255 255 255/45%)));outline-offset:-1px}" +
  // The page's palette, open from a color field's swatch over a veil that takes the click that closes it.
  ".mv-veil{position:fixed;inset:0;pointer-events:auto}.mv-palette{--mv-muted:var(--mv-float-muted,light-dark(#737373,#a3a3a3));--mv-strong:var(--mv-float-strong,light-dark(#0a0a0a,#fafafa));position:fixed;width:228px;padding:8px;color-scheme:dark}" +
  ".mv-swatches{display:grid;grid-template-columns:repeat(8,20px);gap:6px}" +
  ".mv-chip{all:unset;box-sizing:border-box;width:20px;height:20px;border-radius:4px;box-shadow:inset 0 0 0 1px var(--mv-ring);cursor:pointer;transition:scale 150ms var(--mv-ease,cubic-bezier(.23,1,.32,1))}" +
  "@media(hover:hover){.mv-chip:hover{scale:1.1}}.mv-chip[aria-pressed=true],.mv-chip:focus-visible{outline:2px solid var(--mv-strong);outline-offset:1px}" +
  ".mv-see{display:flex;align-items:center;gap:6px;margin:8px 0 0;padding:6px 0 0;box-shadow:inset 0 1px var(--mv-ring);font:500 11px/16px ui-monospace,SFMono-Regular,Menlo,monospace}.mv-see i{width:12px;height:12px;border-radius:3px;box-shadow:inset 0 0 0 1px var(--mv-ring)}.mv-see span{color:var(--mv-strong)}.mv-see small{overflow:hidden;color:var(--mv-muted);font:inherit;text-overflow:ellipsis;white-space:nowrap}" +
  ".mv-other{display:flex;align-items:center;height:28px;margin-top:6px;border-radius:.5rem;cursor:pointer;transition:background-color 150ms var(--mv-ease,cubic-bezier(.23,1,.32,1))}.mv-other .mv-swatch{margin-left:5px}" +
  "@media(hover:hover){.mv-other:hover{background:var(--mv-float-hover,color-mix(in oklab,currentColor 6%,transparent));color:var(--mv-strong)}}@media(prefers-reduced-motion:reduce){.mv-chip,.mv-other{transition:none}}" +
  "@media(prefers-reduced-motion:reduce){.mv-tool,.mv-in{transition:none}}" +
  "@media(max-width:639px){.mv-card[data-open]{inset:auto 0 0!important;width:auto;max-width:none;max-height:50vh!important;border-width:1px 0 0;border-radius:12px 12px 0 0}}"
