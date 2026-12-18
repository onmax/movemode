import assert from "node:assert/strict"
import { formatMoveChange, MoveChangeSchema } from "movemode/change"
import { createMoveTool, createTargets } from "movemode"
import * as v from "valibot"
import { test } from "vitest"
import { A, ABS, P1, PAGE, withFrame } from "./frame.mjs"

const field = (page, name) => page.frames()[1].getByLabel(name, { exact: true })
const styleAttr = (read, selector) => read((s) => document.querySelector(s).getAttribute("style"), selector)
const panelBox = (read) =>
  read(() => {
    const panel = document.querySelector("my-review").shadowRoot.querySelector(".mv-panel")
    return panel && !panel.hidden ? panel.getBoundingClientRect().toJSON() : null
  })
const undo = (read) => read(() => window.tool.undo())

async function styling(run, html = PAGE) {
  await withFrame(async (frame) => {
    await frame.page.mouse.click(P1.x, P1.y)
    await frame.page.keyboard.press("s")
    await run(frame)
  }, html)
}

test("the bar button and S open and close the panel, and aria-expanded follows", async () => {
  await withFrame(async ({ page, read }) => {
    await page.mouse.click(P1.x, P1.y)
    const button = page.frames()[1].locator(".mv-bar [data-do=style]")
    assert.equal(await button.getAttribute("aria-expanded"), "false")
    assert.equal(await panelBox(read), null)
    await button.click()
    assert.equal(await button.getAttribute("aria-expanded"), "true")
    assert.ok(await panelBox(read))
    await page.keyboard.press("s")
    assert.equal(await button.getAttribute("aria-expanded"), "false")
    assert.equal(await panelBox(read), null)
    await page.keyboard.press("s")
    assert.equal(await button.getAttribute("aria-expanded"), "true")
    await page.mouse.click(A.x, A.y)
    assert.ok(await panelBox(read), "the open state outlives the selection")
  })
})

test("a font size typed and entered is set inline and recorded with where it started", async () => {
  await styling(async ({ page, read, changes }) => {
    await field(page, "Font size").fill("20")
    await page.keyboard.press("Enter")
    assert.equal(await styleAttr(read, "#p1"), "font-size: 20px;")
    const [change, ...rest] = await changes()
    assert.equal(rest.length, 0)
    assert.deepEqual(change.style, [{ prop: "font-size", from: "14px", to: "20px" }])
    assert.ok(v.safeParse(MoveChangeSchema, change).success)
    assert.equal(formatMoveChange(change).split("\n")[1], "Style: font-size 14px → 20px")
    assert.equal(await field(page, "Font size").inputValue(), "20px")
  })
})

test("arrow keys scrub the page live and the whole gesture is one undo step", async () => {
  await styling(async ({ page, read }) => {
    await field(page, "Font size").focus()
    for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowUp")
    assert.equal(await styleAttr(read, "#p1"), "font-size: 17px;")
    await page.keyboard.press("Shift+ArrowUp")
    await page.keyboard.press("Alt+ArrowDown")
    assert.equal(await styleAttr(read, "#p1"), "font-size: 26.9px;")
    await page.keyboard.press("Tab")
    await undo(read)
    assert.equal(await styleAttr(read, "#p1"), null)
    await read(() => window.tool.redo())
    assert.equal(await styleAttr(read, "#p1"), "font-size: 26.9px;")
  })
})

test("an invalid value changes nothing, and Escape puts the field back and leaves it", async () => {
  await styling(async ({ page, read, changes }) => {
    const size = field(page, "Font size")
    await size.fill("big")
    await page.keyboard.press("Enter")
    assert.equal(await styleAttr(read, "#p1"), null)
    assert.equal(await size.inputValue(), "14px")
    await size.fill("30")
    await page.keyboard.press("Escape")
    assert.equal(await size.inputValue(), "14px")
    assert.equal(await read(() => document.querySelector("my-review").shadowRoot.activeElement), null)
    assert.equal(await styleAttr(read, "#p1"), null)
    assert.deepEqual(await changes(), [])
  })
})

