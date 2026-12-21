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
const barBox = (read) =>
  read(async () => {
    await new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)))
    return document.querySelector("my-review").shadowRoot.querySelector(".mv-bar").getBoundingClientRect().toJSON()
  })
/** The panel's rect next to the bar's: the gap between them, and whether they overlap. */
const attached = async (read) => {
  const bar = await barBox(read)
  const panel = await panelBox(read)
  const gap = panel.top >= bar.bottom ? panel.top - bar.bottom : bar.top - panel.bottom
  const across = panel.left < bar.right && bar.left < panel.right
  return { bar, panel, gap, across }
}

async function styling(run, html = PAGE) {
  await withFrame(async (frame) => {
    await frame.page.mouse.click(P1.x, P1.y)
    await frame.page.keyboard.press("s")
    await run(frame)
  }, html)
}

test("the panel is folded until the bar's style button opens it, right under the bar, and it follows the selection", async () => {
  await withFrame(async ({ page, read }) => {
    await page.setViewportSize({ width: 1280, height: 800 })
    await page.evaluate(() => (document.querySelector("iframe").style.height = "800px"))
    await page.mouse.click(P1.x, P1.y)
    assert.equal(await panelBox(read), null, "folded by default, also on a wide screen")
    await page.frames()[1].locator(".mv-bar [data-do=style]").click()
    for (const selector of ["#p1", "#abs"]) {
      if (selector !== "#p1") await read((s) => window.tool.select(document.querySelector(s)), selector)
      const { bar, panel, gap, across } = await attached(read)
      assert.ok(gap >= 0 && gap <= 12 && across, `${selector} ${JSON.stringify({ bar, panel })}`)
      assert.ok(panel.top >= bar.bottom, "it opens under the bar")
    }
  })
})

test("the bar and the panel are one card: the bar is its top row and the panel opens under it, without a header", async () => {
  await styling(async ({ read }) => {
    const card = await read(async () => {
      await new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)))
      const root = document.querySelector("my-review").shadowRoot
      const card = root.querySelector(".mv-card")
      const style = getComputedStyle(card)
      const box = (s) => root.querySelector(s).getBoundingClientRect().toJSON()
      return {
        kids: Array.from(card.children, (el) => el.className),
        label: card.getAttribute("aria-label"),
        role: card.getAttribute("role"),
        border: [style.borderTopWidth, style.borderRadius],
        bare: [".mv-bar", ".mv-panel"]
          .map((s) => getComputedStyle(root.querySelector(s)))
          .map((s) => [s.borderTopWidth, s.backgroundColor]),
        header: root.querySelectorAll(".mv-panel header").length,
        box: box(".mv-card"),
        bar: box(".mv-bar"),
        panel: box(".mv-panel"),
      }
    })
    assert.deepEqual(card.kids, ["mv-bar", "mv-panel"])
    assert.deepEqual([card.role, card.label], ["group", "p#p1"])
    assert.deepEqual(card.border, ["1px", "12px"])
    assert.deepEqual(card.bare, [
      ["0px", "rgba(0, 0, 0, 0)"],
      ["0px", "rgba(0, 0, 0, 0)"],
    ])
    assert.equal(card.header, 0)
    assert.equal(card.bar.top, card.box.top + 1)
    assert.equal(card.panel.top, card.bar.bottom)
    assert.equal(card.panel.bottom, card.box.bottom - 1)
  })
})

test("the open card grows from a row that never covers the selection, also near the edges of the screen", async () => {
  const html = PAGE.replace(
    "</body>",
    '<p id="low" style="position:absolute;left:20px;top:560px">Low</p><p id="right" style="position:absolute;right:10px;top:300px">Right</p></body>',
  )
  await styling(async ({ read }) => {
    for (const selector of ["#p1", "#a", "#abs", "#low", "#right"]) {
      await read((s) => window.tool.select(document.querySelector(s)), selector)
      const [card, view] = await read(async () => {
        await new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)))
        const card = document.querySelector("my-review").shadowRoot.querySelector(".mv-card")
        return [card.getBoundingClientRect().toJSON(), [innerWidth, innerHeight]]
      })
      assert.ok(card.left >= 0 && card.top >= 0 && card.right <= view[0] && card.bottom <= view[1], selector)
    }
  }, html)
})

