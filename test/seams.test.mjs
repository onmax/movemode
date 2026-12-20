// Where features built apart meet: styling, text editing, duplicating and history on the same elements.
import assert from "node:assert/strict"
import { formatMoveChange, MoveChangeSchema } from "movemode/change"
import { createMoveTool, createTargets } from "movemode"
import * as v from "valibot"
import { test } from "vitest"
import { A, P1, PAGE, withFrame } from "./frame.mjs"

const field = (page, name) => page.frames()[1].getByLabel(name, { exact: true })
const html = (read, selector = "body") => read((s) => document.querySelector(s).outerHTML, selector)
const valid = (change) => assert.ok(v.safeParse(MoveChangeSchema, change).success, JSON.stringify(change))
const lines = (change) => formatMoveChange(change).split("\n")
const shadow = (read, selector) =>
  read((s) => document.querySelector("my-review").shadowRoot.querySelectorAll(s).length, selector)

async function retype(page, text) {
  await page.keyboard.press("Enter")
  await page.keyboard.press("ControlOrMeta+A")
  await page.keyboard.type(text)
  await page.keyboard.press("Enter")
}

test("a style edit on a copy is the original's, under On the copy, and undo, redo and reset put the row back", async () => {
  await withFrame(async ({ page, read, changes }) => {
    const published = await html(read, "#row")
    await page.mouse.click(A.x, A.y)
    await page.keyboard.press("ControlOrMeta+D")
    const copied = await html(read, "#row")
    await page.keyboard.press("s")
    await field(page, "Font size").fill("150")
    await page.keyboard.press("Enter")
    const styled = await html(read, "#row")
    assert.match(styled, /<div style="font-size: 150px;">A<\/div>/)

    const [change, ...rest] = await changes()
    assert.equal(rest.length, 0)
    valid(change)
    assert.equal(change.target.selector, "#a")
    assert.deepEqual(change.style, [{ prop: "font-size", from: "14px", to: "150px" }])
    assert.equal(change.cloned.to.index, 2)
    assert.deepEqual(lines(change).slice(2, 4), ["On the copy:", "Style: font-size 14px → 150px"])

    await read(() => window.tool.undo())
    assert.equal(await html(read, "#row"), copied)
    await read(() => window.tool.undo())
    assert.equal(await html(read, "#row"), published)
    await read(() => (window.tool.redo(), window.tool.redo()))
    assert.equal(await html(read, "#row"), styled)
    await read(() => window.tool.reset())
    assert.equal(await html(read, "#row"), published)
  })
})

test("formatting words in a copy is recorded as Markdown for the copy, under the original's name", async () => {
  await withFrame(async ({ page, changes }) => {
    await page.mouse.click(P1.x, P1.y)
    await page.keyboard.press("ControlOrMeta+D")
    await page.keyboard.press("Enter")
    await page.keyboard.press("ControlOrMeta+A")
    await page.keyboard.press("ControlOrMeta+B")
    await page.keyboard.press("Enter")
    const [change, ...rest] = await changes()
    assert.equal(rest.length, 0)
    valid(change)
    assert.equal(change.target.selector, "#p1")
    assert.equal(change.text, undefined)
    assert.deepEqual(change.format, { from: "One", to: "**One**" })
    assert.deepEqual(lines(change).slice(2, 4), ["On the copy:", 'Formatting: "One" → "**One**"'])
  })
})

test("a copy of a styled and retyped element says so on the copy, so the agent can make it from the source", async () => {
  await withFrame(async ({ page, read, changes }) => {
    await page.mouse.click(P1.x, P1.y)
    await read(() => window.tool.setStyle(document.querySelector("#p1"), "font-size", "20px"))
    await retype(page, "Two")
    await page.keyboard.press("ControlOrMeta+D")
    assert.equal(
      await read(() => document.querySelector("#p1").nextElementSibling.outerHTML),
      '<p style="font-size: 20px;">Two</p>',
    )
    const [original, copy, ...rest] = await changes()
    assert.equal(rest.length, 0)
    for (const change of [original, copy]) valid(change)
    assert.equal(original.cloned, undefined)
    assert.equal(copy.target.selector, "#p1")
    assert.equal(copy.cloned.to.index, 2)
    // The source has the published element: the copy's lines say everything it differs by.
    assert.deepEqual(copy.style, [{ prop: "font-size", from: "14px", to: "20px" }])
    assert.deepEqual(copy.text, { from: "One", to: "Two" })
    assert.match(lines(copy)[1], /^Duplicated: a copy is now 2nd of 3 in section .+, after p "One" and before p /)
    assert.deepEqual(lines(copy).slice(2, 5), ["On the copy:", "Style: font-size 14px → 20px", 'Text: "One" → "Two"'])

    // An edit to the original after the copy was made stays the original's.
    await read(() => window.tool.setStyle(document.querySelector("#p1"), "color", "red"))
    const [, again] = await changes()
    assert.deepEqual(again.style, copy.style)
  })
})