test("a color typed in the text field applies, and the record gives it in hex", async () => {
  await styling(async ({ page, read, changes }) => {
    await field(page, "Text color").fill("#2563eb")
    await page.keyboard.press("Enter")
    assert.equal(await styleAttr(read, "#p1"), "color: rgb(37, 99, 235);")
    assert.equal(await field(page, "Text color picker").inputValue(), "#2563eb")
    const [change] = await changes()
    assert.deepEqual(change.style, [{ prop: "color", from: "#000000", to: "#2563eb" }])
  })
})

test("with two elements selected, differing values show Mixed and one commit sets both as one step", async () => {
  await withFrame(async ({ page, read, changes }) => {
    await page.mouse.click(A.x, A.y)
    await page.keyboard.down("Shift")
    await page.mouse.click(ABS.x, ABS.y)
    await page.keyboard.up("Shift")
    await page.keyboard.press("s")
    const width = field(page, "Width")
    assert.equal(await width.inputValue(), "")
    assert.equal(await width.getAttribute("placeholder"), "Mixed")
    await width.fill("80")
    await page.keyboard.press("Enter")
    assert.equal(await styleAttr(read, "#a"), "width: 80px;")
    assert.equal(await styleAttr(read, "#abs"), "width: 80px;")
    assert.equal(await width.inputValue(), "80px")
    const all = await changes()
    assert.deepEqual(
      all.map((change) => [change.target.selector, change.style]),
      [
        ["#a", [{ prop: "width", from: "100px", to: "80px" }]],
        ["#abs", [{ prop: "width", from: "50px", to: "80px" }]],
      ],
    )
    await undo(read)
    assert.equal(await styleAttr(read, "#a"), null)
    assert.equal(await styleAttr(read, "#abs"), null)
  })
})

test("undo, redo, revert and reset put the style attribute back exactly", async () => {
  const html = PAGE.replace('<p id="p1">', '<p id="p1" style="color:red;  padding : 2px">')
  await styling(async ({ page, read }) => {
    const outer = () => read(() => document.querySelector("#p1").outerHTML)
    const before = await outer()
    await field(page, "Font size").fill("20")
    await page.keyboard.press("Enter")
    await field(page, "Text color").fill("blue")
    await page.keyboard.press("Enter")
    const after = await outer()
    assert.notEqual(after, before)
    await undo(read)
    await undo(read)
    assert.equal(await outer(), before)
    await read(() => window.tool.redo())
    await read(() => window.tool.redo())
    assert.equal(await outer(), after)
    await read(() => window.tool.revert(document.querySelector("#p1")))
    assert.equal(await outer(), before)
    await field(page, "Font size").fill("22")
    await page.keyboard.press("Enter")
    await read(() => window.tool.reset())
    assert.equal(await outer(), before)
  }, html)
})

test("padding is one linked field that opens to four sides, recorded as the shorthand until the sides differ", async () => {
  await styling(async ({ page, changes }) => {
    await field(page, "Padding").fill("20")
    await page.keyboard.press("Enter")
    assert.deepEqual((await changes())[0].style, [{ prop: "padding", from: "0px", to: "20px" }])
    await field(page, "Padding on each side").click()
    assert.equal(await field(page, "Padding").isVisible(), false)
    await field(page, "Padding top").fill("30")
    await page.keyboard.press("Enter")
    assert.deepEqual((await changes())[0].style, [
      { prop: "padding-top", from: "0px", to: "30px" },
      { prop: "padding-right", from: "0px", to: "20px" },
      { prop: "padding-bottom", from: "0px", to: "20px" },
      { prop: "padding-left", from: "0px", to: "20px" },
    ])
  })
})

test("a value set back to where it started leaves no entry", async () => {
  await styling(async ({ page, changes }) => {
    await field(page, "Font size").fill("20")
    await page.keyboard.press("Enter")
    await field(page, "Font size").fill("14")
    await page.keyboard.press("Enter")
    assert.deepEqual(await changes(), [])
  })
})

