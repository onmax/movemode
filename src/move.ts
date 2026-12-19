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
  /** Handle a plain click on a page control. Return true to keep its normal action instead of selecting it. */
  activate?: (element: Element) => boolean
  /** An element above the page, styled by `MOVE_CSS`, where the tool draws. */
  layer: HTMLElement
  /** A selector that finds the element again in the published page. */
  pathOf: (element: Element) => string
  /** A name a reader recognises, such as `a "Start free"`. */
  labelOf: (element: Element) => string
  /** False for your own interface, so that it can't be selected. */
  isPage: (element: Element) => boolean
  /** Snapping and the marquee run their geometry here, such as the Rust engine from `movemode/engine`. Same results. */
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
  /** Show the page as it was published while `read` runs, for a screenshot. */
  published: <T>(read: () => Promise<T>) => Promise<T>
  /** Run snapping and the marquee through this engine from now on, or in plain JavaScript with `null`. */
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
    far: number
  }
  type Guide = { edge: MoveEdge; toEdge: MoveEdge; to: Element; at: number; from: number; till: number }
  type Spot = { dx: number; dy: number; aligned: Guide[]; over: Element | null }
  type Op = {
    batch?: symbol
    el: Element
    kind: "move" | "shift" | "text" | "remove" | "duplicate" | "style"
    undo: () => void
    redo: () => void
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
    hits: Element[]
    candidates: { el: Element; rect: DOMRect }[]
    packed?: { rects: Float64Array; out: Uint32Array }
  } | null = null
  let engine = env.engine ?? null
  let batch: symbol | undefined
  let press: { x: number; y: number; el: Element | null; under: Element | null; mouse: boolean } | null = null
  let drag: {
    el: Element
    others: ReturnType<typeof lift>[]
    free: boolean
    forced: boolean
    deep: boolean
    straight: boolean
    line: "x" | "y" | null
    origin: { x: number; y: number; w: number; h: number }
    opacity: string
    guides: Guide[]
    base: [number, number]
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
  let busy = false
  const glides = new Set<Animation>()
  const done: Op[] = []
  const undone: Op[] = []
  const shifts = new Map<Element, Spot & { base: [number, number]; inline: string }>()
  // Each deleted element, with its style attribute from before, which undo puts back character for character.
  const removed = new Map<Element, string | null>()
  // Each node of a copy, with the published element it copies, the copy that holds it, and the kinds of edit the node
  // it was copied from had then: the copy carries them, and the source has only the published element.
  const twins = new Map<Element, { of: Element; copy: Element; kinds: Set<Op["kind"]> }>()

  // SAFETY: a page's elements are HTML, SVG or MathML elements, and all three carry style.
  const styleOf = (el: Element) => (el as HTMLElement).style
  function setAttr(el: Element, value: string | null) {
    if (value !== null) return el.setAttribute("style", value)
    // Chromium writes a change made through el.style into the attribute only when something next reads it, so
    // removing the attribute first would leave style="" behind. Reading it settles that write.
    el.getAttribute("style")
    el.removeAttribute("style")
  }
  const ownsText = (el: Element) =>
    Array.from(el.childNodes).some((node) => node.nodeType === 3 && node.nodeValue?.trim())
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
    let el = doc.elementsFromPoint(x, y).find((hit) => env.isPage(hit) && !skip?.contains(hit)) ?? null
    if (!movable(el)) return null
    el = el.closest("svg") ?? el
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

  function among(parent: Element, el: Element, x: number, y: number): Slot {
    const children = parent.children,
      len = children.length
    const boxOf = (child: Element) => (child === el || !env.isPage(child) ? null : visibleBox(child))
    const far = (b: DOMRect) => Math.hypot(Math.max(b.left - x, 0, x - b.right), Math.max(b.top - y, 0, y - b.bottom))
    let bestIdx = -1,
      bestBox: DOMRect | null = null,
      best = Infinity
    for (let n = 0; n < len; n++) {
      const child = children[n]!,
        b = boxOf(child)
      if (!b) continue
      const d = far(b)
      if (d >= best || outOfFlow(child)) continue
      best = d
      bestIdx = n
      bestBox = b
      if (!d) break
    }
    if (bestIdx < 0) {
      const box = parent.getBoundingClientRect()
      return {
        parent,
        before: null,
        line: { x: box.left + 4, y: box.top + 4, w: Math.max(8, box.width - 8), h: 2 },
        far: 0,
      }
    }
    const kid = children[bestIdx]!,
      box = bestBox!
    const find = (from: number, dir: -1 | 1): [DOMRect | undefined, number] => {
      for (let n = from; n >= 0 && n < len; n += dir) {
        const b = boxOf(children[n]!)
        if (b && !outOfFlow(children[n]!)) return [b, n]
      }
      return [undefined, dir > 0 ? len : -1]
    }
    const [prev, prevIdx] = find(bestIdx - 1, -1)
    const [next, nextIdx] = find(bestIdx + 1, 1)
    const beside = (other?: DOMRect) =>
      !!other &&
      Math.min(other.bottom, box.bottom) - Math.max(other.top, box.top) > Math.min(other.height, box.height) / 2
    const across = beside(prev) || beside(next) || (!prev && !next && layoutOf(parent).startsWith("flex row"))
    const mid = (b: DOMRect) => (across ? b.left + b.width / 2 : b.top + b.height / 2)
    const first = (across ? x : y) < mid(box)
    const aligned = (other?: DOMRect) => !!other && (!across || beside(other))
    const reversed = aligned(next) ? mid(next!) < mid(box) : aligned(prev) ? mid(prev!) > mid(box) : false
    const domBefore = first !== reversed
    let before = domBefore ? kid : kid.nextElementSibling
    if (before === el) before = el.nextElementSibling
    const side = domBefore ? prev : next
    const edge = across ? (first ? box.left : box.right) : first ? box.top : box.bottom
    const gap = aligned(side) ? (first ? (across ? side!.right : side!.bottom) : across ? side!.left : side!.top) : null
    const at = gap !== null && (first ? gap <= edge : gap >= edge) ? (gap + edge) / 2 : edge + (first ? -4 : 4)
    const later = (other: DOMRect) =>
      other.top >= box.bottom - 1 || (across && beside(other) && other.left >= box.right - 1)
    let hasLater = first || (!!next && later(next)) || (!!prev && later(prev))
    for (let n = 0; !hasLater && n < len; n++) {
      if (n >= prevIdx && n <= nextIdx) n = nextIdx
      else {
        const b = boxOf(children[n]!)
        if (b && later(b) && !outOfFlow(children[n]!)) hasLater = true
      }
    }
    const lead = drag
      ? { x: drag.origin.x + x - drag.startX, y: drag.origin.y + y - drag.startY }
      : { x: box.right, y: box.bottom }
    const landing = Math.hypot(
      across ? Math.max(0, lead.x - box.right) : Math.max(box.left - x, 0, x - box.right),
      across ? Math.max(box.top - y, 0, y - box.bottom) : Math.max(0, lead.y - box.bottom),
    )
    return {
      parent,
      before,
      line: across ? { x: at - 1, y: box.top, w: 2, h: box.height } : { x: box.left, y: at - 1, w: box.width, h: 2 },
      far: !hasLater ? Math.min(best, landing) : best,
    }
  }

  const alike = (parent: Element, el: Element) =>
    Array.from(parent.children).some(
      (kid) =>
        kid !== el &&
        kid.tagName === el.tagName &&
        (!/^(DIV|SPAN)$/.test(el.tagName) || (el.classList.length > 0 && kid.classList[0] === el.classList[0])),
    )
  function slotAt(x: number, y: number, el: Element, deep: boolean, picked: Element | null): Slot | null {
    const chain: Element[] = []
    for (let node: Element | null = picked ?? doc.body; node && node !== doc.documentElement; node = node.parentElement)
      chain.push(node)
    const home =
      !deep &&
      chain.find((node) => env.isPage(node) && (node === el.parentElement || (accepts(node, el) && alike(node, el))))
    if (home) return among(home, el, x, y)
    for (const node of chain) {
      const box = node.getBoundingClientRect()
      const edge = Math.min(12, box.width / 4, box.height / 4)
      const inner = x > box.left + edge && x < box.right - edge && y > box.top + edge && y < box.bottom - edge
      const outside = node !== doc.body && !!node.parentElement && accepts(node.parentElement, el)
      if (accepts(node, el) && (inner || !outside)) return among(node, el, x, y)
      if (outside) return among(node.parentElement!, el, x, y)
    }
    return null
  }
  const stays = (slot: Slot | null, el: Element) =>
    !slot || (slot.parent === el.parentElement && (slot.before === el || slot.before === el.nextElementSibling))
  const reorders = (slot: Slot | null, el: Element) => (!!slot && !stays(slot, el) && slot.far <= REACH ? slot : null)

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
    const pool = new Map<Element, [boolean, DOMRect]>()
    const add = (node: Element, deep: number, home: boolean) => {
      if (pool.size >= 200 || dragPeers.has(node) || node === el || pool.has(node) || !env.isPage(node)) return
      const r = visibleBox(node)
      if (!r) return
      pool.set(node, [home, r])
      if (deep) for (const kid of node.children) add(kid, deep - 1, home)
    }
    for (
      let node = el.parentElement, up = 0;
      node && node !== doc.documentElement && up < 3;
      node = node.parentElement, up++
    )
      add(node, 2, !up)
    if (pool.size < 200)
      for (
        let node = picked === undefined ? pick(x, y, el) : picked, up = 0;
        node && up < 3;
        node = node.parentElement, up++
      )
        add(node, 1, false)
    // In viewport pixels, with the edges as 0, 1, 2 for start, center, end: what the engine reports too.
    type Lead = { to: Element; i: number; j: number; at: number; from: number; till: number; by: number }
    const guide = (axis: "x" | "y", lead: Lead | null): (Guide & { by: number }) | null => {
      if (!lead) return null
      const across = axis === "x"
      const names: readonly MoveEdge[] = across ? ["left", "center", "right"] : ["top", "middle", "bottom"]
      const s1 = across ? sy : sx
      const { to, i, j, at, from, till, by } = lead
      return {
        edge: names[i]!,
        toEdge: names[j]!,
        to,
        at: at + (across ? sx : sy),
        from: from + s1,
        till: till + s1,
        by,
      }
    }
    const holder = el.parentElement === doc.body ? null : el.parentElement
    const lines = (a: number, b: number) => [a, (a + b) / 2, b]
    const bx = box.x - sx,
      by0 = box.y - sy,
      bx2 = bx + box.w,
      by2 = by0 + box.h
    if (engine) {
      const tos = [...pool.keys()]
      const rects = new Float64Array(tos.length * 5)
      for (const [k, to] of tos.entries()) {
        const [home, r] = pool.get(to)!
        rects.set([r.left, r.top, r.right, r.bottom, +home | (to === holder ? 2 : 0)], k * 5)
      }
      const out = new Float64Array(14)
      const found = engine.snap(rects, tos.length, bx, by0, bx2, by2, reach, HOLD, NEAR, out)
      const read = (n: number) => {
        const [to, i, j, at, from, till, by] = out.subarray(n * 7)
        return found & (1 << n) ? { to: tos[to!]!, i: i!, j: j!, at: at!, from: from!, till: till!, by: by! } : null
      }
      return { x: guide("x", read(0)), y: guide("y", read(1)) }
    }
    const best: { x: (Lead & { apart: number }) | null; y: (Lead & { apart: number }) | null } = { x: null, y: null }
    for (const [to, [home, r]] of pool) {
      // Squared distances, as the engine compares them: no square root to round differently.
      const gx = Math.max(r.left - bx2, 0, bx - r.right),
        gy = Math.max(r.top - by2, 0, by0 - r.bottom),
        apart = gx * gx + gy * gy,
        limit = to === holder ? HOLD : reach
      if ((!home && apart > NEAR * NEAR) || (gx > limit && gy > limit)) continue
      for (const axis of ["x", "y"] as const) {
        const across = axis === "x"
        if ((across ? gx : gy) > limit) continue
        const mine = across ? lines(bx, bx2) : lines(by0, by2)
        const theirs = across ? lines(r.left, r.right) : lines(r.top, r.bottom)
        for (let i = 0; i < 3; i++) {
          for (let j = 0; j < 3; j++) {
            if ((i === 1) !== (j === 1)) continue
            const at = theirs[j]!,
              by = at - mine[i]!,
              lead = best[axis]
            const closer = !lead || Math.abs(by) < Math.abs(lead.by) - 0.5
            const nearer = !!lead && Math.abs(Math.abs(by) - Math.abs(lead.by)) <= 0.5 && apart < lead.apart
            if (Math.abs(by) > limit || !(closer || nearer)) continue
            best[axis] = {
              to,
              i,
              j,
              at,
              from: across ? Math.min(by0, r.top) : Math.min(bx, r.left),
              till: across ? Math.max(by2, r.bottom) : Math.max(bx2, r.right),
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
  function together(elements: Element[], action: (el: Element) => void) {
    batch = Symbol()
    for (const member of elements) action(member)
    batch = undefined
    rev++
    changed()
  }
  function settle(before: Map<Element, DOMRect>) {
    if (still()) return
    for (const [el, was] of before) {
      const now = el.getBoundingClientRect()
      const dx = was.left - now.left,
        dy = was.top - now.top
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) continue
      const [x, y] = translateOf(el)
      const glide = el.animate([{ translate: `${x + dx}px ${y + dy}px` }, { translate: `${x}px ${y}px` }], {
        duration: GLIDE,
        easing: EASE,
      })
      glides.add(glide)
      const landed = () => {
        glides.delete(glide)
        redraw()
      }
      glide.addEventListener("finish", landed)
      glide.addEventListener("cancel", landed)
    }
  }
  function moveTo(el: Element, slot: { parent: Element; before: Element | null }, animate: boolean, from?: DOMRect) {
    const origin = { parent: el.parentNode!, next: el.nextSibling }
    const rects = new Map<Element, DOMRect>()
    if (animate && !still()) {
      for (const parent of el.parentElement === slot.parent ? [slot.parent] : [el.parentElement!, slot.parent])
        for (const mover of flowChildren(parent)) rects.set(mover, mover.getBoundingClientRect())
      rects.set(el, from ?? el.getBoundingClientRect())
    }
    put(el, slot.parent, slot.before)
    settle(rects)
    commit({
      el,
      kind: "move",
      undo: () => put(el, origin.parent, origin.next),
      redo: () => put(el, slot.parent, slot.before),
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
  function applyShift(el: Element, spot: Spot) {
    let shift = shifts.get(el)
    if (!shift) shifts.set(el, (shift = { ...spot, base: translateOf(el), inline: styleOf(el).translate }))
    Object.assign(shift, spot)
    const { dx, dy } = spot
    styleOf(el).translate = dx || dy ? `${shift.base[0] + dx}px ${shift.base[1] + dy}px` : shift.inline
  }
  function shiftBy(el: Element, dx: number, dy: number, landed?: { aligned: Guide[]; over: Element | null }) {
    if (!dx && !dy) return
    const was = shifts.get(el)
    const from: Spot = { dx: was?.dx ?? 0, dy: was?.dy ?? 0, aligned: was?.aligned ?? [], over: was?.over ?? null }
    const to: Spot = {
      dx: from.dx + dx,
      dy: from.dy + dy,
      aligned: landed?.aligned ?? [],
      over: landed ? landed.over : from.over,
    }
    const before = el.getAttribute("style")
    applyShift(el, to)
    const after = el.getAttribute("style")
    commit({
      el,
      kind: "shift",
      undo: () => (applyShift(el, from), setAttr(el, before)),
      redo: () => (applyShift(el, to), setAttr(el, after)),
    })
    if (landed) env.say?.(`Placed ${to.dx}, ${to.dy} from where it was${to.aligned.length ? ", aligned" : ""}`)
  }
  function hide(el: Element, on: boolean) {
    if (on) {
      removed.set(el, el.getAttribute("style"))
      styleOf(el).setProperty("display", "none", "important")
    } else {
      setAttr(el, removed.get(el) ?? null)
      removed.delete(el)
    }
  }
  function remove(el: Element) {
    hide(el, true)
    if (selected === el) selected = null
    commit({ el, kind: "remove", undo: () => hide(el, false), redo: () => hide(el, true) })
    env.say?.(`Deleted ${nameOf(el)}`)
  }
  function duplicate(items: Element[]) {
    const rects = new Map<Element, DOMRect>()
    if (!still())
      for (const el of items)
        for (const kid of flowChildren(el.parentElement!)) rects.set(kid, kid.getBoundingClientRect())
    const copies: Element[] = []
    together(items, (el) => {
      // SAFETY: a deep clone of an element is an element.
      const copy = el.cloneNode(true) as Element
      const from = [el, ...el.querySelectorAll("*")]
      for (const [i, node] of [copy, ...copy.querySelectorAll("*")].entries()) {
        const source = from[i]!
        const kinds = new Set(twins.get(source)?.kinds)
        for (const op of done) if (op.el === source && op.kind !== "duplicate") kinds.add(op.kind)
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
      el.after(copy)
      const at = { parent: copy.parentNode!, next: copy.nextSibling }
      if (rects.has(el)) rects.set(copy, rects.get(el)!)
      copies.push(copy)
      commit({ el: copy, kind: "duplicate", undo: () => copy.remove(), redo: () => put(copy, at.parent, at.next) })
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

  function editText(el: Element) {
    if (!editable(el) || editing) return
    // SAFETY: a page's elements are HTML, SVG or MathML elements, and all three can take focus.
    const host = el as HTMLElement
    const before = Array.from(el.childNodes)
    const was = el.innerHTML
    const attr = el.getAttribute("contenteditable")
    el.replaceChildren(...before.map((node) => node.cloneNode(true)))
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
    const textsOf = (range: Range) => {
      const texts: Text[] = []
      const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode() as Text | null; node; node = walker.nextNode() as Text | null)
        if (
          node.length &&
          range.intersectsNode(node) &&
          !(node === range.startContainer && range.startOffset === node.length) &&
          !(node === range.endContainer && range.endOffset === 0)
        )
          texts.push(node)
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
    function format(kind: string, href = "", range = current()) {
      if (!range) return
      if (kind === "a" && range.collapsed) {
        const link = markOf(range.startContainer, "a")
        if (link) range.selectNodeContents(link)
      }
      if (range.collapsed) return
      const { endContainer: last, endOffset: lastAt } = range
      if (last.nodeType === 3 && lastAt > 0 && lastAt < (last as Text).length) (last as Text).splitText(lastAt)
      const { startContainer: first, startOffset: firstAt } = range
      if (first.nodeType === 3 && firstAt > 0 && firstAt < (first as Text).length)
        range.setStartBefore((first as Text).splitText(firstAt))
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
      if (!keep || !textOf(el) || el.innerHTML === was) el.replaceChildren(...before)
      else {
        const after = Array.from(el.childNodes)
        commit({
          el,
          kind: "text",
          undo: () => el.replaceChildren(...before),
          redo: () => el.replaceChildren(...after),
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
    // Most computed colors are opaque rgb(), which needs no drawing; a canvas reads every other one the same way.
    if (color === "rgba(0, 0, 0, 0)") return "#00000000"
    const rgb = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(color)
    if (rgb)
      return `#${rgb
        .slice(1)
        .map((n) => (+n).toString(16).padStart(2, "0"))
        .join("")}`
    ink ??= new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true })!
    ink.clearRect(0, 0, 1, 1)
    ink.fillStyle = color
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
  const styled = new Map<Element, Set<string>>()
  const targets = () => (selected ? [selected, ...peers] : [])
  function preview(prop: string, value: string, els = targets()) {
    if (gesture && gesture.prop !== prop) endGesture(true)
    gesture ??= { prop, els, before: els.map((el) => el.getAttribute("style")) }
    for (const el of gesture.els) styleOf(el).setProperty(prop, value)
    panelFor = barFor = null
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
      commit({ el, kind: "style", undo: () => setAttr(el, before[i]!), redo: () => setAttr(el, after[i]!) })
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
    if (!/^[a-z-]{1,40}$/.test(prop) || !CSS.supports(prop, value)) return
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
      [...Object.values(FIELDS).flatMap((fields) => fields.map(({ prop }) => prop)), ...BOXED]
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
    // A page of thousands of elements still opens the palette at once: only its first 1500 are read.
    const all = doc.body.getElementsByTagName("*")
    for (let i = 0; i < Math.min(all.length, 1500); i++) {
      const el = all[i]!
      if (!env.isPage(el) || !el.checkVisibility({ visibilityProperty: true })) continue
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
      attributeFilter: ["style", "class"],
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
  /** Where a row `w` × `h` goes so that it doesn't cover the element at `r`: above its left edge, else below, else beside. */
  // The move tab: its visible height, and how far its edge tucks beneath the card.
  const TAB = 22,
    TUCK = 9
  function rowSpot(r: DOMRect, w: number, h: number): [number, number] {
    const keep = (x: number, y: number): [number, number] => [
      Math.max(8, Math.min(innerWidth - w - 8, x)),
      Math.max(8, Math.min(innerHeight - h - 8, y)),
    ]
    // Above or below, the move tab hangs between the row and the selection, so the row keeps room for it.
    const gap = 4 + TAB
    const order = [
      keep(r.left, r.top - gap - h),
      keep(r.left, r.bottom + gap),
      keep(r.right + 8, r.top),
      keep(r.left - 8 - w, r.top),
    ]
    const cover = ([x, y]: [number, number]) =>
      Math.max(0, Math.min(x + w, r.right) - Math.max(x, r.left)) *
      Math.max(0, Math.min(y + h, r.bottom) - Math.max(y, r.top))
    return order.reduce((least, it) => (cover(it) < cover(least) ? it : least))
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
  const isFlow = (el: Element) => env.isPage(el) && shown(el) && !outOfFlow(el)
  const nextFlow = (n: Element | null) => {
    while (n && !isFlow(n)) n = n.nextElementSibling
    return n
  }
  const sizeOf = (el: HTMLElement, key: string) => {
    let s = sizes.get(key)
    if (!s) {
      // Measured where nothing squeezes it, so a bar last drawn at the right edge isn't measured narrower.
      el.style.cssText = ""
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
      sizes.clear()
      return
    }
    qBoxes.length = qTags.length = 0
    const flush = () => {
      const kids = fx.children
      let i = 0
      const slot = (cls: string) => {
        const el = (kids[i++] as HTMLElement | undefined) ?? fx.appendChild(make("div", cls))
        el.className = cls
        return el
      }
      for (const [cls, left, top, w, h] of qBoxes) {
        const el = slot(cls)
        if (el.firstChild) el.textContent = ""
        el.style.cssText = `left:${left}px;top:${top}px;width:${Math.max(0, w)}px;height:${Math.max(0, h)}px`
      }
      for (const [text, x, y, cls = "mv-tag"] of qTags) {
        const el = slot(cls)
        if (el.textContent !== text) el.textContent = text
        const [tw, th] = sizeOf(el, `t${text.replace(/\d/g, "0")}`)
        el.style.cssText = `left:${Math.max(2, Math.min(innerWidth - tw - 2, x))}px;top:${Math.max(2, Math.min(innerHeight - th - 2, y))}px`
      }
      while (i < kids.length) (kids[i++] as HTMLElement).style.display = "none"
      const row = !selected || !!drag || !!marquee || peers.length > 0
      if (bar.hidden !== row) bar.hidden = row
      // While the bar is away, an open panel stays where it was.
      if (card.hidden !== (row && panel.hidden)) card.hidden = !card.hidden
      if (nav.hidden !== (row || card.hidden)) nav.hidden = !nav.hidden
    }
    if (marquee) {
      const { box, hits } = marquee
      drawBox("mv-marquee", box.x, box.y, box.width, box.height)
      for (const el of hits) outline(el, "mv-sel")
      return flush()
    }
    for (const el of peers) outline(el, "mv-sel")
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
        const r = drag.el.getBoundingClientRect()
        const total = shifts.get(drag.el)
        const dx = (total?.dx ?? 0) + drag.dx,
          dy = (total?.dy ?? 0) + drag.dy
        for (const guide of drag.guides) {
          const upright = /^(left|center|right)$/.test(guide.edge)
          outline(guide.to, "mv-snap")
          if (upright)
            drawBox("mv-guide", guide.at - scrollX, guide.from - scrollY - 8, 1, guide.till - guide.from + 16)
          else drawBox("mv-guide", guide.from - scrollX - 8, guide.at - scrollY, guide.till - guide.from + 16, 1)
        }
        drawTag(`${dx < 0 ? "←" : "→"} ${Math.abs(dx)}  ${dy < 0 ? "↑" : "↓"} ${Math.abs(dy)}`, r.left, r.bottom + 6)
      } else if (drag.slot) {
        const { line, parent } = drag.slot
        if (parent !== drag.el.parentElement) {
          const r = outline(parent, "mv-into")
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
    const r = outline(selected, "mv-sel")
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
    // A max-height from a smaller room last frame may have cut the panel.
    return [card.offsetWidth, card.offsetHeight - panelBody.clientHeight + panelBody.scrollHeight]
  }
  const isSheet = () => innerWidth < 640 && !panel.hidden
  // True while the panel is opened and folded again only to measure it, so that no frame is asked for.
  let probing = false
  let openFor: { els: Element[]; rev: number; size: [number, number] } | null = null
  /** The card's size with the style panel open, for the selection as it is now: measured once per change, then kept. */
  function openSize(): [number, number] {
    const els = targets()
    if (openFor?.rev === rev && openFor.els.length === els.length && openFor.els.every((el, i) => el === els[i]))
      return openFor.size
    probing = true
    panelOpen = true
    fillPanel()
    card.style.cssText = ""
    const size: [number, number] = [
      card.offsetWidth,
      card.offsetHeight - panelBody.clientHeight + panelBody.scrollHeight,
    ]
    panelOpen = false
    fillPanel()
    probing = false
    openFor = { els, rev, size }
    return size
  }
  // Where the open panel goes: up or down from its row, or beside the selection. Chosen when it opens, kept while it fits whole.
  let openDir: { mode: string; above: boolean; el: Element | null } | null = null
  function placeCard(r: DOMRect, size: [number, number] | null) {
    if (card.hidden) return
    // Closed, the card is placed for the open panel, so that opening Style grows it in place and moves nothing.
    const full = panelOn && panel.hidden && !pinned && !bar.hidden && innerWidth >= 640 ? openSize() : null
    const navW = nav.offsetWidth,
      navH = nav.offsetHeight
    if (isSheet()) {
      card.style.cssText = ""
      const top = card.getBoundingClientRect().top
      nav.toggleAttribute("data-top", true)
      return void (nav.style.cssText = `left:8px;top:${Math.max(0, top - TAB)}px`)
    }
    if (!size) {
      // Shown this frame: measured where nothing squeezes it.
      card.style.cssText = ""
      size = [card.offsetWidth, card.offsetHeight - panelBody.clientHeight + panelBody.scrollHeight]
    }
    // The card never runs past the screen: a panel taller than the room scrolls under the row.
    const room = innerHeight - 16 - TAB
    const open = !panel.hidden || !!full
    const [closedW, closedH] = size
    if (full) size = full
    const w = size[0],
      h = Math.min(size[1], room)
    // The row is the bar alone: its width without the panel's, so that it sits where it sat before the panel opened.
    const rowH = bar.hidden ? 0 : bar.offsetHeight + 2
    const first = bar.firstElementChild?.getBoundingClientRect(),
      last = bar.lastElementChild?.getBoundingClientRect()
    const rowW = open && !bar.hidden && first && last ? last.right - first.left + 10 : w
    let x: number,
      y: number,
      tall: number,
      up = false,
      left = false
    if (pinned) {
      x = Math.max(8, Math.min(innerWidth - w - 8, pinned[0]))
      y = Math.max(8, Math.min(innerHeight - h - 8 - TAB, pinned[1]))
      tall = h
      openDir = null
    } else {
      const [rx, ry] = rowSpot(r, rowW, rowH)
      if (!open) [x, y, tall] = [rx, ry, h]
      else {
        const above = ry + rowH <= r.top + 1
        const roomUp = ry + rowH - 8,
          roomDown = innerHeight - 8 - TAB - ry
        // Whole panel first: grown from the row up or down, else beside the selection; only a panel taller than the
        // screen is cut, and scrolls.
        const enough = (space: number) => space >= Math.min(h, 120)
        const fits = (mode: string) =>
          mode === "up"
            ? roomUp >= h && size![1] <= room
            : mode === "down"
              ? roomDown >= h && size![1] <= room
              : mode === "right"
                ? r.right + 8 + w <= innerWidth - 8
                : mode === "left"
                  ? r.left - 8 - w >= 8
                  : mode === "cutUp"
                    ? enough(roomUp)
                    : enough(roomDown)
        if (!openDir || openDir.el !== selected || openDir.above !== above || !fits(openDir.mode)) {
          // Away from the selection first: a panel grown toward it would cover it, so that comes after the sides.
          const modes = above
            ? ["up", "right", "left", "down", "cutUp", "cutDown"]
            : ["down", "right", "left", "up", "cutDown", "cutUp"]
          openDir = { above, el: selected, mode: modes.find(fits) ?? (roomUp > roomDown ? "cutUp" : "cutDown") }
        }
        const mode = openDir.mode
        left = mode === "left" || (mode !== "right" && rx + w > innerWidth - 8)
        if (mode === "right" || mode === "left") {
          x = mode === "right" ? r.right + 8 : r.left - 8 - w
          // Beside, the card starts level with the selection's top, not with the row's spot above or below it.
          y = Math.max(8, Math.min(innerHeight - 8 - TAB - h, r.top))
          tall = h
        } else {
          up = mode === "up" || mode === "cutUp"
          tall = Math.min(h, up ? roomUp : roomDown)
          x = Math.max(8, left ? rx + rowW - w : rx)
          y = up ? ry + rowH - tall : ry
        }
      }
    }
    if (!open) openDir = null
    card.toggleAttribute("data-up", up)
    card.toggleAttribute("data-left", left)
    // Closed, the card is its row alone, kept on the corner the open card will grow from.
    const cx = full && left ? x + w - closedW : x,
      cy = full && up ? y + tall - closedH : y,
      cw = full ? closedW : w,
      ch = full ? closedH : tall
    card.style.cssText = `left:${cx}px;top:${cy}px;max-height:${!full && tall < h ? tall : room}px`
    // The moves hang as a tab, centred on the row's buttons, from the row's outer edge: opposite where the panel opens,
    // which is the side facing the selection. Only when that side is off screen does it flip.
    const firstNow = bar.firstElementChild?.getBoundingClientRect(),
      lastNow = bar.lastElementChild?.getBoundingClientRect()
    const mid = !bar.hidden && firstNow && lastNow ? (firstNow.left + lastNow.right) / 2 : cx + cw / 2
    const ax = Math.max(0, Math.min(innerWidth - navW, mid - navW / 2))
    const below: [number, number] = [ax, cy + ch - TUCK],
      above: [number, number] = [ax, cy - TAB]
    const inView = ([, sy]: [number, number]) => sy >= 0 && sy + navH <= innerHeight
    const rowOnTop = open ? !up : cy + ch / 2 > (r.top + r.bottom) / 2
    const hangTop = rowOnTop ? inView(above) || !inView(below) : !inView(below) && inView(above)
    const [nx, ny] = hangTop ? above : below
    nav.toggleAttribute("data-top", hangTop)
    nav.style.cssText = `left:${nx}px;top:${ny}px`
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
  }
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
    edgesFor = {
      el,
      rev,
      // Width and height do nothing on an inline box, so it gets no handles.
      sized: REPLACED.test(el.tagName) || style.display !== "inline",
      content: style.boxSizing !== "border-box",
      pad: four("padding"),
      border: four("border", "-width"),
      margin: four("margin").map((n) => Math.max(0, n)),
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
  function zoneAt(x: number, y: number): Zone | null {
    if (!canvasOn()) return null
    const r = selected!.getBoundingClientRect()
    const { sized, pad, border, margin } = edgesOf(selected!)
    if (sized)
      for (const [dir, hx, hy] of handlesOf(r))
        if (Math.abs(x - hx) <= HANDLE / 2 + 1 && Math.abs(y - hy) <= HANDLE / 2 + 1) return { kind: "size", dir }
    const inside = x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
    // How far into each side's band the pointer is, from the border inward for padding and outward for margin.
    const depth = inside
      ? [y - r.top - border[0]!, r.right - border[1]! - x, r.bottom - border[2]! - y, x - r.left - border[3]!]
      : [
          x >= r.left && x <= r.right ? r.top - y : -1,
          y >= r.top && y <= r.bottom ? x - r.right : -1,
          x >= r.left && x <= r.right ? y - r.bottom : -1,
          y >= r.top && y <= r.bottom ? r.left - x : -1,
        ]
    const band = inside ? pad : margin
    let best: Side | null = null
    for (const side of [0, 1, 2, 3] as const) {
      const d = depth[side]!
      if (d >= 0 && d <= Math.max(band[side]!, GRAB) && (best === null || d < depth[best]!)) best = side
    }
    return best === null ? null : { kind: inside ? "padding" : "margin", side: best }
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
    surface.style.cursor = cursorOf(at)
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
    const r = el.getBoundingClientRect()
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
    if (z.kind === "size") {
      const by = alt ? 2 : 1
      const sx = z.dir.includes("e") ? 1 : z.dir.includes("w") ? -1 : 0
      const sy = z.dir.includes("s") ? 1 : z.dir.includes("n") ? -1 : 0
      let w = w0 + sx * dx * by,
        h = h0 + sy * dy * by
      if (shift && sx && sy && w0 && h0) {
        if (Math.abs(w / w0) > Math.abs(h / h0)) h = (w * h0) / w0
        else w = (h * w0) / h0
      }
      const { pad, border, content } = edges
      const extraW = content ? pad[1]! + pad[3]! + border[1]! + border[3]! : 0
      const extraH = content ? pad[0]! + pad[2]! + border[0]! + border[2]! : 0
      const cw = Math.max(1, Math.round(w - extraW)),
        ch = Math.max(1, Math.round(h - extraH))
      if (sx) set("width", cw)
      if (sy) set("height", ch)
      canvas.size = [sx ? cw + extraW : w0, sy ? ch + extraH : h0]
    } else {
      const { side, kind } = z
      // Padding grows as its edge moves inward, margin as it moves outward.
      const out = (side === 0 || side === 3 ? -1 : 1) * (side % 2 ? dx : dy)
      const was = (kind === "padding" ? edges.pad : edges.margin)[side]!
      const value = Math.max(0, Math.round(was + (kind === "padding" ? -out : out)))
      for (const s of linkedSides(kind === "padding" ? edges.pad : edges.margin, side, shift, alt))
        set(`${kind}-${SIDES[s]}`, value)
    }
    surface.style.cursor = cursorOf(z)
    edgesFor = panelFor = barFor = null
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
    commit({ el, kind: "style", undo: () => setAttr(el, before), redo: () => setAttr(el, after) })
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
    redraw()
    fillPanel()
    env.onChange?.({
      rev,
      undo: done.length > 0,
      redo: undone.length > 0,
      changed: touched().length,
      selected: selected && nameOf(selected),
    })
  }
  function select(el: Element | null, climb?: Element[]) {
    climbed = climb ?? []
    editing?.finish(true)
    peers = []
    selected = el
    el?.scrollIntoView({ block: "nearest", inline: "nearest" })
    changed()
  }

  let dragPeers = new Set<Element>(),
    dragFloating = false,
    dragDx = 0,
    dragDy = 0,
    dragFaded = false
  // Each lifted element's style attribute from before the drag, put back exactly when it ends.
  const dragKept: [Element, string | null][] = []

  function lift(el: Element) {
    const style = styleOf(el)
    dragKept.push([el, el.getAttribute("style")])
    const base = translateOf(el)
    const isStatic = getComputedStyle(el).position === "static"
    const rect = el.getBoundingClientRect()
    const origin = { x: rect.left + scrollX, y: rect.top + scrollY, w: rect.width, h: rect.height }
    style.setProperty("transition", "none", "important")
    style.setProperty("pointer-events", "none", "important")
    style.setProperty("will-change", "translate")
    if (isStatic) style.setProperty("position", "relative")
    style.setProperty("z-index", "2147483000")
    return { el, base, origin, opacity: style.getPropertyValue("opacity") }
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
    drag = {
      ...lift(el),
      others: peers.map(lift),
      free: false,
      forced: false,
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
    scroller = requestAnimationFrame(autoScroll)
  }
  function holdKeys(e: PointerEvent | KeyboardEvent) {
    if (!drag) return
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
      for (const { el, base } of [drag, ...drag.others])
        styleOf(el).translate = `${base[0] + drag.dx}px ${base[1] + drag.dy}px`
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
      if (scrollY !== was) updateDrag(drag.x, drag.y)
    }
    scroller = requestAnimationFrame(autoScroll)
  }
  function endDrag(keep: boolean) {
    if (!drag) return
    const { el, free, slot, dx, dy, guides, others } = drag
    cancelAnimationFrame(scroller)
    const left = !(keep && free) && !still() ? el.getBoundingClientRect() : undefined
    const members = [el, ...others.map((other) => other.el)]
    const over = new Map<Element, Element | null>()
    if (keep && free) {
      for (const member of members) {
        const rect = member.getBoundingClientRect()
        const x = rect.left + rect.width / 2
        const y = rect.top + rect.height / 2
        if (member.parentElement && !within(member.parentElement, x, y)) over.set(member, pick(x, y, member))
      }
    }
    drag = null
    dragPeers.clear()
    delete surface.dataset.drag
    // Back where it started without a transition, then with the page's own, so that nothing glides back.
    for (const [member, attr] of dragKept) {
      setAttr(member, attr)
      styleOf(member).setProperty("transition", "none", "important")
    }
    el.getBoundingClientRect()
    for (const [member, attr] of dragKept) setAttr(member, attr)
    dragKept.length = 0
    const place = (member: Element) =>
      shiftBy(member, dx, dy, { aligned: member === el ? guides : [], over: over.get(member) ?? null })
    if (keep && free && others.length && (dx || dy)) together(members, place)
    else if (keep && free) place(el)
    else if (keep && slot) moveTo(el, slot, true, left)
    else if (left) settle(new Map([[el, left]]))
    changed()
  }

  const within = (el: Element, x: number, y: number) => {
    const r = el.getBoundingClientRect()
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
  }
  const blank = (el: Element) =>
    el.children.length > 0 && !ownsText(el) && !REPLACED.test(el.tagName) && !el.matches("a,[role=button]")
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
      for (const el of doc.body.querySelectorAll("*")) {
        const rect = el.getBoundingClientRect()
        if (
          rect.top < innerHeight &&
          rect.bottom > 0 &&
          rect.left < innerWidth &&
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
    const hits: Element[] = []
    let packed = marquee?.packed
    if (engine && candidates.length <= engine.capacity) {
      if (!packed) {
        // The fifth number is the index just past the candidate's last descendant among the candidates.
        const rects = new Float64Array(candidates.length * 5)
        const open: number[] = []
        for (const [i, { el, rect }] of candidates.entries()) {
          while (open.length && !candidates[open.at(-1)!]!.el.contains(el)) rects[open.pop()! * 5 + 4] = i
          open.push(i)
          rects.set([rect.left, rect.top, rect.right, rect.bottom, candidates.length], i * 5)
        }
        packed = { rects, out: new Uint32Array(candidates.length) }
      }
      const { rects, out } = packed
      const found = engine.enclosed(rects, candidates.length, box.left, box.top, box.right, box.bottom, out)
      for (const i of out.subarray(0, found)) hits.push(candidates[i]!.el)
    } else
      for (const { el, rect } of candidates) {
        if (
          rect.left >= box.left &&
          rect.top >= box.top &&
          rect.right <= box.right &&
          rect.bottom <= box.bottom &&
          !hits.at(-1)?.contains(el)
        )
          hits.push(el)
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
    if (press || hoverCanvas(e.clientX, e.clientY)) return
    const hit = pick(e.clientX, e.clientY)
    const over = hit && !blank(hit) ? hit : null
    surface.style.cursor = over ? "grab" : "crosshair"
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
      const { hits } = marquee
      marquee = null
      return choose(hits)
    }
    const item = was.under
    if (item && e.shiftKey) {
      const items = selected ? [selected, ...peers] : []
      const rest = items.filter((other) => !other.contains(item) && !item.contains(other))
      return choose(items.includes(item) ? rest : [...rest, item])
    }
    if (item && env.activate?.(item)) return choose([])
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
    if (from instanceof Element && !root.contains(from) && !env.isPage(from)) return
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
      if (peers.length) together([selected, ...peers], (item) => shiftBy(item, dx * by, dy * by))
      else if (e.altKey || outOfFlow(selected)) shiftBy(selected, dx * by, dy * by)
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
    rev++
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
    if (!source.length || drag || marquee) return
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
  const touched = () => Array.from(new Set(done.map((op) => op.el)))
  function layoutOf(parent: Element) {
    const style = getComputedStyle(parent)
    if (style.display.includes("flex"))
      return `flex ${style.flexDirection.replace("-", " ")}${style.flexWrap === "nowrap" ? "" : ", wraps"}`
    if (style.display.includes("grid"))
      return `grid, ${style.gridTemplateColumns.split(" ").filter(Boolean).length} columns`
    return style.display.startsWith("table") ? "table" : "block"
  }
  function placeOf(el: Element) {
    const parent = el.parentElement!
    const kids = Array.from(parent.children).filter(
      (kid) =>
        env.isPage(kid) &&
        !removed.has(kid) &&
        !/^(script|style|template|link|meta|noscript|base|title)$/i.test(kid.localName),
    )
    const at = kids.indexOf(el)
    return {
      parent,
      kids,
      index: at + 1,
      of: kids.length,
      after: kids[at - 1],
      before: kids[at + 1],
      layout: layoutOf(parent),
    }
  }
  const pageBox = (el: Element) => {
    const r = el.getBoundingClientRect()
    // The schema's bound, so a box far down a very long page is still a valid change.
    const px = (n: number) => Math.max(-1_000_000, Math.min(1_000_000, Math.round(n)))
    return { x: px(r.left + scrollX), y: px(r.top + scrollY), w: px(r.width), h: px(r.height) }
  }
  function changes(): MoveEntry[] {
    finishEdits(true)
    const did = (el: Element, kind: Op["kind"]) =>
      !!twins.get(el)?.kinds.has(kind) || done.some((op) => op.el === el && op.kind === kind)
    // A copy also holds what was done inside the element it copies. A deleted copy leaves nothing to make, and neither
    // does what it holds.
    const els = [
      ...new Set(
        touched().flatMap((el) =>
          twins.get(el)?.copy === el
            ? [el, ...[...el.querySelectorAll("*")].filter((node) => twins.get(node)?.kinds.size || removed.has(node))]
            : [el],
        ),
      ),
    ].filter((el) => {
      const copy = twins.get(el)?.copy
      return !copy || !removed.has(copy)
    })
    if (!els.length) return []
    // onChange fires while a drop still glides into place, and the boxes are of where things land. Setting the time,
    // unlike finish(), sends no finish event when the time is set back before the next frame.
    const gliding = [...glides].map((glide) => [glide, glide.currentTime] as const)
    for (const [glide] of gliding) glide.currentTime = GLIDE
    const at = { x: scrollX, y: scrollY }
    const now = new Map(
      els.map((el) => {
        const gone = removed.has(el)
        const shift = shifts.get(el)
        const copied = twins.get(el)?.copy === el
        return [
          el,
          {
            parent: el.parentElement!,
            place: did(el, "move") && !gone && !copied ? placeOf(el) : null,
            copy: copied ? placeOf(el) : null,
            style: did(el, "style") ? styleNow(el) : null,
            box: gone ? null : pageBox(el),
            text: did(el, "text") ? textOf(el) : "",
            format: did(el, "text") ? markdownOf(el) : null,
            gone,
            dx: shift?.dx ?? 0,
            dy: shift?.dy ?? 0,
            aligned: shift?.aligned ?? [],
            over: shift?.over ?? null,
          },
        ] as const
      }),
    )
    for (const op of done.toReversed()) op.undo()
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
    const entries = els.flatMap((el): MoveEntry[] => {
      const is = now.get(el)!
      const twin = twins.get(el)
      const src = source(el)
      const wasPlace = is.place ? placeOf(src) : null
      const retexted = did(el, "text")
      const wasText = textOf(src, retexted ? 2000 : 200)
      const wasFormat = retexted ? markdownOf(src) : null
      const same = (a?: Element, b?: Element) => a === (b && source(b))
      const style = is.style ? styleRecord(src, is.style) : []
      const moved =
        !!wasPlace &&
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
    })
    for (const op of done) op.redo()
    scrollTo(at.x, at.y)
    for (const [glide, time] of gliding) glide.currentTime = time
    return entries
  }
  async function published<T>(read: () => Promise<T>) {
    finishEdits(true)
    for (const glide of glides) glide.finish()
    const at = { x: scrollX, y: scrollY }
    busy = true
    for (const op of done.toReversed()) op.undo()
    try {
      return await read()
    } finally {
      for (const op of done) op.redo()
      busy = false
      scrollTo(at.x, at.y)
    }
  }
  function revert(el: Element) {
    for (const op of done.toReversed()) op.undo()
    // Putting a copy back takes it off the page with everything done inside it.
    const rest = done.filter((op) => op.el !== el && twins.get(op.el)?.copy !== el)
    done.length = undone.length = 0
    for (const op of rest) {
      op.redo()
      done.push(op)
    }
    historyChanged()
  }
  function reset() {
    press = marquee = zone = null
    endDrag(false)
    finishEdits(false)
    for (const op of done.toReversed()) op.undo()
    done.length = undone.length = 0
    peers = []
    selected = hovered = null
    rev++
    changed()
  }

  const onScroll = (e?: Event) => {
    if (e?.type === "resize") {
      sizes.clear()
      barFor = null
    }
    if (selected || hovered || drag || marquee || editing || glides.size) redraw()
  }
  function start() {
    if (active) return
    active = true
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
    finishEdits(true)
    endDrag(false)
    active = false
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
  ".mv-surface{position:fixed;inset:0;pointer-events:auto;cursor:default;user-select:none;touch-action:pan-x pan-y pinch-zoom}.mv-surface[data-drag]{cursor:grabbing!important;touch-action:none}" +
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
  ".mv-nav{position:fixed;top:0;left:0;box-sizing:border-box;display:flex;align-items:center;gap:0;padding:8px 1px 0;border:1px solid var(--mv-nav-ring,rgb(0 0 0/12%));border-radius:8px;background:var(--mv-nav-bg,#fff);color:var(--mv-nav-ink,#525252);color-scheme:light;font:500 12px/16px ui-sans-serif,system-ui,sans-serif;pointer-events:auto;user-select:none}.mv-nav[data-top]{padding:0 1px 8px}.mv-card[data-up]{flex-direction:column-reverse}.mv-card[data-up] .mv-panel{box-shadow:inset 0 -1px var(--mv-ring)}.mv-card[data-left] .mv-bar{justify-content:flex-end}" +
  ".mv-bar{display:flex;flex:none;align-items:center;gap:2px;padding:4px;font:500 12px/1 ui-sans-serif,system-ui,sans-serif;cursor:grab}" +
  ":is(.mv-bar,.mv-nav) button,.mv-seg button{all:unset;box-sizing:border-box;position:relative;display:inline-flex;flex:none;align-items:center;justify-content:center;min-width:28px;height:28px;padding:0 8px;border-radius:8px;cursor:pointer;transition:background-color 150ms var(--mv-ease,cubic-bezier(.23,1,.32,1)),color 150ms var(--mv-ease,cubic-bezier(.23,1,.32,1))}" +
  ":is(.mv-bar,.mv-nav) [data-do]{width:28px;padding:0}:is(.mv-bar,.mv-nav) button::before{content:'';position:absolute;inset:-5px 0}" +
  "@media(hover:hover){:is(.mv-bar,.mv-nav) button:not(:disabled,[aria-pressed=true],[aria-expanded=true]):hover{background:var(--mv-pill-hover,rgb(255 255 255/8%));color:var(--mv-pill-ink-hover,#fafafa)}}" +
  ":is(.mv-bar,.mv-nav) button:is([aria-pressed=true],[aria-expanded=true]){background:var(--mv-pill-on,#fafafa);color:var(--mv-pill-on-ink,#0a0a0a)}" +
  ":is(.mv-bar,.mv-nav) button:focus-visible{outline:1px solid var(--mv-pill-focus,rgb(255 255 255/45%));outline-offset:-1px}" +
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
  "@media(hover:hover){.mv-nav button:not(:disabled):hover{background:rgb(0 0 0/6%);color:#0a0a0a}}.mv-nav button:focus-visible{outline-color:rgb(0 0 0/45%)}" +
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
