// `pnpm bench:engine` times each engine kernel in Node, JavaScript against WebAssembly, at three page sizes.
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
  for (let i = 0; i < count; i++) {
    const left = at(1200),
      top = at(800),
      box = [left, top, left + at(240), top + at(120)]
    enclosed.set([...box, i + 1 + Math.floor(rand() * 3)], i * 5)
    snap.set([...box, Math.floor(rand() * 4)], i * 5)
  }
  const boxes = Array.from({ length: 64 }, () => {
    const left = at(1000),
      top = at(700)
    return [left, top, left + at(400), top + at(300)]
  })
  return { enclosed, snap, boxes }
}

const median = (values) => values.toSorted((a, b) => a - b)[values.length >> 1]
const ids = new Uint32Array(65_536)
const guides = new Float64Array(14)
const calls = {
  enclosed: (engine, rects, count, box) => engine.enclosed(rects, count, box[0], box[1], box[2], box[3], ids),
  snap: (engine, rects, count, box) => engine.snap(rects, count, box[0], box[1], box[2], box[3], 6, 12, 160, guides),
}

const rows = []
for (const count of [200, 5000, 50_000]) {
  const page = scene(count)
  const reps = Math.ceil(400_000 / count)
  for (const kernel of ["enclosed", "snap"]) {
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
console.table(rows)
