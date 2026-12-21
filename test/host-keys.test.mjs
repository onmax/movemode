// Keys pressed on the host's own controls belong to the host, even with an element selected.
import assert from "node:assert/strict"
import { createMoveTool, createTargets } from "movemode"
import { test } from "vitest"
import { A, PAGE, withFrame } from "./frame.mjs"

const HOSTED = PAGE.replace(
  "</body>",
  `<div id="host-ui" style="position:fixed;right:0;bottom:0"><button id="done">Done</button></div></body>`,
)

test("keys on a control the host excluded don't act on the selection, and the same keys on the page do", async () => {
  await withFrame(async ({ page, read, ids, changes }) => {
    await read(
      ([tool, targets]) => {
        window.tool.stop()
        const host = document.querySelector("my-review")
        const { pathOf, labelOf } = new Function(`return (${targets})`)()()
        window.tool = new Function(`return (${tool})`)()({
          layer: host.shadowRoot.querySelector(".layer"),
          pathOf: (element) => pathOf(element),
          labelOf,
          isPage: (element) => element !== host && element !== document.body && !element.closest("#host-ui"),
        })
        window.tool.start()
      },
      [createMoveTool.toString(), createTargets.toString()],
    )
    const current = () =>
      read(() => document.querySelector("my-review").shadowRoot.querySelector(".mv-card")?.getAttribute("aria-label"))
    const panelOpen = () =>
      read(() => !document.querySelector("my-review").shadowRoot.querySelector(".mv-panel").hidden)
    await page.mouse.click(A.x, A.y)
    await page.keyboard.press("ArrowRight")
    assert.deepEqual(await ids("#row > div"), ["b", "a", "c"])
    const open = await panelOpen()

    await read(() => document.querySelector("#done").focus())
    for (const key of ["Backspace", "Delete", "ArrowRight", "s", "Enter", "ControlOrMeta+D", "ControlOrMeta+Z"])
      await page.keyboard.press(key)
    assert.deepEqual(await ids("#row > div:not([style*=none])"), ["b", "a", "c"])
    assert.equal(await current(), "div#a")
    assert.equal(await panelOpen(), open)
    assert.equal((await changes()).length, 1)
    await page.keyboard.press("Tab")
    assert.equal(await current(), "div#a")

    await read(() => document.activeElement.blur())
    await page.keyboard.press("Meta+z")
    assert.deepEqual(await ids("#row > div"), ["a", "b", "c"])
    await page.keyboard.press("Meta+Shift+z")
    assert.deepEqual(await ids("#row > div"), ["b", "a", "c"])
    await page.keyboard.press("Backspace")
    assert.deepEqual(await ids("#row > div:not([style*=none])"), ["b", "c"])
  }, HOSTED)
})

test("the host can activate on Ctrl or Command click and leave plain clicks for selection", async () => {
  await withFrame(async ({ page, read }) => {
    await read(() => {
      window.clicks = 0
      document.querySelector("#a").addEventListener("click", () => window.clicks++)
      window.onMoveChange = (state) => (window.selected = state.selected)
      window.onActivate = (element, event) => {
        if (!event.ctrlKey && !event.metaKey) return false
        element.click()
        return true
      }
    })
    const state = () => read(() => [window.clicks, window.selected])
    await page.mouse.click(A.x, A.y)
    assert.deepEqual(await state(), [0, "div#a"])
    for (const [index, key] of ["Control", "Meta"].entries()) {
      await page.keyboard.down(key)
      await page.mouse.click(A.x, A.y)
      await page.keyboard.up(key)
      assert.deepEqual(await state(), [index + 1, null])
      await page.mouse.click(A.x, A.y)
      assert.deepEqual(await state(), [index + 1, "div#a"])
    }
  })
})