test("flex fields appear only for a flex or grid element, and typography only for text", async () => {
  await styling(async ({ page, read }) => {
    const shown = (name) => field(page, name).isVisible()
    assert.equal(await shown("Gap"), false)
    assert.equal(await shown("Font size"), true)
    await read(() => window.tool.select(document.querySelector("#row")))
    assert.equal(await shown("Gap"), true)
    assert.equal(await shown("Justify content"), true)
    assert.equal(await page.frames()[1].getByRole("group", { name: "Direction" }).isVisible(), true)
    assert.equal(await shown("Font size"), false)
    await page.frames()[1].getByRole("group", { name: "Display" }).getByText("grid").click()
    assert.equal(await styleAttr(read, "#row"), "display: grid;")
    assert.equal(await shown("Gap"), true)
    assert.equal(await page.frames()[1].getByRole("group", { name: "Direction" }).isVisible(), false)
  })
})

test("with panel: false there is no panel or button, and setStyle records the same change", async () => {
  await withFrame(async ({ page, read, changes }) => {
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
    await page.mouse.click(P1.x, P1.y)
    await page.keyboard.press("s")
    assert.equal(
      await read(
        () => document.querySelector("my-review").shadowRoot.querySelectorAll(".mv-panel, [data-do=style]").length,
      ),
      0,
    )
    await read(() => window.tool.setStyle(document.querySelector("#p1"), "font-size", "nope"))
    await read(() => window.tool.setStyle(document.querySelector("#p1"), "font-size", "20px"))
    assert.equal(await read(() => window.tool.styleOf(document.querySelector("#p1"))["font-size"]), "20px")
    const [change] = await changes()
    assert.deepEqual(change.style, [{ prop: "font-size", from: "14px", to: "20px" }])
    await undo(read)
    assert.equal(await styleAttr(read, "#p1"), null)
  })
})

test("on a 390px wide screen the panel is a bottom sheet inside the viewport, clear of the bar", async () => {
  await withFrame(async ({ page, read }) => {
    await page.setViewportSize({ width: 390, height: 600 })
    await page.mouse.click(P1.x, P1.y)
    await page.keyboard.press("s")
    const box = await panelBox(read)
    const view = await read(() => ({ w: innerWidth, h: innerHeight }))
    assert.deepEqual([box.left, box.right, box.bottom], [0, view.w, view.h])
    assert.ok(box.height <= view.h / 2 + 1)
    const bar = await read(() =>
      document.querySelector("my-review").shadowRoot.querySelector(".mv-bar").getBoundingClientRect().toJSON(),
    )
    assert.ok(bar.bottom <= box.top, "the panel does not cover the bar")
  })
})

test("clicks and keys inside the panel do not reach the page or change the selection", async () => {
  await styling(async ({ page, read, changes }) => {
    await read(() => {
      window.heard = 0
      for (const type of ["click", "pointerdown", "keydown"]) document.addEventListener(type, () => window.heard++)
    })
    const current = () =>
      read(() => document.querySelector("my-review").shadowRoot.querySelector(".mv-name [aria-current]").textContent)
    const box = await panelBox(read)
    await page.mouse.click(box.left + 40, box.top + 20)
    await page.mouse.click(box.left + 120, box.top + 60)
    await page.frames()[1].getByRole("group", { name: "Text align" }).getByText("center").focus()
    await page.keyboard.press("Backspace")
    await page.keyboard.press("Enter")
    assert.equal(await styleAttr(read, "#p1"), "text-align: center;")
    assert.equal(await current(), "p#p1")
    assert.equal(await read(() => window.heard), 0)
    assert.equal((await changes()).length, 1)
  })
})

