// Runs in the benchmark page. `window.movemodeSource` holds the built functions as text, the way a host embeds them.
const { createMoveTool, createTargets, css } = window.movemodeSource
const nativeRaf = window.requestAnimationFrame.bind(window)
let rafMs = 0
window.requestAnimationFrame = (callback) =>
  nativeRaf((time) => {
    const from = performance.now()
    callback(time)
    rafMs += performance.now() - from
  })

function mount() {
  const targets = createTargets()
  const host = document.createElement("bench-host")
  host.attachShadow({ mode: "open" }).innerHTML = `<style>${css}</style><div class="layer"></div>`
  document.documentElement.append(host)
  const tool = createMoveTool({
    layer: host.shadowRoot.querySelector(".layer"),
    pathOf: (element) => targets.pathOf(element),
    labelOf: targets.labelOf,
    isPage: (element) => element !== host,
    engine: window.movemodeEngine,
  })
  return { tool, host }
}

let tool, host, surface

const fire = (type, x, y, init) =>
  surface.dispatchEvent(
    new PointerEvent(type, {
      clientX: x,
      clientY: y,
      button: 0,
      buttons: type === "pointerup" ? 0 : 1,
      pointerType: "mouse",
      pointerId: 1,
      bubbles: true,
      ...init,
    }),
  )
const key = (name, init) =>
  window.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init }))
const center = (el) => {
  const r = el.getBoundingClientRect()
  return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }
}
const frameDone = () => new Promise((resolve) => nativeRaf(resolve))

// What the tool shows after each step, folded into one number. Two builds that behave alike give the same number.
let trace = 0
let lines = 0
let guides = 0
const note = (text) => {
  for (let i = 0; i < text.length; i++) trace = Math.imul(trace ^ text.charCodeAt(i), 16777619) >>> 0
}
function look() {
  const seen = []
  for (const el of host.shadowRoot.querySelectorAll(".mv-fx > *, .mv-bar")) {
    if (!el.checkVisibility()) continue
    const r = el.getBoundingClientRect()
    const off = Array.from(el.querySelectorAll("button:disabled"), (button) => button.dataset.do).join()
    seen.push(
      `${el.className}|${Math.round(r.left)},${Math.round(r.top)},${Math.round(r.width)},${Math.round(r.height)}|${el.textContent}|${off}`,
    )
  }
  if (seen.some((item) => item.startsWith("mv-line"))) lines++
  if (seen.some((item) => item.startsWith("mv-guide"))) guides++
  note(seen.sort().join(";"))
}
const noteChanges = () => note(JSON.stringify(tool.changes().map((entry) => entry.change)))

/** One frame of work: the event handler, the tool's animation frame, and the layout its writes left dirty. */
async function step(run) {
  rafMs = 0
  const t0 = performance.now()
  run()
  const t1 = performance.now()
  await frameDone()
  const t2 = performance.now()
  void document.body.offsetWidth
  const t3 = performance.now()
  look()
  return { handler: t1 - t0, draw: rafMs, flush: t3 - t2, total: t1 - t0 + rafMs + (t3 - t2) }
}

/** A zigzag down a box, kept away from the edges that scroll the page during a drag. */
function path(box, count) {
  const points = []
  const top = Math.max(70, box.top),
    bottom = Math.min(innerHeight - 70, box.bottom)
  for (let i = 0; i < count; i++) {
    const t = i / (count - 1)
    const x = box.left + box.width * (0.5 + 0.46 * Math.sin(t * Math.PI * 6))
    points.push({ x: Math.round(x), y: Math.round(top + (bottom - top) * t) })
  }
  return points
}

async function settle(top = 0) {
  trace = 2166136261
  lines = guides = 0
  key("Escape")
  key("Escape")
  scrollTo(0, top)
  await frameDone()
  await frameDone()
}

async function dragOver(el, area, count, init) {
  const from = center(el)
  fire("pointermove", from.x, from.y, { buttons: 0 })
  fire("pointerdown", from.x, from.y, init)
  const samples = []
  for (const point of path(area.getBoundingClientRect(), count))
    samples.push(await step(() => fire("pointermove", point.x, point.y, init)))
  const drop = await step(() => fire("pointerup", 0, 0, init))
  noteChanges()
  tool.undo()
  await frameDone()
  return { samples, drop: drop.total, trace, lines, guides }
}

const STEPS = 180
const grid = () => document.querySelector("#s0 .grid")
const list = () => document.querySelector("#list")