test("the card drags by its empty area, stays where it was put for the next selection, and stays on screen", async () => {
  await styling(async ({ page, read, changes }) => {
    const cardBox = () =>
      read(async () => {
        await new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)))
        return document.querySelector("my-review").shadowRoot.querySelector(".mv-card").getBoundingClientRect().toJSON()
      })
    const before = await cardBox()
    const bar = await barBox(read)
    // The bar's empty end, right of its last button.
    const from = { x: bar.right - 6, y: bar.top + bar.height / 2 }
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x + 100, from.y + 40, { steps: 6 })
    await page.mouse.up()
    const moved = await cardBox()
    assert.deepEqual([moved.left - before.left, moved.top - before.top], [100, 40])
    assert.equal(
      await read(() =>
        document.querySelector("my-review").shadowRoot.querySelector(".mv-card").getAttribute("aria-label"),
      ),
      "p#p1",
    )
    await read(() => window.tool.select(document.querySelector("#abs")))
    const next = await cardBox()
    assert.deepEqual([next.left, next.top], [moved.left, moved.top], "it stays put for the next selection")

    // Dragged past the edge, it stops inside the viewport.
    const end = await barBox(read)
    await page.mouse.move(end.right - 6, end.top + 10)
    await page.mouse.down()
    await page.mouse.move(2000, 2000, { steps: 4 })
    await page.mouse.up()
    const edge = await cardBox()
    const view = await read(() => [innerWidth, innerHeight])
    assert.ok(edge.right <= view[0] && edge.bottom <= view[1] && edge.right > view[0] - 12, JSON.stringify(edge))

    // Dragging it changed nothing on the page.
    assert.equal((await changes()).length, 0)
    await read(() => window.tool.select(null))
    await cardBox()
    await page.mouse.click(P1.x, P1.y)
    const placed = await cardBox()
    assert.ok(placed.left < edge.left, JSON.stringify({ placed, edge }))
  })
})

test("Escape and the style button fold the panel", async () => {
  await styling(async ({ page, read }) => {
    const frame = page.frames()[1]
    const button = frame.locator(".mv-bar [data-do=style]")
    await page.keyboard.press("Escape")
    assert.equal(await panelBox(read), null)
    assert.equal(await button.getAttribute("aria-expanded"), "false")
    assert.ok(await barBox(read).then((bar) => bar.width > 0), "the first Escape keeps the selection")
    await button.click()
    assert.ok(await panelBox(read))
    await button.click()
    assert.equal(await panelBox(read), null)
    assert.equal(await frame.getByRole("button", { name: "Close the style panel" }).count(), 0)
    await button.click()
    await frame.getByRole("group", { name: "Text align" }).getByText("center").focus()
    await page.keyboard.press("Escape")
    assert.equal(await panelBox(read), null)
    assert.equal(await read(() => document.querySelector("my-review").shadowRoot.activeElement?.dataset.do), "style")
  })
})