test("the panel shows lengths to one decimal and a clear color as transparent, and the record keeps the exact value", async () => {
  const html = PAGE.replace('<p id="p1">', '<p id="p1" style="width:139.875px;height:30.015625px">')
  await withFrame(async ({ page, read, changes }) => {
    await page.mouse.click(A.x, A.y)
    await page.keyboard.press("s")
    await read(() => window.tool.select(document.querySelector("#p1")))
    assert.equal(await field(page, "Width").inputValue(), "139.9px")
    assert.equal(await field(page, "Height").inputValue(), "30px")
    await field(page, "Height").fill("40")
    await page.keyboard.press("Enter")
    assert.deepEqual((await changes())[0].style, [{ prop: "height", from: "30.02px", to: "40px" }])
    await read(() => window.tool.select(document.querySelector("#col")))
    assert.equal(await field(page, "Background color").inputValue(), "transparent")
    assert.equal(await field(page, "Background color picker").getAttribute("data-clear"), "")
  }, html)
})

test("pointer moves over other elements read none of the selected element's styles again", async () => {
  await styling(async ({ page, read }) => {
    await page.mouse.move(A.x, A.y)
    await read(() => {
      const native = window.getComputedStyle
      window.reads = 0
      window.getComputedStyle = (el, pseudo) => {
        if (document.querySelector("#col").contains(el)) window.reads++
        return native(el, pseudo)
      }
    })
    for (const x of [170, 280, 60, 170, 280]) {
      await page.mouse.move(x, 40)
      await read(() => new Promise((done) => requestAnimationFrame(() => done())))
    }
    assert.equal(await read(() => window.reads), 0)
  })
})

test("every control in the panel has an accessible name", async () => {
  await styling(async ({ read }) => {
    await read(() => window.tool.select(document.querySelector("#row")))
    const unnamed = await read(() =>
      Array.from(
        document.querySelector("my-review").shadowRoot.querySelectorAll(".mv-panel :is(input,select,button)"),
        (el) => (el.getAttribute("aria-label") || el.textContent.trim() ? null : el.outerHTML),
      ).filter(Boolean),
    )
    assert.deepEqual(unnamed, [])
  })
})

test("at 1280 × 800 the panel shows every field without scrolling, for text, a heading and a container", async () => {
  const html = PAGE.replace("</body>", '<h1 id="title">A heading</h1></body>')
  await styling(async ({ page, read }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.evaluate(() => (document.querySelector("iframe").style.height = "800px"))
    const scrolls = () =>
      read(() => {
        const body = document.querySelector("my-review").shadowRoot.querySelector(".mv-panel-body")
        return [body.scrollHeight, body.clientHeight]
      })
    for (const selector of ["#p1", "#title", "#row"]) {
      await read((s) => window.tool.select(document.querySelector(s)), selector)
      const [scroll, client] = await scrolls()
      assert.ok(scroll <= client, `${selector} scrolls: ${scroll} > ${client}`)
    }
    assert.equal(await field(page, "Gap").isVisible(), true)
  }, html)
})

test("a field's glyph sits inside it: typing writes the style, and dragging the glyph scrubs it as one step", async () => {
  await styling(async ({ page, read, changes }) => {
    await field(page, "Line height").fill("24")
    await page.keyboard.press("Enter")
    assert.equal(await styleAttr(read, "#p1"), "line-height: 24px;")
    await undo(read)
    const glyph = await page.frames()[1].locator(".mv-field[title='Font size'] .mv-glyph").boundingBox()
    const size = await field(page, "Font size").boundingBox()
    assert.ok(
      glyph.x >= size.x - 30 && glyph.x + glyph.width <= size.x + 1 && Math.abs(glyph.y - size.y) < 2,
      "the glyph leads the input",
    )
    await page.mouse.move(glyph.x + glyph.width / 2, glyph.y + glyph.height / 2)
    await page.mouse.down()
    await page.mouse.move(glyph.x + glyph.width / 2 + 20, glyph.y + glyph.height / 2, { steps: 5 })
    await page.mouse.up()
    assert.equal(await styleAttr(read, "#p1"), "font-size: 24px;")
    assert.deepEqual((await changes())[0].style, [{ prop: "font-size", from: "14px", to: "24px" }])
    await undo(read)
    assert.equal(await styleAttr(read, "#p1"), null)
  })
})
