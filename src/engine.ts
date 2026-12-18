export { ENGINE_WASM } from "./engine.wasm.ts"

/**
 * The geometry a drag and a marquee repeat on every pointer move, in WebAssembly or in plain JavaScript, with the same
 * answers, bit for bit: both compute in doubles, as JavaScript does. Each kernel reads `count` rects packed five numbers
 * apiece in `rects`: left, top, right and bottom in viewport pixels, then one value of its own. It reads at most
 * `capacity` rects and ignores the rest.
 */
export type MoveEngine = {
  capacity: number
  /**
   * The rects the marquee fully encloses, in order. A rect's fifth float is the index just past its last descendant
   * among the rects, so an enclosed rect stands for its descendants and they are left out. Writes the indices to `out`
   * and returns how many.
   */
  enclosed(
    rects: Float64Array,
    count: number,
    left: number,
    top: number,
    right: number,
    bottom: number,
    out: Uint32Array,
  ): number
  /**
   * The alignment guide a dragged box snaps to on each axis. A rect's fifth float holds flags: 1 when it is the dragged
   * element's parent or inside it, plus 2 when it is the parent itself, which snaps within `hold` instead of `reach`.
   * Without flag 1, a candidate farther than `near` is skipped. Writes seven floats for x, then seven for y, to `out`:
   * the candidate's index (-1 when none), the dragged box's edge and the candidate's (0 start, 1 center, 2 end), the
   * guide's position, where its line starts and ends, and the distance to snap by. Returns 1 for an x guide plus 2 for
   * a y guide.
   */
  snap(
    rects: Float64Array,
    count: number,
    left: number,
    top: number,
    right: number,
    bottom: number,
    reach: number,
    hold: number,
    near: number,
    out: Float64Array,
  ): number
}

type EngineExports = {
  memory: WebAssembly.Memory
  mm_input(): number
  mm_output(): number
  mm_capacity(): number
  mm_enclosed(count: number, left: number, top: number, right: number, bottom: number): number
  mm_snap(
    count: number,
    left: number,
    top: number,
    right: number,
    bottom: number,
    reach: number,
    hold: number,
    near: number,
  ): number
}

/** Loads the Rust engine from `ENGINE_WASM`. Names nothing outside its body, so a host can send it as text. */
export async function createEngine(base64: string): Promise<MoveEngine> {
  const bytes = Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))
  const { instance } = await WebAssembly.instantiate(bytes)
  const wasm = instance.exports as unknown as EngineExports
  const capacity = wasm.mm_capacity()
  // The engine's memory never grows, so these views stay valid.
  const input = new Float64Array(wasm.memory.buffer, wasm.mm_input(), capacity * 5)
  const output = new Float64Array(wasm.memory.buffer, wasm.mm_output(), capacity)
  const load = (rects: Float64Array, count: number) => {
    const n = Math.min(count, capacity)
    input.set(rects.length === n * 5 ? rects : rects.subarray(0, n * 5))
    return n
  }
  return {
    capacity,
    enclosed(rects, count, left, top, right, bottom, out) {
      const found = wasm.mm_enclosed(load(rects, count), left, top, right, bottom)
      out.set(output.subarray(0, found))
      return found
    },
    snap(rects, count, left, top, right, bottom, reach, hold, near, out) {
      const found = wasm.mm_snap(load(rects, count), left, top, right, bottom, reach, hold, near)
      out.set(output.subarray(0, 14))
      return found
    },
  }
}

/** The same kernels in JavaScript: the fallback where WebAssembly cannot load, and the reference it is tested against. */
export function createJsEngine(): MoveEngine {
  const capacity = 65_536
  // The leading guide's distance and squared gap on x, then on y, kept at full precision between candidates.
  const lead = new Float64Array(4)
  return {
    capacity,
    enclosed(rects, count, left, top, right, bottom, out) {
      const n = Math.min(count, capacity)
      let found = 0
      let until = 0
      for (let i = 0; i < n; i++) {
        const k = i * 5
        if (
          rects[k]! >= left &&
          rects[k + 1]! >= top &&
          rects[k + 2]! <= right &&
          rects[k + 3]! <= bottom &&
          i >= until
        ) {
          out[found++] = i
          until = rects[k + 4]!
        }
      }
      return found
    },
    snap(rects, count, left, top, right, bottom, reach, hold, near, out) {
      const n = Math.min(count, capacity)
      let found = 0
      for (let i = 0; i < 14; i++) out[i] = 0
      out[0] = out[7] = -1
      for (let to = 0; to < n; to++) {
        const k = to * 5
        const l = rects[k]!,
          t = rects[k + 1]!,
          r = rects[k + 2]!,
          b = rects[k + 3]!,
          flags = rects[k + 4]!
        const gx = Math.max(l - right, 0, left - r),
          gy = Math.max(t - bottom, 0, top - b),
          apart = gx * gx + gy * gy,
          limit = flags & 2 ? hold : reach
        if ((!(flags & 1) && apart > near * near) || (gx > limit && gy > limit)) continue
        for (let axis = 0; axis < 2; axis++) {
          if ((axis ? gy : gx) > limit) continue
          const start = axis ? top : left,
            end = axis ? bottom : right,
            theirStart = axis ? t : l,
            theirEnd = axis ? b : r
          for (let i = 0; i < 3; i++) {
            for (let j = 0; j < 3; j++) {
              if ((i === 1) !== (j === 1)) continue
              const at = j === 0 ? theirStart : j === 1 ? (theirStart + theirEnd) / 2 : theirEnd,
                by = at - (i === 0 ? start : i === 1 ? (start + end) / 2 : end),
                has = found & (1 << axis),
                was = Math.abs(lead[axis * 2]!)
              const closer = !has || Math.abs(by) < was - 0.5
              const nearer = !!has && Math.abs(Math.abs(by) - was) <= 0.5 && apart < lead[axis * 2 + 1]!
              if (Math.abs(by) > limit || !(closer || nearer)) continue
              found |= 1 << axis
              lead[axis * 2] = by
              lead[axis * 2 + 1] = apart
              const o = axis * 7
              out[o] = to
              out[o + 1] = i
              out[o + 2] = j
              out[o + 3] = at
              out[o + 4] = axis ? Math.min(left, l) : Math.min(top, t)
              out[o + 5] = axis ? Math.max(right, r) : Math.max(bottom, b)
              out[o + 6] = by
            }
          }
        }
      }
      return found
    },
  }
}
