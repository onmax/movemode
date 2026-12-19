// Random runs of every kind of edit, each undone and redone in full: the page and the record come back exactly.
import assert from "node:assert/strict"
import { MoveChangeSchema } from "movemode/change"
import * as v from "valibot"
import { test } from "vitest"
import { A, C, withFrame } from "./frame.mjs"

test("any mix of edits undoes to the exact page and redoes to the same record", async () => {
  await withFrame(async ({ page, read }) => {
    await page.mouse.click(A.x, A.y)
    const runs = await read((count) => {
      // mulberry32: the same seed gives the same run.
      let seed = 1
      const random = () => {
        seed = (seed + 0x6d2b79f5) | 0
        let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
      }
      const any = (list) => list[Math.floor(random() * list.length)]
      const tool = window.tool
      const key = (key, more = {}, at = document.body) =>
        at.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...more }))
      const OPS = {
        move: () => key(any(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"])),
        shift: () => key(any(["ArrowUp", "ArrowRight"]), { altKey: true, shiftKey: random() < 0.5 }),
        text: (el) => {
          key("Enter")
          if (!el.isContentEditable) return
          const text = [...el.childNodes].find((node) => node.nodeType === 3)
          if (random() < 0.5) text.nodeValue += any(["x", " y", '"q"'])
          else
            text.replaceWith(Object.assign(document.createElement(any(["b", "em"])), { textContent: text.nodeValue }))
          key("Enter", {}, el)
        },
        remove: () => key("Backspace"),
        duplicate: () => key("d", { ctrlKey: true }),
        style: (el) =>
          tool.setStyle(
            el,
            ...any([
              ["width", `${50 + Math.floor(random() * 100)}px`],
              ["color", any(["red", "#123456", "rgb(0 0 0 / 50%)"])],
              ["padding-top", "7px"],
              ["opacity", "0.5"],
            ]),
          ),
      }
      const published = document.body.innerHTML
      const failures = []
      const records = []
      for (let run = 0; run < count && !failures.length; run++) {
        const log = []
        const steps = 1 + Math.floor(random() * 6)
        for (let n = 0; n < steps; n++) {
          const els = [...document.querySelectorAll("#row, #col, #row > *, #col > *, #abs")].filter((el) =>
            el.checkVisibility(),
          )
          if (!els.length) break
          const el = any(els)
          const kind = any(Object.keys(OPS))
          log.push(`${kind} ${el.id || el.tagName}`)
          tool.select(el)
          OPS[kind](el)
        }
        const fail = (why) => failures.push(`run ${run}: ${log.join(", ")}: ${why}`)
        const edited = document.body.innerHTML
        const record = JSON.stringify(tool.changes().map((entry) => entry.change))
        if (document.body.innerHTML !== edited) fail("changes() left the page different")
        if (JSON.stringify(tool.changes().map((entry) => entry.change)) !== record) fail("changes() differs twice")
        for (let n = 0; n < steps * 2; n++) tool.undo()
        if (document.body.innerHTML !== published) fail(`undo left ${document.body.innerHTML.split("<script>")[0]}`)
        for (let n = 0; n < steps * 2; n++) tool.redo()
        if (document.body.innerHTML !== edited) fail(`redo left ${document.body.innerHTML.split("<script>")[0]}`)
        const again = JSON.stringify(tool.changes().map((entry) => entry.change))
        if (again !== record) fail(`redo recorded ${again}, not ${record}`)
        records.push(...JSON.parse(record))
        tool.reset()
        if (document.body.innerHTML !== published) fail(`reset left ${document.body.innerHTML.split("<script>")[0]}`)
      }
      return { failures, records }
    }, 300)
    assert.deepEqual(runs.failures, [])
    for (const change of runs.records) assert.ok(v.safeParse(MoveChangeSchema, change).success, JSON.stringify(change))
  })
})

test("a drag, kept, cancelled or undone, leaves no empty style attribute behind", async () => {
  await withFrame(async ({ page, read, drag }) => {
    const row = () => read(() => document.querySelector("#row").outerHTML)
    const published = await row()
    await page.mouse.move(A.x, A.y)
    await page.mouse.down()
    await page.mouse.move(C.x, C.y, { steps: 8 })
    await page.keyboard.press("Escape")
    await page.mouse.up()
    assert.equal(await row(), published)
    await drag(A, { x: C.x + 30, y: C.y })
    assert.match(await row(), /<div id="b">B<\/div><div id="c">C<\/div><div id="a">A<\/div>/)
    await read(() => window.tool.undo())
    assert.equal(await row(), published)
  })
})
