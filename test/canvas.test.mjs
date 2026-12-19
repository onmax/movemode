// On the canvas: resize handles and padding and margin zones on the selection, recorded as style edits.
import assert from "node:assert/strict"
import { formatMoveChange } from "movemode/change"
import { test } from "vitest"
import { withFrame } from "./frame.mjs"

// One box: content 200 × 100, padding 20, margin 30, so its border box spans x 30–270 and y 30–170.
const PAGE = `<!doctype html><html><head><style>
body{margin:0;font:14px/20px sans-serif}
#box{width:200px;height:100px;padding:20px;margin:30px;background:#ddd}
</style></head><body><div id="box">Box</div></body></html>`
const CENTER = { x: 150, y: 100 }
const EAST = { x: 270, y: 100 }
const CORNER = { x: 270, y: 170 }
const PAD_TOP = { x: 150, y: 40 }
const MARGIN_TOP = { x: 150, y: 15 }

const attr = (read) => read(() => document.querySelector("#box").getAttribute("style"))
const frames = (read) => read(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))))
/** How many of the tool's drawn boxes with this class are on screen. */
const drawn = async (read, cls) => {
  await frames(read)
  return read(
    (c) =>
      [...document.querySelector("my-review").shadowRoot.querySelectorAll(`.mv-fx > .${c}`)].filter(
        (el) => el.style.display !== "none",
      ).length,
    cls,
  )
}
// The record's style lines for each changed element.
const lines = async (changes) =>
  (await changes()).map((change) =>
    formatMoveChange(change)
      .split("\n")
      .filter((line) => line.startsWith("Style:")),
  )

// The same box with the top and bottom padding equal and the sides different.
const PAIRED = PAGE.replace("padding:20px", "padding:20px 40px")

async function selected(run, page = PAGE) {
  await withFrame(async (frame) => {
    await frame.page.mouse.click(CENTER.x, CENTER.y)
    await run(frame)
  }, page)
}

test("the selection has eight handles, and dragging the east one 40px widens it as one recorded style edit", async () => {
  await selected(async ({ drag, read, changes }) => {
    assert.equal(await drawn(read, "mv-handle"), 8)
    await drag(EAST, { x: EAST.x + 40, y: EAST.y })
    assert.equal(await attr(read), "width: 240px;")
    assert.deepEqual(await lines(changes), [["Style: width 200px → 240px"]])
    await read(() => window.tool.undo())
    assert.equal(await attr(read), null, "undo leaves no style attribute behind")
    await read(() => window.tool.redo())
    assert.equal(await attr(read), "width: 240px;")
  })
})

test("a corner with Shift keeps the aspect ratio, and undo puts back the style the element had", async () => {
  await selected(async ({ drag, read }) => {
    await read(() => document.querySelector("#box").setAttribute("style", "color: red"))
    await drag(CORNER, { x: CORNER.x + 48, y: CORNER.y + 10 }, "Shift")
    // 240 × 140 grown to 288 × 168, less 40px of padding each way.
    assert.equal(await attr(read), "color: red; width: 248px; height: 128px;")
    await read(() => window.tool.undo())
    assert.equal(await attr(read), "color: red")
  })
})

test("the size tag follows a resize, and Escape mid-drag puts the box back and records nothing", async () => {
  await selected(async ({ page, read, changes }) => {
    await page.mouse.move(EAST.x, EAST.y)
    await page.mouse.down()
    await page.mouse.move(EAST.x + 30, EAST.y, { steps: 4 })
    assert.equal(await attr(read), "width: 230px;")
    assert.equal(await drawn(read, "mv-tag-size"), 1)
    assert.equal(
      await read(() => document.querySelector("my-review").shadowRoot.querySelector(".mv-tag-size").textContent),
      "270 × 140",
    )
    await page.keyboard.press("Escape")
    await page.mouse.up()
    assert.equal(await attr(read), null)
    assert.deepEqual(await changes(), [])
    assert.ok(await read(() => !!window.tool), "the selection survives the cancel")
    assert.equal(await drawn(read, "mv-handle"), 8)
  })
})

test("over equal padding every side lights up with one value tag, and dragging one edge sets all four", async () => {
  await selected(async ({ page, drag, read, changes }) => {
    await page.mouse.move(CENTER.x, CENTER.y)
    assert.equal(await drawn(read, "mv-space"), 0, "nothing over the content")
    await page.mouse.move(600, 400)
    assert.equal(await drawn(read, "mv-space"), 0, "nothing away from the selection")
    await page.mouse.move(PAD_TOP.x, PAD_TOP.y)
    assert.equal(await drawn(read, "mv-padding"), 4)
    assert.equal(
      await read(() => document.querySelector("my-review").shadowRoot.querySelectorAll(".mv-tag-padding").length),
      1,
    )
    await drag(PAD_TOP, { x: PAD_TOP.x, y: PAD_TOP.y + 10 })
    assert.equal(await read(() => getComputedStyle(document.querySelector("#box")).padding), "30px")
    assert.deepEqual(await lines(changes), [["Style: padding 20px → 30px"]])
    await read(() => window.tool.undo())
    assert.equal(await attr(read), null)
  })
})

