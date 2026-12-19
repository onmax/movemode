// `pnpm bench:engine` times each engine kernel in Node, JavaScript against WebAssembly.
// A call includes copying the rects into the WebAssembly memory. Prints the median microseconds per call.
import { createEngine, createJsEngine, ENGINE_WASM } from "movemode/engine"

const engines = { js: createJsEngine(), wasm: await createEngine(ENGINE_WASM) }
const SAMPLES = 41

let seed = 7
const rand = () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}
const at = (span) => Math.round(rand() * span * 64) / 64

function scene(count) {
  const enclosed = new Float64Array(count * 5)
  const snap = new Float64Array(count * 5)
  const slot = new Float64Array(count * 5)
  for (let i = 0; i < count; i++) {
    const left = at(1200),
      top = at(800),
      box = [left, top, left + at(240), top + at(120)]
    enclosed.set([...box, i + 1 + Math.floor(rand() * 3)], i * 5)
    snap.set([...box, Math.floor(rand() * 4)], i * 5)
    slot.set([20, 20 + i * 34, 420, 50 + i * 34, 0], i * 5)
  }
  const boxes = Array.from({ length: 64 }, () => {
    const left = at(1000),
      top = at(700)
    return [left, top, left + at(400), top + at(300)]
  })
  return { enclosed, snap, slot, boxes }
}

const median = (values) => values.toSorted((a, b) => a - b)[values.length >> 1]
const ids = new Uint32Array(65_536)
const guides = new Float64Array(14)
const slotOut = new Float64Array(7)
const resizeOut = new Float64Array(5)
const placeOut = new Float64Array(7)
const edges = new Float64Array([20, 20, 20, 20, 1, 1, 1, 1, 16, 16, 16, 16])
const placeParams = new Float64Array([
  100, 400, 300, 440, 1280, 800, 128, 38, 240, 300, 128, 38, 92, 28, 0, 0, 3, 0, 5, 118,
])

const calls = {
  enclosed: (engine, rects, count, box) => engine.enclosed(rects, count, box[0], box[1], box[2], box[3], ids),
  snap: (engine, rects, count, box) => engine.snap(rects, count, box[0], box[1], box[2], box[3], 6, 12, 160, guides),
  slot: (engine, rects, count, box) =>
    engine.slot(rects, count, 0, 0, 500, count * 34, box[0], box[1] * 2, box[0], box[1] * 2, false, slotOut),
}

const rows = []
for (const count of [200, 5000, 50_000]) {
  const page = scene(count)
  const reps = Math.ceil(400_000 / count)
  for (const kernel of ["enclosed", "snap", "slot"]) {
    const times = { js: [], wasm: [] }
    for (let sample = -5; sample < SAMPLES; sample++) {
      for (const name of ["js", "wasm"]) {
        const start = performance.now()
        for (let i = 0; i < reps; i++) calls[kernel](engines[name], page[kernel], count, page.boxes[i & 63])
        if (sample >= 0) times[name].push(((performance.now() - start) * 1000) / reps)
      }
    }
    const js = median(times.js),
      wasm = median(times.wasm)
    rows.push({
      kernel,
      rects: count,
      "js µs": +js.toFixed(2),
      "wasm µs": +wasm.toFixed(2),
      "js / wasm": +(js / wasm).toFixed(2),
    })
  }
}

// Fixed-size per-move kernels (container chain of 16, zone, resize, place).
const chain = new Float64Array(16 * 5)
for (let i = 0; i < 16; i++) chain.set([i * 4, i * 4, 800 - i * 4, 600 - i * 4, i === 12 ? 3 : 0], i * 5)
const fixedKernels = {
  container: (engine, i) => engine.container(chain, 16, 400 + (i & 15), 300),
  zone: (engine, i) => engine.zone(30, 30, 270, 170, 268 + (i & 7), 100, true, 5, 6, edges),
  resize: (engine, i) => engine.resize(1, 2, 48 + (i & 15), 10, 240, 140, 5, edges, resizeOut),
  place: (engine, i) => {
    placeParams[1] = 100 + (i & 255)
    placeParams[3] = placeParams[1] + 40
    engine.place(placeParams, placeOut)
  },
}
for (const [kernel, run] of Object.entries(fixedKernels)) {
  const reps = 10_000
  const times = { js: [], wasm: [] }
  for (let sample = -5; sample < SAMPLES; sample++) {
    for (const name of ["js", "wasm"]) {
      const start = performance.now()
      for (let i = 0; i < reps; i++) run(engines[name], i)
      if (sample >= 0) times[name].push(((performance.now() - start) * 1000) / reps)
    }
  }
  const js = median(times.js),
    wasm = median(times.wasm)
  rows.push({
    kernel,
    rects: kernel === "container" ? 16 : 1,
    "js µs": +js.toFixed(3),
    "wasm µs": +wasm.toFixed(3),
    "js / wasm": +(js / wasm).toFixed(2),
  })
}
console.table(rows)