test("a copy of an element whose children were retyped, nudged and deleted carries them inside the copy", async () => {
  const NESTED = PAGE.replace('<div id="a">A</div>', '<div id="a"><span id="a1">A</span><b id="a2">!</b></div>')
  await withFrame(async ({ page, read, changes }) => {
    // A click gives the frame the keyboard.
    await page.mouse.click(A.x, A.y)
    await read(() => window.tool.select(document.querySelector("#a1")))
    await retype(page, "Z")
    await page.keyboard.press("Alt+ArrowRight")
    await read(() => window.tool.select(document.querySelector("#a2")))
    await page.keyboard.press("Backspace")
    await read(() => window.tool.select(document.querySelector("#a")))
    await page.keyboard.press("ControlOrMeta+D")
    const entries = await changes()
    for (const change of entries) valid(change)
    const inside = entries.filter((change) => change.cloned?.within)
    assert.deepEqual(
      inside.map((change) => [change.target.selector, change.text, change.shift, change.removed]),
      [
        ["#a1", { from: "A", to: "Z" }, { dx: 1, dy: 0 }, undefined],
        ["#a2", undefined, undefined, true],
      ],
    )
    assert.equal(lines(inside[0])[1], 'Inside a copy: the copy of div "A!" `#a` holds a copy of this element.')
  }, NESTED)
})

test("with panel: false, Control+D still copies and S does nothing", async () => {
  await withFrame(async ({ page, read, changes, ids }) => {
    await read(
      ([tool, targets]) => {
        window.tool.stop()
        const host = document.querySelector("my-review")
        const { pathOf, labelOf } = new Function(`return (${targets})`)()()
        window.tool = new Function(`return (${tool})`)()({
          layer: host.shadowRoot.querySelector(".layer"),
          pathOf: (element) => pathOf(element),
          labelOf,
          isPage: (element) => element !== host,
          panel: false,
        })
        window.tool.start()
      },
      [createMoveTool.toString(), createTargets.toString()],
    )
    await page.mouse.click(A.x, A.y)
    await page.keyboard.press("s")
    await page.keyboard.press("ControlOrMeta+D")
    assert.deepEqual(await ids("#row > div"), ["a", "", "b", "c"])
    assert.equal(await shadow(read, ".mv-panel"), 0)
    const [change] = await changes()
    valid(change)
    assert.equal(change.cloned.to.index, 2)
  })
})

test("undo while a copy's text is being edited ends the edit first, and leaves nothing editable behind", async () => {
  await withFrame(async ({ page, read }) => {
    const published = await html(read, "#row")
    await page.mouse.click(A.x, A.y)
    await page.keyboard.press("ControlOrMeta+D")
    const copied = await html(read, "#row")
    await page.keyboard.press("Enter")
    await page.keyboard.press("ControlOrMeta+A")
    await page.keyboard.type("Z")
    await read(() => window.tool.undo())
    assert.equal(await shadow(read, ".mv-format"), 0)
    assert.equal(await read(() => document.querySelectorAll("[contenteditable]").length), 0)
    assert.equal(await html(read, "#row"), copied)
    await read(() => window.tool.undo())
    assert.equal(await html(read, "#row"), published)
    await page.keyboard.press("Tab")
    await read(() => (window.tool.redo(), window.tool.redo()))
    assert.match(await html(read, "#row"), /<div id="a">A<\/div><div>Z<\/div>/)
  })
})

test("undo while a style field is scrubbing a copy ends the gesture first, and the field's blur adds nothing", async () => {
  await withFrame(async ({ page, read }) => {
    const published = await html(read, "#row")
    await page.mouse.click(A.x, A.y)
    await page.keyboard.press("ControlOrMeta+D")
    const copied = await html(read, "#row")
    await page.keyboard.press("s")
    await field(page, "Font size").focus()
    await page.keyboard.press("ArrowUp")
    await read(() => window.tool.undo())
    assert.equal(await html(read, "#row"), copied)
    await read(() => window.tool.undo())
    assert.equal(await html(read, "#row"), published)
    await page.mouse.click(600, 500)
    await read(() => (window.tool.redo(), window.tool.redo()))
    assert.match(await html(read, "#row"), /<div id="a">A<\/div><div style="font-size: 15px;">A<\/div>/)
  })
})

test("reset during a scrub puts the style back, and stop or changes() keep the scrub as one step", async () => {
  await withFrame(async ({ page, read, changes }) => {
    // Selected without a click, so that two scrubs in a row are not a double-click.
    const scrub = async () => {
      await read(() => window.tool.select(document.querySelector("#a")))
      if (!(await shadow(read, ".mv-panel:not([hidden])"))) await page.keyboard.press("s")
      await field(page, "Font size").focus()
      await page.keyboard.press("ArrowUp")
    }
    await scrub()
    await read(() => window.tool.reset())
    assert.equal(await read(() => document.querySelector("#a").getAttribute("style")), null)
    await page.keyboard.press("Tab")
    assert.equal(await read(() => document.querySelector("#a").getAttribute("style")), null)
    assert.deepEqual(await changes(), [])

    await scrub()
    const [change] = await changes()
    assert.deepEqual(change.style, [{ prop: "font-size", from: "14px", to: "15px" }])
    await read(() => window.tool.reset())

    await scrub()
    await read(() => window.tool.stop())
    assert.equal(await read(() => document.querySelector("#a").getAttribute("style")), "font-size: 15px;")
    await read(() => window.tool.undo())
    assert.equal(await read(() => document.querySelector("#a").getAttribute("style")), null)
  })
})

