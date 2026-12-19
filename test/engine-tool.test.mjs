// The tool with the Rust engine and without it, on the same page in one session: the same gestures must select, draw
// and record exactly the same things.
import assert from "node:assert/strict"
import { test } from "vitest"
import { ABS, PAGE, withFrame } from "./frame.mjs"

// A row narrower than the frame and a margin around the page, so a marquee can enclose the row and let it stand for
// its three boxes.
const HTML = PAGE.replace("body{margin:0;", "body{margin:8px;").replace(
  "#row{display:flex;",
  "#row{width:320px;display:flex;",
)
const A = { x: 68, y: 48 }
const B = { x: 170, y: 40 }
const C = { x: 288, y: 48 }
const A_EAST = { x: 118, y: 48 }

// Fractional points along a wavy line, so ties and half pixels come up.
const path = (from, to, steps) =>
  Array.from({ length: steps }, (_, i) => {
    const t = (i + 1) / steps
    return {
      x: from.x + (to.x - from.x) * t + 3.3 * Math.sin(i * 1.7),
      y: from.y + (to.y - from.y) * t + 2.6 * Math.cos(i),
    }
  })

// What the tool shows once it has drawn: every box, guide and tag in its layer, and the toolbar.
const drawn = (read) =>
  read(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() =>
            resolve(
              Array.from(
                document.querySelector("my-review").shadowRoot.querySelectorAll(".mv-fx > *, .mv-card, .mv-nav"),
              )
                .filter((el) => el.checkVisibility())
                .map((el) => `${el.className} ${el.getAttribute("style")} ${el.textContent}`),
            ),
          ),
        ),
      ),
  )

/** Runs one pointer gesture with or without the engine (`modes[i]` for the move to point i) and puts the page back. */
async function gesture({ page, read, changes }, modes, from, points, { modifier, key, select } = {}) {
  const use = (wasm) => read((on) => window.tool.useEngine(on ? window.engine : null), wasm)
  await use(modes[0])
  if (select) {
    await read((sel) => window.tool.select(document.querySelector(sel)), select)
    await drawn(read)
  }
  if (modifier) await page.keyboard.down(modifier)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  const seen = []
  for (const [i, point] of points.entries()) {
    if (modes[i] !== modes[i - 1]) await use(modes[i])
    await page.mouse.move(point.x, point.y)
    seen.push(await drawn(read))
  }
  await page.mouse.up()
  if (modifier) await page.keyboard.up(modifier)
  if (key) await page.keyboard.press(key)
  seen.push(await drawn(read))
  const record = await changes()
  await read(() => {
    window.tool.reset()
    window.tool.select(null)
  })
  return { seen, record }
}

const GESTURES = {
  marquee: [{ x: 4, y: 4 }, path({ x: 4, y: 4 }, { x: 470.5, y: 240.25 }, 28), { key: "ArrowRight" }],
  "free drag": [ABS, path(ABS, { x: 262.4, y: 101.7 }, 30)],
  "drag out of a row": [B, path(B, { x: 171.5, y: 150.5 }, 30), { modifier: "Alt" }],
  "straight drag": [ABS, path(ABS, { x: 240, y: 214 }, 24), { modifier: "Shift" }],
  "reorder in row": [A, path(A, { x: C.x + 24, y: C.y }, 24)],
  "resize handle": [A_EAST, path(A_EAST, { x: A_EAST.x + 42.5, y: A_EAST.y + 8 }, 16), { select: "#a" }],
}

test("each gesture selects, draws and records the same with the engine as without", async () => {
  await withFrame(async (frame) => {
    for (const [name, [from, points, options]] of Object.entries(GESTURES)) {
      const js = await gesture(
        frame,
        points.map(() => false),
        from,
        points,
        options,
      )
      const wasm = await gesture(
        frame,
        points.map(() => true),
        from,
        points,
        options,
      )
      assert.deepEqual(wasm, js, name)
      assert.ok(js.record.length > 0, `${name} records a change`)
    }
    // The gestures exercise what the engine computes: guides, drop line, resize tag, and a marquee.
    const shown = (await gesture(frame, [false], ...GESTURES["free drag"])).seen.flat().join("\n")
    assert.match(shown, /mv-guide/)
    const reorder = (await gesture(frame, [true], ...GESTURES["reorder in row"])).seen.flat().join("\n")
    assert.match(reorder, /mv-line/)
    const resize = (await gesture(frame, [true], ...GESTURES["resize handle"])).seen.flat().join("\n")
    assert.match(resize, /mv-tag-size/)
    const marquee = await gesture(
      frame,
      GESTURES.marquee[1].map(() => true),
      ...GESTURES.marquee,
    )
    assert.deepEqual(
      marquee.record.map((change) => change.target.selector),
      ["#row", "#col", "#abs"],
    )
  }, HTML)
}, 60_000)

test("useEngine switches in the middle of a gesture without changing what happens", async () => {
  await withFrame(async (frame) => {
    for (const [name, [from, points, options]] of Object.entries(GESTURES)) {
      const js = await gesture(
        frame,
        points.map(() => false),
        from,
        points,
        options,
      )
      const half = points.length >> 1
      const on = await gesture(
        frame,
        points.map((_, i) => i >= half),
        from,
        points,
        options,
      )
      const off = await gesture(
        frame,
        points.map((_, i) => i < half),
        from,
        points,
        options,
      )
      assert.deepEqual(on, js, `${name}, engine on halfway`)
      assert.deepEqual(off, js, `${name}, engine off halfway`)
    }
  }, HTML)
}, 60_000)
