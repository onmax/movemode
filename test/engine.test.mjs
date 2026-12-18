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

// Boxes on a grid of sixths of a pixel, so ties and exact touches happen, and so do values a float32 would round. Each rect's fifth float is the end of its subtree for
// `enclosed` (from a random walk of depths) or random flags for `snap`.
function scene(rand, count, kernel) {
  const rects = new Float64Array(count * 5)
  const at = (span) => Math.round(rand() * span * 6) / 6
  const open = []
  let depth = 0
  for (let i = 0; i < count; i++) {
    const left = at(600),
      top = at(600)
    rects.set([left, top, left + at(200), top + at(200), kernel === "snap" ? Math.floor(rand() * 4) : count], i * 5)
    if (kernel === "snap") continue
    depth = Math.max(0, depth + (rand() < 0.5 ? 1 : -Math.floor(rand() * 3)))
    while (open.length && open.at(-1).depth >= depth) rects[open.pop().i * 5 + 4] = i
    open.push({ i, depth })
  }
  const left = at(500),
    top = at(500)
  return { rects, box: [left, top, left + at(300), top + at(300)] }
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

  it("reads a full buffer and ignores the rects past it", () => {
    const rand = random(3)
    for (const kernel of ["enclosed", "snap"]) {
      const full = scene(rand, wasm.capacity + 100, kernel)
      const capped = { ...full, rects: full.rects.slice(0, wasm.capacity * 5) }
      const run = kernel === "snap" ? (engine, sample) => snap(engine, sample, 6) : enclosed
      expect(run(wasm, full)).toEqual(run(js, full))
      expect(run(wasm, full)).toEqual(run(wasm, capped))
      const result = run(wasm, capped)
      expect(kernel === "snap" ? result[0] : result.length).toBeGreaterThan(0)
    }
  })

  it("reads only `count` rects from a longer array", () => {
    const sample = scene(random(4), 300, "snap")
    expect(snap(wasm, sample, 6, 100)).toEqual(snap(js, sample, 6, 100))
    expect(snap(wasm, sample, 6, 100)).toEqual(snap(wasm, { ...sample, rects: sample.rects.slice(0, 500) }, 6))
  })

  it("fits in 8 KB", () => {
    expect(atob(ENGINE_WASM).length).toBeLessThanOrEqual(8192)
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