test("with Alt a padding drag sets only the side under it", async () => {
  await selected(async ({ drag, read, changes }) => {
    await drag(PAD_TOP, { x: PAD_TOP.x, y: PAD_TOP.y + 10 }, "Alt")
    assert.equal(await attr(read), "padding-top: 30px;")
    assert.deepEqual(await lines(changes), [["Style: padding-top 20px → 30px"]])
  })
})

test("padding that matches only on the opposite side lights up and drags as a pair", async () => {
  await selected(async ({ page, drag, read }) => {
    await page.mouse.move(PAD_TOP.x, PAD_TOP.y)
    assert.equal(await drawn(read, "mv-padding"), 2)
    await drag(PAD_TOP, { x: PAD_TOP.x, y: PAD_TOP.y + 10 })
    assert.equal(await read(() => getComputedStyle(document.querySelector("#box")).padding), "30px 40px")
  }, PAIRED)
})

test("Shift on a padding drag sets all four sides, even when they differ", async () => {
  await selected(async ({ drag, read, changes }) => {
    await drag(PAD_TOP, { x: PAD_TOP.x, y: PAD_TOP.y + 6 }, "Shift")
    assert.equal(await read(() => getComputedStyle(document.querySelector("#box")).padding), "26px")
    assert.deepEqual(await lines(changes), [
      [
        "Style: padding-top 20px → 26px; padding-right 40px → 26px; padding-bottom 20px → 26px; padding-left 40px → 26px",
      ],
    ])
  }, PAIRED)
})

test("outside the border the margin zone shows, and dragging it outward grows the margin", async () => {
  await selected(async ({ page, drag, read, changes }) => {
    await page.mouse.move(MARGIN_TOP.x, MARGIN_TOP.y)
    assert.equal(await drawn(read, "mv-margin"), 4, "equal margins are linked")
    assert.equal(await drawn(read, "mv-padding"), 0)
    await drag(MARGIN_TOP, { x: MARGIN_TOP.x, y: MARGIN_TOP.y - 10 }, "Alt")
    assert.equal(await attr(read), "margin-top: 40px;")
    assert.deepEqual(await lines(changes), [["Style: margin-top 30px → 40px"]])
  })
})

test("a click in the padding still selects, and a double-click still edits the text", async () => {
  await selected(async ({ page, read }) => {
    await page.mouse.dblclick(PAD_TOP.x, PAD_TOP.y)
    assert.equal(await read(() => document.querySelector("#box").isContentEditable), true)
    assert.equal(await drawn(read, "mv-handle"), 0, "no handles while editing text")
    assert.equal(await attr(read), null)
  })
})

test("Ctrl+Alt+Arrow resizes by 1px, 10px with Shift, each one undo step", async () => {
  await selected(async ({ page, read }) => {
    await page.keyboard.press("Control+Alt+ArrowRight")
    await page.keyboard.press("Control+Alt+Shift+ArrowDown")
    assert.equal(await attr(read), "width: 201px; height: 110px;")
    await read(() => window.tool.undo())
    assert.equal(await attr(read), "width: 201px;")
  })
})

test("a multi-selection has no handles and no spacing zones", async () => {
  await withFrame(
    async ({ page, read }) => {
      await page.mouse.click(CENTER.x, CENTER.y)
      await page.keyboard.down("Shift")
      await page.mouse.click(150, 220)
      await page.keyboard.up("Shift")
      await page.mouse.move(PAD_TOP.x, PAD_TOP.y)
      assert.equal(await drawn(read, "mv-handle"), 0)
      assert.equal(await drawn(read, "mv-space"), 0)
    },
    PAGE.replace("</body>", '<div id="two" style="height:40px">Two</div></body>'),
  )
})

test("stop() mid-resize leaves no node or listener of the tool behind", async () => {
  await selected(async ({ page, read }) => {
    await read(() => {
      const { addEventListener: add, removeEventListener: remove } = EventTarget.prototype
      EventTarget.prototype.addEventListener = function (type, fn, options) {
        window.fns ??= new Map()
        window.fns.set(fn, `${type}${typeof options === "boolean" ? options : !!options?.capture}`)
        return add.call(this, type, fn, options)
      }
      EventTarget.prototype.removeEventListener = function (type, fn, options) {
        window.fns?.delete(fn)
        return remove.call(this, type, fn, options)
      }
      window.left = () => [...(window.fns ?? new Map()).values()]
      window.tool.stop()
      window.tool.start()
      window.tool.select(document.querySelector("#box"))
    })
    await page.mouse.move(PAD_TOP.x, PAD_TOP.y)
    await frames(read)
    await page.mouse.move(EAST.x, EAST.y)
    await page.mouse.down()
    await page.mouse.move(EAST.x + 20, EAST.y, { steps: 3 })
    await read(() => window.tool.stop())
    await page.mouse.up()
    const left = await read(() => ({
      listeners: window.left(),
      layer: document.querySelector("my-review").shadowRoot.querySelector(".layer").childElementCount,
    }))
    assert.deepEqual(left, { listeners: [], layer: 0 })
  })
})
