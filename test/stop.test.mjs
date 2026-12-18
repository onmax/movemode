// stop() in the middle of anything takes back every listener, node, contenteditable and inline style the tool added.
import assert from "node:assert/strict"
import { test } from "vitest"
import { A, C, withFrame } from "./frame.mjs"

/** Counts the listeners added anywhere in the frame from now on and not removed, by type. */
const watch = (read) =>
  read(() => {
    const live = new Map()
    const key = (target, type, fn, options) => [
      target,
      type,
      fn,
      typeof options === "boolean" ? options : !!options?.capture,
    ]
    const same = (a, b) => a.every((part, i) => part === b[i])
    const { addEventListener: add, removeEventListener: remove } = EventTarget.prototype
    EventTarget.prototype.addEventListener = function (type, fn, options) {
      const it = key(this, type, fn, options)
      if (![...live.keys()].some((was) => same(was, it))) live.set(it, type)
      return add.call(this, type, fn, options)
    }
    EventTarget.prototype.removeEventListener = function (type, fn, options) {
      const it = key(this, type, fn, options)
      for (const was of live.keys()) if (same(was, it)) live.delete(was)
      return remove.call(this, type, fn, options)
    }
    window.left = () =>
      [...live.keys()].filter(([target]) => !(target instanceof Node) || target.isConnected).map(([, type]) => type)
  })
const leftovers = (read) =>
  read(() => ({
    listeners: window.left(),
    layer: document.querySelector("my-review").shadowRoot.querySelector(".layer").childElementCount,
    editable: document.querySelectorAll("[contenteditable]").length,
    page: document.body.innerHTML.split("<script>")[0],
  }))

test("stop() during a text edit, a style scrub, a drag or a marquee leaves nothing of the tool behind", async () => {
  await withFrame(async ({ page, read }) => {
    const published = await read(() => document.body.innerHTML.split("<script>")[0])
    const clean = { listeners: [], layer: 0, editable: 0, page: published }
    await page.mouse.click(A.x, A.y)
    await watch(read)
    const restart = () => read(() => (window.tool.stop(), window.tool.start()))

    await restart()
    assert.ok((await read(() => window.left())).includes("keydown"))
    await read(() => window.tool.select(document.querySelector("#a")))
    await page.keyboard.press("Enter")
    await page.keyboard.press("ControlOrMeta+B")
    await read(() => window.tool.stop())
    const edited = await leftovers(read)
    assert.deepEqual({ ...edited, page: published }, clean)
    assert.match(edited.page, /<div id="a"><(b|strong)>A<\/\1><\/div>/)
    await read(() => (window.tool.start(), window.tool.reset()))

    await read(() => window.tool.select(document.querySelector("#a")))
    await page.keyboard.press("s")
    await page.frames()[1].getByLabel("Font size", { exact: true }).focus()
    await page.keyboard.press("ArrowUp")
    await read(() => (window.tool.stop(), window.tool.start(), window.tool.reset()))
    await read(() => window.tool.stop())
    assert.deepEqual(await leftovers(read), clean)
    await read(() => window.tool.start())

    for (const from of [A, { x: 600, y: 400 }]) {
      await page.mouse.move(from.x, from.y)
      await page.mouse.down()
      await page.mouse.move(C.x, C.y + 20, { steps: 6 })
      await read(() => window.tool.stop())
      await page.mouse.up()
      assert.deepEqual(await leftovers(read), clean, `stopped mid-drag from ${from.x}`)
      await read(() => window.tool.start())
    }
  })
})
