// A held arrow key records one edit per repeat. Reading the changes must not write the page's styles once for each.
import assert from "node:assert/strict"
import { test } from "vitest"
import { withFrame } from "./frame.mjs"

const HELD = { altKey: true, bubbles: true, cancelable: true }

test("reading, showing and resetting a held arrow key does not replay every repeat", async () => {
  await withFrame(async ({ read }) => {
    const out = await read(async (held) => {
      const { tool } = window
      const el = document.querySelector("#a")
      const press = (init) => document.body.dispatchEvent(new KeyboardEvent("keydown", { ...held, ...init }))
      const observer = new MutationObserver(() => {})
      observer.observe(el, { attributes: true })
      const writes = (run) => {
        observer.takeRecords()
        run()
        return observer.takeRecords().length
      }
      const results = []
      for (const init of [{ key: "ArrowRight" }, { key: "ArrowRight", ctrlKey: true }]) {
        tool.select(el)
        for (let i = 0; i < 50; i++) press(init)
        const style = el.getAttribute("style")
        let entry
        let published
        const reading = writes(() => (entry = tool.changes()[0].change))
        const showing = writes(() => tool.published(() => (published = el.getAttribute("style"))))
        const kept = el.getAttribute("style") === style
        // Each repeat is still its own undo step.
        tool.undo()
        const undone = tool.changes()[0].change
        tool.redo()
        const resetting = writes(() => tool.reset())
        results.push({
          edit: [entry, undone].map(({ shift, style }) => shift?.dx ?? style[0].to),
          published,
          kept,
          few: Math.max(reading, showing, resetting) < 10,
          left: el.getAttribute("style"),
        })
      }
      return results
    }, HELD)
    assert.deepEqual(out, [
      { edit: [50, 49], published: null, kept: true, few: true, left: null },
      { edit: ["150px", "149px"], published: null, kept: true, few: true, left: null },
    ])
  })
})

test("a style the page writes during or after a held arrow key stays", async () => {
  await withFrame(async ({ read }) => {
    const out = await read((held) => {
      const { tool } = window
      const el = document.querySelector("#a")
      const press = () => document.body.dispatchEvent(new KeyboardEvent("keydown", { ...held, key: "ArrowRight" }))
      const hold = () => {
        tool.select(el)
        for (let i = 0; i < 5; i++) press()
      }
      const state = () => [el.getAttribute("style"), tool.changes()[0]?.change.shift?.dx ?? null]
      const states = []
      // Another property: the nudges still come off and go back on around it.
      hold()
      el.style.color = "red"
      states.push(
        tool.published(() => el.getAttribute("style")),
        state(),
      )
      tool.reset()
      states.push(el.getAttribute("style"))
      el.removeAttribute("style")
      // The same property, even with a value one of the repeats had: the page owns it from then on.
      hold()
      el.style.translate = "3px"
      states.push(state())
      tool.reset()
      states.push(el.getAttribute("style"))
      el.removeAttribute("style")
      // While the page shows as published.
      hold()
      tool.published(() => (el.style.color = "red"))
      states.push(state())
      tool.published(() => (el.style.translate = "9px"))
      states.push(state())
      return states
    }, HELD)
    assert.deepEqual(out, [
      "color: red;",
      ["translate: 5px; color: red;", 5],
      "color: red;",
      ["translate: 3px;", null],
      "translate: 3px;",
      ["color: red; translate: 5px;", 5],
      ["color: red; translate: 9px;", null],
    ])
  })
})