test("a style edit, then a move, then two undos put the element and its style back", async () => {
  await withFrame(async ({ page, read, changes }) => {
    const published = await html(read, "#row")
    await page.mouse.click(A.x, A.y)
    await page.keyboard.press("s")
    await field(page, "Font size").fill("150")
    await page.keyboard.press("Enter")
    await page.keyboard.press("Escape")
    await page.keyboard.press("ArrowRight")
    const [change] = await changes()
    valid(change)
    assert.deepEqual(change.style, [{ prop: "font-size", from: "14px", to: "150px" }])
    assert.equal(change.move.to.index, 2)
    await read(() => window.tool.undo())
    assert.match(await html(read, "#row"), /^<div id="row"><div id="a" style="font-size: 150px;">A<\/div>/)
    await read(() => window.tool.undo())
    assert.equal(await html(read, "#row"), published)
  })
})

test("while text is edited with the panel open, S types an s and Control+D copies nothing", async () => {
  await withFrame(async ({ page, read, ids, changes }) => {
    await page.mouse.click(P1.x, P1.y)
    await page.keyboard.press("s")
    assert.equal(await shadow(read, ".mv-panel:not([hidden])"), 1)
    await page.keyboard.press("Enter")
    await page.keyboard.press("ControlOrMeta+A")
    await page.keyboard.type("s")
    await page.keyboard.press("ControlOrMeta+D")
    assert.equal(await shadow(read, ".mv-panel:not([hidden])"), 1)
    await page.keyboard.press("Enter")
    assert.deepEqual(await ids("#col > p"), ["p1", "p2"])
    const [change, ...rest] = await changes()
    assert.equal(rest.length, 0)
    assert.deepEqual(change.text, { from: "One", to: "s" })
  })
})

test("the style record stops at 24 entries and still reads and validates", async () => {
  await withFrame(async ({ read, changes }) => {
    await read(() => {
      const a = document.querySelector("#a")
      const set = (prop, value) => window.tool.setStyle(a, prop, value)
      for (const [i, side] of ["top", "right", "bottom", "left"].entries()) {
        set(`padding-${side}`, `${i + 1}px`)
        set(`margin-${side}`, `${i + 1}px`)
        set(`border-${side}-width`, `${i + 1}px`)
        set(`border-${side}-style`, ["solid", "dashed", "dotted", "double"][i])
        set(`border-${side}-color`, ["red", "blue", "green", "black"][i])
      }
      for (const corner of ["top-left", "top-right", "bottom-right", "bottom-left"])
        set(`border-${corner}-radius`, corner.length + "px")
      set("width", "120px")
      set("opacity", "0.5")
    })
    const [change] = await changes()
    valid(change)
    assert.equal(change.style.length, 24)
    assert.equal(lines(change)[1].split("; ").length, 24)
  })
})

test("changes() twice gives the same entries and leaves the page as it was", async () => {
  await withFrame(async ({ page, read, changes }) => {
    await page.mouse.click(A.x, A.y)
    await page.keyboard.press("ControlOrMeta+D")
    await read(() => window.tool.setStyle(document.querySelector("#b"), "color", "red"))
    // The copy's bar sits over the paragraph, so the paragraph is selected without a click.
    await read(() => window.tool.select(document.querySelector("#p1")))
    await retype(page, "Two")
    await page.keyboard.press("Alt+ArrowRight")
    await page.keyboard.press("ArrowDown")
    const before = await html(read)
    const first = await changes()
    assert.equal(await html(read), before)
    assert.deepEqual(await changes(), first)
    assert.equal(await html(read), before)
    assert.equal(first.length, 3)
  })
})

test("a host selector error leaves edits in place for another read and undo", async () => {
  await withFrame(async ({ read, changes }) => {
    await read((tool) => {
      window.tool.stop()
      const host = document.querySelector("my-review")
      let first = true
      window.tool = new Function(`return (${tool})`)()({
        layer: host.shadowRoot.querySelector(".layer"),
        pathOf(element) {
          if (first) {
            first = false
            throw new Error("host selector unavailable")
          }
          return "#" + element.id
        },
        labelOf: (element) => element.tagName,
        isPage: (element) => element !== host,
      })
      window.tool.start()
      window.tool.setStyle(document.querySelector("#a"), "width", "84px")
    }, createMoveTool.toString())
    const width = () => read(() => document.querySelector("#a").style.width)
    await assert.rejects(changes(), /host selector unavailable/)
    assert.equal(await width(), "84px")
    assert.equal((await changes()).length, 1)
    await read(() => window.tool.undo())
    assert.equal(await width(), "")
  })
})