test("the panel has no size or spacing fields: those are edited on the canvas", async () => {
  await styling(async ({ read }) => {
    await read(() => window.tool.select(document.querySelector("#row")))
    const labels = await read(() =>
      Array.from(
        document
          .querySelector("my-review")
          .shadowRoot.querySelectorAll(".mv-panel :is(input,select,button,h3,[role=group])"),
        (el) => el.getAttribute("aria-label") ?? el.textContent,
      ),
    )
    for (const gone of ["Width", "Height", "Padding", "Margin", "Size", "Spacing", "Padding on each side"])
      assert.ok(!labels.includes(gone), gone)
    assert.ok(labels.includes("Gap"))
    assert.equal((await read(() => window.tool.styleOf(document.querySelector("#a")))).width, "100px")
  })
})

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
    const fill = field(page, "Background color")
    assert.equal(await fill.inputValue(), "")
    assert.equal(await fill.getAttribute("placeholder"), "Mixed")
    await fill.fill("#ff0000")
    await page.keyboard.press("Enter")
    assert.equal(await styleAttr(read, "#a"), "background-color: rgb(255, 0, 0);")
    assert.equal(await styleAttr(read, "#abs"), "background-color: rgb(255, 0, 0);")
    assert.equal(await fill.inputValue(), "#ff0000")
    const all = await changes()
    assert.deepEqual(
      all.map((change) => [change.target.selector, change.style]),
      [
        ["#a", [{ prop: "background-color", from: "#dddddd", to: "#ff0000" }]],
        ["#abs", [{ prop: "background-color", from: "#cccccc", to: "#ff0000" }]],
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

test("on a 390px wide screen the open card is a bottom sheet inside the viewport, with the bar on top", async () => {
  await withFrame(async ({ page, read }) => {
    await page.setViewportSize({ width: 390, height: 600 })
    await page.mouse.click(P1.x, P1.y)
    await page.keyboard.press("s")
    const bar = await barBox(read)
    const panel = await panelBox(read)
    const box = await read(() =>
      document.querySelector("my-review").shadowRoot.querySelector(".mv-card").getBoundingClientRect().toJSON(),
    )
    const view = await read(() => ({ w: innerWidth, h: innerHeight }))
    assert.deepEqual([box.left, box.right, box.bottom], [0, view.w, view.h])
    assert.ok(box.height <= view.h / 2 + 1)
    assert.ok(bar.top >= box.top && bar.bottom <= panel.top, "the bar is the sheet's top row")
  })
})

test("clicks and keys inside the panel do not reach the page or change the selection", async () => {
  await styling(async ({ page, read, changes }) => {
    await read(() => {
      window.heard = 0
      for (const type of ["click", "pointerdown", "keydown"]) document.addEventListener(type, () => window.heard++)
    })
    const current = () =>
      read(() => document.querySelector("my-review").shadowRoot.querySelector(".mv-card").getAttribute("aria-label"))
    // Opening the panel schedules card placement on the next animation frame.
    const { panel: box } = await attached(read)
    // A section heading, and the empty end of its row.
    await page.mouse.click(box.left + 40, box.top + 16)
    await page.mouse.click(box.right - 8, box.top + 16)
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
  const html = PAGE.replace('<p id="p1">', '<p id="p1" style="letter-spacing:1.375px;line-height:30.015625px">')
  await withFrame(async ({ page, read, changes }) => {
    await page.mouse.click(A.x, A.y)
    await page.keyboard.press("s")
    await read(() => window.tool.select(document.querySelector("#p1")))
    assert.equal(await field(page, "Tracking").inputValue(), "1.4px")
    assert.equal(await field(page, "Line height").inputValue(), "30px")
    await field(page, "Line height").fill("40")
    await page.keyboard.press("Enter")
    assert.deepEqual((await changes())[0].style, [{ prop: "line-height", from: "30.02px", to: "40px" }])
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

test("in a short viewport the open card fits inside it and its panel scrolls", async () => {
  const html = PAGE.replace(
    "</body>",
    '<div id="wide" style="position:absolute;left:10px;right:10px;top:150px;height:40px;background:#eee">Wide</div></body>',
  )
  await styling(async ({ page, read }) => {
    for (const [height, selector] of [
      [320, "#p1"],
      [260, "#a"],
      [420, "#wide"],
    ]) {
      await page.setViewportSize({ width: 900, height })
      await read((s) => window.tool.select(document.querySelector(s)), selector)
      const { card, bar, body, el, view } = await read(async (s) => {
        await new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)))
        const root = document.querySelector("my-review").shadowRoot
        const panelBody = root.querySelector(".mv-panel-body")
        return {
          card: root.querySelector(".mv-card").getBoundingClientRect().toJSON(),
          bar: root.querySelector(".mv-bar").getBoundingClientRect().toJSON(),
          body: [panelBody.scrollHeight, panelBody.clientHeight],
          el: document.querySelector(s).getBoundingClientRect().toJSON(),
          view: innerHeight,
        }
      }, selector)
      const at = `${selector} at ${height}px ${JSON.stringify({ card, el })}`
      assert.equal(view, height)
      assert.ok(card.top >= 8 && card.bottom <= height - 8, at)
      assert.ok(bar.top >= card.top && bar.bottom <= card.bottom, at)
      if (height < 400) assert.ok(body[0] > body[1], `the panel scrolls ${at}`)
    }
  }, html)
})

test("a see-through color is recorded with its alpha rounded, and a value that is no color as it came", async () => {
  await withFrame(async ({ read, changes }) => {
    await read(() => {
      const [a, b] = [document.querySelector("#a"), document.querySelector("#b")]
      window.tool.setStyle(a, "background-color", "rgba(10, 20, 30, 0.1)")
      window.tool.setStyle(b, "accent-color", "red")
    })
    const [first, second] = await changes()
    assert.deepEqual(first.style, [{ prop: "background-color", from: "#dddddd", to: "#0a141e1a" }])
    assert.deepEqual(second.style, [{ prop: "accent-color", from: "auto", to: "#ff0000" }])
  })
})
