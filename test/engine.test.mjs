import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { homedir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import { createEngine, createJsEngine, ENGINE_WASM } from "movemode/engine"

const root = fileURLToPath(new URL("..", import.meta.url))
const cargo = existsSync(join(homedir(), ".cargo/bin/cargo"))

// The engine as a host carries it into a frame it can only send text to.
const wasm = await new Function(`return (${createEngine.toString()})`)()(ENGINE_WASM)
const js = createJsEngine()

// mulberry32: the same scenes on every run.
function random(seed) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// Boxes on a grid of sixths of a pixel, so ties and exact touches happen, and so do values a float32 would round.
function scene(rand, count, kernel) {
  const rects = new Float64Array(count * 5)
  const at = (span) => Math.round(rand() * span * 6) / 6
  const open = []
  let depth = 0
  for (let i = 0; i < count; i++) {
    const left = at(600),
      top = at(600)
    const extra = kernel === "snap" || kernel === "container" ? Math.floor(rand() * 4) : count
    rects.set([left, top, left + at(200), top + at(200), extra], i * 5)
    if (kernel !== "enclosed") continue
    depth = Math.max(0, depth + (rand() < 0.5 ? 1 : -Math.floor(rand() * 3)))
    while (open.length && open.at(-1).depth >= depth) rects[open.pop().i * 5 + 4] = i
    open.push({ i, depth })
  }
  const left = at(500),
    top = at(500)
  return { rects, box: [left, top, left + at(300), top + at(300)] }
}

function slotScene(rand, count) {
  const rects = new Float64Array(count * 5)
  const at = (span) => Math.round(rand() * span * 6) / 6
  const layout = Math.floor(rand() * 3) // 0: row, 1: column, 2: grid/random
  const reversed = rand() < 0.3
  for (let i = 0; i < count; i++) {
    const pos = reversed ? count - 1 - i : i
    let l, t, w, h
    if (layout === 0) {
      l = 20 + pos * 65
      t = 20 + (rand() < 0.2 ? at(4) : 0)
      w = 55
      h = 40
    } else if (layout === 1) {
      l = 20
      t = 20 + pos * 45
      w = 180
      h = 35
    } else {
      l = at(500)
      t = at(500)
      w = 10 + at(120)
      h = 10 + at(80)
    }
    rects.set([l, t, l + w, t + h, 0], i * 5)
  }
  const pLeft = at(50),
    pTop = at(50)
  return {
    rects,
    parent: [pLeft, pTop, pLeft + 100 + at(500), pTop + 80 + at(400)],
    x: at(650),
    y: at(650),
    leadX: at(650),
    leadY: at(650),
    flexRow: rand() < 0.5,
  }
}

function enclosed(engine, { rects, box }, count = rects.length / 5) {
  const out = new Uint32Array(Math.min(count, engine.capacity))
  const found = engine.enclosed(rects, count, ...box, out)
  return Array.from(out.subarray(0, found))
}
function snap(engine, { rects, box }, reach, count = rects.length / 5) {
  const out = new Float64Array(14)
  const found = engine.snap(rects, count, ...box, reach, 12, 160, out)
  return [found, ...out]
}
function runSlot(engine, sample, count = sample.rects.length / 5) {
  const out = new Float64Array(7)
  const found = engine.slot(
    sample.rects,
    count,
    ...sample.parent,
    sample.x,
    sample.y,
    sample.leadX,
    sample.leadY,
    sample.flexRow,
    out,
  )
  return [found, ...out]
}

describe("engine", () => {
  it("has the same capacity in WebAssembly and JavaScript", () => {
    expect(wasm.capacity).toBe(65_536)
    expect(js.capacity).toBe(wasm.capacity)
  })

  it("encloses what the JavaScript kernel encloses in 1,000 scenes", () => {
    const rand = random(1)
    for (let n = 0; n < 1000; n++) {
      const sample = scene(rand, n < 10 ? n : Math.floor(rand() ** 2 * 3000), "enclosed")
      expect(enclosed(wasm, sample), `scene ${n}`).toEqual(enclosed(js, sample))
    }
  })

  it("snaps where the JavaScript kernel snaps in 1,000 scenes", () => {
    const rand = random(2)
    let guides = 0
    for (let n = 0; n < 1000; n++) {
      const sample = scene(rand, n < 10 ? n : Math.floor(rand() * 400), "snap")
      const reach = rand() < 0.5 ? 6 : 12
      const want = snap(js, sample, reach)
      expect(snap(wasm, sample, reach), `scene ${n}`).toEqual(want)
      guides += (want[0] & 1) + (want[0] >> 1)
    }
    expect(guides).toBeGreaterThan(1000)
  })

  it("picks the same drop slot and insert line in 1,000 scenes", () => {
    const rand = random(5)
    for (let n = 0; n < 1000; n++) {
      const count = n < 10 ? n : Math.floor(rand() * 200)
      const sample = slotScene(rand, count)
      expect(runSlot(wasm, sample), `scene ${n}`).toEqual(runSlot(js, sample))
    }
  })

  it("picks the same drop container in 1,000 ancestor chains", () => {
    const rand = random(6)
    const at = (span) => Math.round(rand() * span * 6) / 6
    let hits = 0
    for (let n = 0; n < 1000; n++) {
      const count = n < 5 ? n : 1 + Math.floor(rand() * 24)
      const sample = scene(rand, count, "container")
      const x = at(700),
        y = at(700)
      const want = js.container(sample.rects, count, x, y)
      expect(wasm.container(sample.rects, count, x, y), `scene ${n}`).toBe(want)
      if (want >= 0) hits++
    }
    expect(hits).toBeGreaterThan(500)
  })

  it("hit-tests the same handle or spacing zone in 1,000 scenes", () => {
    const rand = random(7)
    const at = (span) => Math.round(rand() * span * 6) / 6
    const edges = new Float64Array(12)
    const kinds = new Set()
    for (let n = 0; n < 1000; n++) {
      const left = at(400),
        top = at(400),
        right = left + 20 + at(300),
        bottom = top + 20 + at(200)
      for (let i = 0; i < 12; i++) edges[i] = at(32)
      const x = left - 35 + at(right - left + 70)
      const y = top - 35 + at(bottom - top + 70)
      const sized = rand() < 0.8
      const want = js.zone(left, top, right, bottom, x, y, sized, 5, 6, edges)
      expect(wasm.zone(left, top, right, bottom, x, y, sized, 5, 6, edges), `scene ${n}`).toBe(want)
      kinds.add(want >> 4)
    }
    expect(kinds).toEqual(new Set([0, 1, 2, 3]))
  })

  it("computes the same resize and spacing values in 1,000 scenes", () => {
    const rand = random(8)
    const at = (span) => Math.round((rand() - 0.5) * span * 6) / 6
    const edges = new Float64Array(12)
    const outW = new Float64Array(5)
    const outJ = new Float64Array(5)
    for (let n = 0; n < 1000; n++) {
      const kind = 1 + (n % 3)
      const index = kind === 1 ? Math.floor(rand() * 8) : Math.floor(rand() * 4)
      const dx = at(300),
        dy = at(300),
        w0 = 10 + Math.abs(at(400)),
        h0 = 10 + Math.abs(at(300))
      const flags = Math.floor(rand() * 8)
      // Mix equal, paired and distinct bands so all linkedSides branches are covered.
      const mode = n % 4
      const v0 = Math.abs(at(40)),
        v1 = Math.abs(at(40))
      for (let g = 0; g < 3; g++) {
        const o = g * 4
        if (mode === 0) edges.set([v0, v0, v0, v0], o)
        else if (mode === 1) edges.set([v0, v1, v0, v1], o)
        else edges.set([Math.abs(at(40)), Math.abs(at(40)), Math.abs(at(40)), Math.abs(at(40))], o)
      }
      wasm.resize(kind, index, dx, dy, w0, h0, flags, edges, outW)
      js.resize(kind, index, dx, dy, w0, h0, flags, edges, outJ)
      expect([...outW], `scene ${n}`).toEqual([...outJ])
    }
  })

  it("places the card and move tab identically in 1,000 scenes", () => {
    const rand = random(9)
    const at = (span) => Math.round(rand() * span * 6) / 6
    const params = new Float64Array(20)
    const outW = new Float64Array(7)
    const outJ = new Float64Array(7)
    for (let n = 0; n < 1000; n++) {
      const vw = 640 + at(1280),
        vh = 400 + at(800)
      const rLeft = at(vw) - 50,
        rTop = at(vh) - 50
      const rRight = rLeft + 20 + at(400),
        rBottom = rTop + 16 + at(300)
      const closedW = 100 + at(60),
        closedH = 34 + at(10)
      const openW = 240,
        openH = 220 + at(360)
      const barHidden = rand() < 0.15
      const open = rand() < 0.8
      const full = open && !barHidden && rand() < 0.5
      const pinned = rand() < 0.2
      const hasPrev = rand() < 0.5
      const prevAbove = rand() < 0.5
      const barSpan = 110 + at(20)
      params.set([
        rLeft,
        rTop,
        rRight,
        rBottom,
        vw,
        vh,
        closedW,
        closedH,
        openW,
        openH,
        open && !barHidden ? barSpan + 10 : openW,
        barHidden ? 0 : 38,
        88 + at(12),
        28,
        at(vw),
        at(vh),
        (open ? 1 : 0) |
          (full ? 2 : 0) |
          (barHidden ? 4 : 0) |
          (pinned ? 8 : 0) |
          (hasPrev ? 16 : 0) |
          (prevAbove ? 32 : 0),
        Math.floor(rand() * 6),
        barHidden ? -1 : 5,
        barSpan,
      ])
      wasm.place(params, outW)
      js.place(params, outJ)
      expect([...outW], `scene ${n}`).toEqual([...outJ])
    }
  })

  it("reads a full buffer and ignores the rects past it", () => {
    const rand = random(3)
    for (const kernel of ["enclosed", "snap", "container"]) {
      const full = scene(rand, wasm.capacity + 100, kernel)
      const capped = { ...full, rects: full.rects.slice(0, wasm.capacity * 5) }
      const run =
        kernel === "snap"
          ? (engine, sample) => snap(engine, sample, 6)
          : kernel === "container"
            ? (engine, sample) => engine.container(sample.rects, sample.rects.length / 5, 100, 100)
            : enclosed
      expect(run(wasm, full)).toEqual(run(js, full))
      expect(run(wasm, full)).toEqual(run(wasm, capped))
      const result = run(wasm, capped)
      if (kernel !== "container") expect(kernel === "snap" ? result[0] : result.length).toBeGreaterThan(0)
    }
  })

  it("reads only `count` rects from a longer array", () => {
    const sample = scene(random(4), 300, "snap")
    expect(snap(wasm, sample, 6, 100)).toEqual(snap(js, sample, 6, 100))
    expect(snap(wasm, sample, 6, 100)).toEqual(snap(wasm, { ...sample, rects: sample.rects.slice(0, 500) }, 6))
    const s = slotScene(random(10), 200)
    expect(runSlot(wasm, s, 80)).toEqual(runSlot(js, s, 80))
    expect(runSlot(wasm, s, 80)).toEqual(runSlot(wasm, { ...s, rects: s.rects.slice(0, 400) }))
  })

  it("fits in 12 KB", () => {
    expect(atob(ENGINE_WASM).length).toBeLessThanOrEqual(12_288)
  })

  it.skipIf(!cargo)(
    "is the build of engine/ as it is now",
    () => {
      const before = readFileSync(join(root, "src/engine.wasm.ts"), "utf8")
      execFileSync("pnpm", ["engine"], { cwd: root, stdio: "pipe" })
      expect(readFileSync(join(root, "src/engine.wasm.ts"), "utf8")).toBe(before)
    },
    300_000,
  )
})