window.bench = {
  open() {
    ;({ tool, host } = mount())
    tool.start()
    surface = host.shadowRoot.querySelector(".mv-surface")
    // A synthetic pointer has no id the browser knows, so capture would throw.
    surface.setPointerCapture = () => {}
  },
  async hover() {
    await settle()
    const samples = []
    for (const point of path(document.querySelector("main").getBoundingClientRect(), STEPS))
      samples.push(await step(() => fire("pointermove", point.x, point.y, { buttons: 0 })))
    return { samples, trace }
  },
  async select() {
    await settle()
    const samples = []
    for (const el of document.querySelectorAll("#s0 .card, #s0 .card h3, #s0 .card p, #s0 .card .tag")) {
      const at = center(el)
      samples.push(
        await step(() => {
          fire("pointerdown", at.x, at.y)
          fire("pointerup", at.x, at.y)
        }),
      )
    }
    return { samples, trace }
  },
  async selectInList() {
    await settle(list().offsetTop - 80)
    const samples = []
    for (const el of Array.from(list().children).slice(0, 40)) {
      const at = center(el)
      if (at.y > innerHeight - 20) break
      samples.push(
        await step(() => {
          fire("pointerdown", at.x, at.y)
          fire("pointerup", at.x, at.y)
        }),
      )
    }
    return { samples, trace }
  },
  async dragReorder() {
    await settle()
    tool.select(grid().children[0])
    return dragOver(grid().children[0], grid(), STEPS)
  },
  async dragFree() {
    await settle()
    return dragOver(grid().children[5], grid(), STEPS, { altKey: true })
  },
  async dragInList() {
    await settle(list().offsetTop - 80)
    return dragOver(list().children[3], list(), STEPS)
  },
  async dragSeveral() {
    await settle()
    for (const card of Array.from(grid().children).slice(0, 4)) {
      const at = center(card.querySelector(".thumb"))
      fire("pointerdown", at.x, at.y, { shiftKey: true })
      fire("pointerup", at.x, at.y, { shiftKey: true })
    }
    await frameDone()
    return dragOver(grid().children[0].querySelector(".thumb"), grid(), STEPS)
  },
  /** A row of a 400-row list stays selected while the page scrolls under it. */
  async scrollSelected() {
    await settle(list().offsetTop - 80)
    tool.select(list().children[200])
    await frameDone()
    const samples = []
    for (let i = 0; i < STEPS; i++) samples.push(await step(() => scrollBy(0, i < STEPS / 2 ? 6 : -6)))
    return { samples, trace }
  },
  /** The pointer crosses the page with a card selected and the style panel open, as it is from 1024px wide. */
  async selectPanel() {
    await settle()
    tool.select(grid().children[1])
    await frameDone()
    const samples = []
    for (const point of path(document.querySelector("main").getBoundingClientRect(), STEPS))
      samples.push(await step(() => fire("pointermove", point.x, point.y, { buttons: 0 })))
    return { samples, trace }
  },
  async marquee() {
    await settle()
    const box = grid().getBoundingClientRect()
    const from = { x: Math.round(box.left - 8), y: Math.round(box.top - 4) }
    fire("pointermove", from.x, from.y, { buttons: 0 })
    fire("pointerdown", from.x, from.y)
    const first = await step(() => fire("pointermove", from.x + 12, from.y + 12))
    const samples = []
    for (let i = 1; i <= STEPS; i++) {
      const x = from.x + 12 + ((box.width - 20) * i) / STEPS
      const y = from.y + 12 + ((box.height - 20) * i) / STEPS
      samples.push(await step(() => fire("pointermove", Math.round(x), Math.round(y))))
    }
    const drop = await step(() => fire("pointerup", 0, 0))
    return { samples, first: first.total, drop: drop.total, trace }
  },
  /** Edits spread over the page: reorders, nudges, deletions. Then what a host reads on every change and on Done. */
  async changes() {
    await settle()
    const sections = Array.from(document.querySelectorAll(".sec")).slice(0, 8)
    for (const section of sections) {
      tool.select(section)
      key("ArrowDown", { altKey: true })
      tool.select(section.querySelector(".card"))
      key("ArrowRight")
      tool.select(section.querySelector(".card:nth-child(6) h3"))
      key("ArrowRight", { altKey: true, shiftKey: true })
      tool.select(section.querySelector(".card:nth-child(9) .tag"))
      key("Backspace")
    }
    tool.select(list().children[10])
    key("ArrowDown")
    await settle()
    const time = (run, times) => {
      const samples = []
      for (let i = 0; i < times; i++) {
        const from = performance.now()
        run()
        void document.body.offsetWidth
        samples.push(performance.now() - from)
      }
      return samples
    }
    const entries = tool.changes().length
    noteChanges()
    const all = time(() => tool.changes(), 15)
    const published = []
    for (let i = 0; i < 10; i++) {
      const from = performance.now()
      await tool.published(async () => void document.body.offsetWidth)
      void document.body.offsetWidth
      published.push(performance.now() - from)
    }
    const undo = time(() => tool.undo(), 10)
    const redo = time(() => tool.redo(), 10)
    const reset = time(() => tool.reset(), 1)
    tool.select(grid().children[2])
    key("ArrowRight")
    const one = time(() => tool.changes(), 15)
    tool.reset()
    return { entries, all, one, published, undo, redo, reset: reset[0], trace }
  },
  /** Create and start in batches, because one mount is shorter than the clock's resolution. */
  mount() {
    const create = [],
      start = []
    for (let round = 0; round < 12; round++) {
      const made = []
      let from = performance.now()
      for (let i = 0; i < 20; i++) made.push(mount())
      create.push((performance.now() - from) / 20)
      from = performance.now()
      for (const each of made) each.tool.start()
      void document.body.offsetWidth
      start.push((performance.now() - from) / 20)
      for (const each of made) {
        each.tool.stop()
        each.host.remove()
      }
    }
    return { create, start }
  },
  /** Open, use and close the tool many times. What is left afterwards is what a closed tool keeps alive. */
  async cycle(times) {
    for (let i = 0; i < times; i++) {
      const each = mount()
      each.tool.start()
      each.tool.select(grid().children[i % 12])
      key("ArrowRight")
      key("ArrowRight", { altKey: true })
      each.tool.changes()
      each.tool.reset()
      each.tool.stop()
      each.host.remove()
    }
    await frameDone()
  },
  stop() {
    tool.stop()
  },
  unmount() {
    tool.stop()
    host.remove()
    tool = host = surface = null
  },
}
