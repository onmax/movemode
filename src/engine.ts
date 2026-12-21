export { ENGINE_WASM } from "./engine.wasm.ts"

/**
 * The geometry movemode repeats on every pointer move, in WebAssembly or in plain JavaScript, with the same answers,
 * bit for bit: both compute in doubles, as JavaScript does. Array kernels read `count` rects packed five numbers
 * apiece in `rects`: left, top, right and bottom in viewport pixels, then one value of their own. They read at most
 * `capacity` rects and ignore the rest.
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
  /**
   * Picks the drop slot and insertion line inside a container whose flow children are packed in `rects`. Writes seven
   * floats to `out`: the closest child index (-1 when empty), domBefore (0 or 1), line x/y/w/h, and squared distance.
   * Returns 1 when a child was found, 0 when the container has none.
   */
  slot(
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
  ): number
  /**
   * Picks which ancestor in a packed chain accepts the drop. A rect's fifth float holds flags: bit 0 = accepts self,
   * bit 1 = accepts parent. Returns `i * 2` for ancestor `i`, `i * 2 + 1` for its parent, or `-1` when none accepts.
   */
  container(rects: Float64Array, count: number, x: number, y: number): number
  /**
   * Hit-tests the 8 resize handles and 4 padding/margin bands on a box. `edges` holds 12 floats: pad[4], border[4],
   * margin[4]. Returns 0 for none, `(1 << 4) | dir` for handle 0..7, `(2 << 4) | side` for padding, or
   * `(3 << 4) | side` for margin.
   */
  zone(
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
  ): number
  /**
   * Computes resized dimensions or linked spacing values for a canvas drag. `kind`: 1 = size, 2 = padding, 3 = margin.
   * `flags`: bit 0 = shift, bit 1 = alt, bit 2 = content box. Writes 5 floats to `out`: mask, width/value, height,
   * display width, display height.
   */
  resize(
    kind: number,
    index: number,
    dx: number,
    dy: number,
    w0: number,
    h0: number,
    flags: number,
    edges: Float64Array,
    out: Float64Array,
  ): void
  /**
   * Places the selection card and its move tab inside the viewport. Reads 20 floats from `params` and writes 7 floats
   * to `out`: cx, cy, maxH, nx, ny, flags, mode.
   */
  place(params: Float64Array, out: Float64Array): void
}

type EngineExports = {
  memory: WebAssembly.Memory
  mm_input(): number
  mm_output(): number
  mm_output_u32(): number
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
  mm_slot(
    count: number,
    pLeft: number,
    pTop: number,
    pRight: number,
    pBottom: number,
    x: number,
    y: number,
    leadX: number,
    leadY: number,
    flexRow: number,
  ): number
  mm_container(count: number, x: number, y: number): number
  mm_zone(
    left: number,
    top: number,
    right: number,
    bottom: number,
    x: number,
    y: number,
    sized: number,
    handleReach: number,
    grab: number,
  ): number
  mm_resize(kind: number, index: number, dx: number, dy: number, w0: number, h0: number, flags: number): void
  mm_place(): void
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
  const outputU32 = new Uint32Array(wasm.memory.buffer, wasm.mm_output_u32(), capacity)
  const load = (rects: Float64Array, count: number) => {
    const n = Math.min(count, capacity)
    input.set(rects.length === n * 5 ? rects : rects.subarray(0, n * 5))
    return n
  }
  const load12 = (v: Float64Array) => {
    for (let i = 0; i < 12; i++) input[i] = v[i]!
  }
  const load20 = (v: Float64Array) => {
    for (let i = 0; i < 20; i++) input[i] = v[i]!
  }
  const outSnap = output.subarray(0, 14)
  return {
    capacity,
    enclosed(rects, count, left, top, right, bottom, out) {
      const found = wasm.mm_enclosed(load(rects, count), left, top, right, bottom)
      if (found) out.set(outputU32.subarray(0, found))
      return found
    },
    snap(rects, count, left, top, right, bottom, reach, hold, near, out) {
      const found = wasm.mm_snap(load(rects, count), left, top, right, bottom, reach, hold, near)
      out.set(outSnap)
      return found
    },
    slot(rects, count, pLeft, pTop, pRight, pBottom, x, y, leadX, leadY, flexRow, out) {
      const found = wasm.mm_slot(load(rects, count), pLeft, pTop, pRight, pBottom, x, y, leadX, leadY, flexRow ? 1 : 0)
      for (let i = 0; i < 7; i++) out[i] = output[i]!
      return found
    },
    container(rects, count, x, y) {
      return wasm.mm_container(load(rects, count), x, y)
    },
    zone(left, top, right, bottom, x, y, sized, handleReach, grab, edges) {
      load12(edges)
      return wasm.mm_zone(left, top, right, bottom, x, y, sized ? 1 : 0, handleReach, grab)
    },
    resize(kind, index, dx, dy, w0, h0, flags, edges, out) {
      load12(edges)
      wasm.mm_resize(kind, index, dx, dy, w0, h0, flags)
      for (let i = 0; i < 5; i++) out[i] = output[i]!
    },
    place(params, out) {
      load20(params)
      wasm.mm_place()
      for (let i = 0; i < 7; i++) out[i] = output[i]!
    },
  }
}

/** The same kernels in JavaScript: the fallback where WebAssembly cannot load, and the reference it is tested against. */
export function createJsEngine(): MoveEngine {
  const capacity = 65_536
  const SX = [-1, 1, 1, -1, 0, 1, 0, -1]
  const SY = [-1, -1, 1, 1, -1, 0, 1, 0]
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
      for (let i = 0; i < 14; i++) out[i] = 0
      out[0] = out[7] = -1
      const nearSq = near * near
      const maxLimit = hold > reach ? hold : reach
      const midX = (left + right) / 2
      const midY = (top + bottom) / 2
      let hasX = false,
        xLocked = false,
        xTo = -1,
        xEdge = 0,
        xToEdge = 0,
        xAt = 0,
        xFrom = 0,
        xTill = 0,
        xBy = 0,
        xAbs = 0,
        xApart = 0
      let hasY = false,
        yLocked = false,
        yTo = -1,
        yEdge = 0,
        yToEdge = 0,
        yAt = 0,
        yFrom = 0,
        yTill = 0,
        yBy = 0,
        yAbs = 0,
        yApart = 0
      for (let to = 0, k = 0; to < n; to++, k += 5) {
        const l = rects[k]!,
          t = rects[k + 1]!,
          r = rects[k + 2]!,
          b = rects[k + 3]!
        const gx1 = l - right,
          gx2 = left - r
        const gx = gx1 > 0 ? (gx2 > gx1 ? gx2 : gx1) : gx2 > 0 ? gx2 : 0
        const gy1 = t - bottom,
          gy2 = top - b
        const gy = gy1 > 0 ? (gy2 > gy1 ? gy2 : gy1) : gy2 > 0 ? gy2 : 0
        if ((xLocked || gx > maxLimit) && (yLocked || gy > maxLimit)) continue
        const flags = rects[k + 4]!
        const limit = flags & 2 ? hold : reach
        if ((xLocked || gx > limit) && (yLocked || gy > limit)) continue
        const apart = gx * gx + gy * gy
        if (!(flags & 1) && apart > nearSq) continue
        if (!xLocked && gx <= limit && !(hasX && xAbs <= 0.5 && !(apart < xApart))) {
          let by = l - left
          let absBy = by < 0 ? -by : by
          if (absBy <= limit && (!hasX || absBy < xAbs - 0.5 || (Math.abs(absBy - xAbs) <= 0.5 && apart < xApart))) {
            hasX = true
            xTo = to
            xEdge = 0
            xToEdge = 0
            xAt = l
            xFrom = top < t ? top : t
            xTill = bottom > b ? bottom : b
            xBy = by
            xAbs = absBy
            xApart = apart
          }
          by = r - left
          absBy = by < 0 ? -by : by
          if (absBy <= limit && (!hasX || absBy < xAbs - 0.5 || (Math.abs(absBy - xAbs) <= 0.5 && apart < xApart))) {
            hasX = true
            xTo = to
            xEdge = 0
            xToEdge = 2
            xAt = r
            xFrom = top < t ? top : t
            xTill = bottom > b ? bottom : b
            xBy = by
            xAbs = absBy
            xApart = apart
          }
          const theirMidX = (l + r) / 2
          by = theirMidX - midX
          absBy = by < 0 ? -by : by
          if (absBy <= limit && (!hasX || absBy < xAbs - 0.5 || (Math.abs(absBy - xAbs) <= 0.5 && apart < xApart))) {
            hasX = true
            xTo = to
            xEdge = 1
            xToEdge = 1
            xAt = theirMidX
            xFrom = top < t ? top : t
            xTill = bottom > b ? bottom : b
            xBy = by
            xAbs = absBy
            xApart = apart
          }
          by = l - right
          absBy = by < 0 ? -by : by
          if (absBy <= limit && (!hasX || absBy < xAbs - 0.5 || (Math.abs(absBy - xAbs) <= 0.5 && apart < xApart))) {
            hasX = true
            xTo = to
            xEdge = 2
            xToEdge = 0
            xAt = l
            xFrom = top < t ? top : t
            xTill = bottom > b ? bottom : b
            xBy = by
            xAbs = absBy
            xApart = apart
          }
          by = r - right
          absBy = by < 0 ? -by : by
          if (absBy <= limit && (!hasX || absBy < xAbs - 0.5 || (Math.abs(absBy - xAbs) <= 0.5 && apart < xApart))) {
            hasX = true
            xTo = to
            xEdge = 2
            xToEdge = 2
            xAt = r
            xFrom = top < t ? top : t
            xTill = bottom > b ? bottom : b
            xBy = by
            xAbs = absBy
            xApart = apart
          }
          if (hasX && xAbs <= 0.5 && xApart === 0) xLocked = true
        }
        if (!yLocked && gy <= limit && !(hasY && yAbs <= 0.5 && !(apart < yApart))) {
          let by = t - top
          let absBy = by < 0 ? -by : by
          if (absBy <= limit && (!hasY || absBy < yAbs - 0.5 || (Math.abs(absBy - yAbs) <= 0.5 && apart < yApart))) {
            hasY = true
            yTo = to
            yEdge = 0
            yToEdge = 0
            yAt = t
            yFrom = left < l ? left : l
            yTill = right > r ? right : r
            yBy = by
            yAbs = absBy
            yApart = apart
          }
          by = b - top
          absBy = by < 0 ? -by : by
          if (absBy <= limit && (!hasY || absBy < yAbs - 0.5 || (Math.abs(absBy - yAbs) <= 0.5 && apart < yApart))) {
            hasY = true
            yTo = to
            yEdge = 0
            yToEdge = 2
            yAt = b
            yFrom = left < l ? left : l
            yTill = right > r ? right : r
            yBy = by
            yAbs = absBy
            yApart = apart
          }
          const theirMidY = (t + b) / 2
          by = theirMidY - midY
          absBy = by < 0 ? -by : by
          if (absBy <= limit && (!hasY || absBy < yAbs - 0.5 || (Math.abs(absBy - yAbs) <= 0.5 && apart < yApart))) {
            hasY = true
            yTo = to
            yEdge = 1
            yToEdge = 1
            yAt = theirMidY
            yFrom = left < l ? left : l
            yTill = right > r ? right : r
            yBy = by
            yAbs = absBy
            yApart = apart
          }
          by = t - bottom
          absBy = by < 0 ? -by : by
          if (absBy <= limit && (!hasY || absBy < yAbs - 0.5 || (Math.abs(absBy - yAbs) <= 0.5 && apart < yApart))) {
            hasY = true
            yTo = to
            yEdge = 2
            yToEdge = 0
            yAt = t
            yFrom = left < l ? left : l
            yTill = right > r ? right : r
            yBy = by
            yAbs = absBy
            yApart = apart
          }
          by = b - bottom
          absBy = by < 0 ? -by : by
          if (absBy <= limit && (!hasY || absBy < yAbs - 0.5 || (Math.abs(absBy - yAbs) <= 0.5 && apart < yApart))) {
            hasY = true
            yTo = to
            yEdge = 2
            yToEdge = 2
            yAt = b
            yFrom = left < l ? left : l
            yTill = right > r ? right : r
            yBy = by
            yAbs = absBy
            yApart = apart
          }
          if (hasY && yAbs <= 0.5 && yApart === 0) yLocked = true
        }
        if (xLocked && yLocked) break
      }
      if (hasX) {
        out[0] = xTo
        out[1] = xEdge
        out[2] = xToEdge
        out[3] = xAt
        out[4] = xFrom
        out[5] = xTill
        out[6] = xBy
      }
      if (hasY) {
        out[7] = yTo
        out[8] = yEdge
        out[9] = yToEdge
        out[10] = yAt
        out[11] = yFrom
        out[12] = yTill
        out[13] = yBy
      }
      return (hasX ? 1 : 0) | (hasY ? 2 : 0)
    },
    slot(rects, count, pLeft, pTop, pRight, pBottom, x, y, leadX, leadY, flexRow, out) {
      const len = Math.min(count, capacity)
      if (len === 0) {
        out[0] = -1
        out[1] = 0
        out[2] = pLeft + 4
        out[3] = pTop + 4
        out[4] = Math.max(8, pRight - pLeft - 8)
        out[5] = 2
        out[6] = 0
        return 0
      }
      let bestIdx = 0
      let bestSq = Infinity
      for (let n = 0, k = 0; n < len; n++, k += 5) {
        const dx1 = rects[k]! - x,
          dx2 = x - rects[k + 2]!
        const dx = dx1 > 0 ? (dx2 > dx1 ? dx2 : dx1) : dx2 > 0 ? dx2 : 0
        const dxSq = dx * dx
        if (dxSq >= bestSq) continue
        const dy1 = rects[k + 1]! - y,
          dy2 = y - rects[k + 3]!
        const dy = dy1 > 0 ? (dy2 > dy1 ? dy2 : dy1) : dy2 > 0 ? dy2 : 0
        const d = dxSq + dy * dy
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
        if (idx < 0 || idx >= len) return false
        const k = idx * 5
        const ot = rects[k + 1]!,
          ob = rects[k + 3]!
        return Math.min(ob, bb) - Math.max(ot, bt) > Math.min(ob - ot, bh) / 2
      }
      const prevIdx = bestIdx - 1
      const nextIdx = bestIdx + 1 < len ? bestIdx + 1 : -1
      const across = beside(prevIdx) || beside(nextIdx) || (prevIdx < 0 && nextIdx < 0 && flexRow)
      const mid = (idx: number) => {
        const k = idx * 5
        return across
          ? rects[k]! + (rects[k + 2]! - rects[k]!) / 2
          : rects[k + 1]! + (rects[k + 3]! - rects[k + 1]!) / 2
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
        if (idx < 0 || idx >= len) return false
        const k = idx * 5
        return rects[k + 1]! >= bb - 1 || (across && beside(idx) && rects[k]! >= br - 1)
      }
      let hasLater = first || later(nextIdx) || later(prevIdx)
      if (!hasLater) {
        const skipStart = Math.max(0, bestIdx - 1)
        const skipEnd = Math.min(len - 1, bestIdx + 1)
        for (let n = 0; n < len; n++) {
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
      return 1
    },
    container(rects, count, x, y) {
      const n = Math.min(count, capacity)
      for (let i = 0; i < n; i++) {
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
    },
    zone(left, top, right, bottom, x, y, sized, handleReach, grab, edges) {
      if (sized) {
        const cx = left + (right - left) / 2,
          cy = top + (bottom - top) / 2
        const hx = [left, right, right, left, cx, right, cx, left]
        const hy = [top, top, bottom, bottom, top, cy, bottom, cy]
        for (let dir = 0; dir < 8; dir++) {
          if (Math.abs(x - hx[dir]!) <= handleReach && Math.abs(y - hy[dir]!) <= handleReach) return (1 << 4) | dir
        }
      }
      const inside = x >= left && x <= right && y >= top && y <= bottom
      const d0 = inside ? y - top - edges[4]! : x >= left && x <= right ? top - y : -1
      const d1 = inside ? right - edges[5]! - x : y >= top && y <= bottom ? x - right : -1
      const d2 = inside ? bottom - edges[6]! - y : x >= left && x <= right ? y - bottom : -1
      const d3 = inside ? x - left - edges[7]! : y >= top && y <= bottom ? left - x : -1
      const depths = [d0, d1, d2, d3]
      const bandOff = inside ? 0 : 8
      let bestSide = -1
      let bestD = 0
      for (let side = 0; side < 4; side++) {
        const d = depths[side]!
        if (d >= 0 && d <= Math.max(edges[bandOff + side]!, grab) && (bestSide < 0 || d < bestD)) {
          bestSide = side
          bestD = d
        }
      }
      return bestSide < 0 ? 0 : ((inside ? 2 : 3) << 4) | bestSide
    },
    resize(kind, index, dx, dy, w0, h0, flags, edges, out) {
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
      const sideMask =
        shift || (!alt && b1 === b0 && b2 === b0 && b3 === b0)
          ? 0b1111
          : alt || edges[bandOff + side]! !== edges[bandOff + ((side + 2) % 4)]!
            ? 1 << side
            : (1 << side) | (1 << ((side + 2) % 4))
      out[0] = sideMask
      out[1] = value
      out[2] = 0
      out[3] = 0
      out[4] = 0
    },
    place(p, out) {
      const TAB = 22,
        TUCK = 9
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
      const pinned = (flags & 8) !== 0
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

      if (pinned) {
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
    },
  }
}
