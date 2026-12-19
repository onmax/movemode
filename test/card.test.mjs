import assert from "node:assert/strict"
import { test } from "vitest"
import { PAGE, withFrame } from "./frame.mjs"

const TALL = PAGE.replace("</body>", '<div style="height:1500px"></div></body>')

/** The card, its action row, the nav pill and the selected element, as rects. */
const boxes = (read, selector = "#p1") =>
  read(async (s) => {
    await new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)))
    const root = document.querySelector("my-review").shadowRoot
    const box = (el) => el.getBoundingClientRect().toJSON()
    return {
      card: box(root.querySelector(".mv-card")),
      bar: box(root.querySelector(".mv-bar")),
      nav: box(root.querySelector(".mv-nav")),
      el: box(document.querySelector(s)),
      up: root.querySelector(".mv-card").hasAttribute("data-up"),
    }
  }, selector)

const open = async (page) => {
  await page.frames()[1].locator(".mv-bar [data-do=style]").click()
}

test("the three moves sit bare right above the card, left-aligned within 2px, closed and open", async () => {
  await withFrame(async ({ page, read }) => {
    await page.mouse.click(40, 15)
    await read(() => window.tool.select(document.querySelector("#p1")))
    const closed = await boxes(read)
    await open(page)
    for (const shown of [closed, await boxes(read)]) {
      assert.ok(Math.abs(shown.nav.left - shown.card.left) <= 2, JSON.stringify(shown))
      assert.ok(shown.card.top - shown.nav.bottom >= 3 && shown.card.top - shown.nav.bottom <= 5, JSON.stringify(shown))
      assert.ok(shown.nav.width <= 64 && shown.nav.height <= 20, "small")
    }
    const look = await read(() => {
      const root = document.querySelector("my-review").shadowRoot
      const nav = getComputedStyle(root.querySelector(".mv-nav"))
      return {
        bg: nav.backgroundColor,
        border: nav.borderTopWidth,
        shadow: nav.boxShadow,
        blur: nav.backdropFilter,
        inside: root.querySelectorAll(".mv-card [data-do=parent]").length,
      }
    })
    assert.deepEqual(look, { bg: "rgba(0, 0, 0, 0)", border: "0px", shadow: "none", blur: "none", inside: 0 })
  })
})

test("the moves go below a card at the very top of the viewport", async () => {
  await withFrame(async ({ read }) => {
    await read(() => window.tool.select(document.querySelector("#b")))
    const shown = await boxes(read, "#b")
    if (shown.card.top - 4 - shown.nav.height < 0) assert.ok(shown.nav.top >= shown.card.bottom, JSON.stringify(shown))
  })
})

test("opening the style panel leaves the row where it was, and it grows upward from a row above the box", async () => {
  await withFrame(async ({ page, read }) => {
    await page.setViewportSize({ width: 900, height: 800 })
    await page.evaluate(() => (document.querySelector("iframe").style.height = "800px"))
    await read(() => window.scrollTo(0, 0))
    await read(() => {
      const p = document.querySelector("#p1")
      p.style.marginTop = "400px"
    })
    await read(() => window.tool.select(document.querySelector("#p1")))
    const before = await boxes(read)
    await open(page)
    const after = await boxes(read)
    assert.ok(before.bar.bottom <= before.el.top, "the row is above the box")
    assert.ok(after.up, "opens upward")
    assert.ok(
      Math.abs(after.bar.top - before.bar.top) <= 1 && Math.abs(after.bar.left - before.bar.left) <= 1,
      "row stays",
    )
    assert.ok(Math.abs(after.nav.left - after.card.left) <= 2, "moves above the card")
    assert.ok(after.card.bottom <= after.el.top, "the panel does not cover the box")
  })
})

test("near the top of the viewport the row is below the box and the panel opens downward", async () => {
  await withFrame(async ({ page, read }) => {
    await page.mouse.click(40, 15)
    await read(() => window.tool.select(document.querySelector("#row")))
    const before = await boxes(read, "#row")
    await open(page)
    const after = await boxes(read, "#row")
    assert.ok(before.bar.top >= before.el.bottom, "the row is below")
    assert.ok(!after.up)
    assert.ok(
      Math.abs(after.bar.top - before.bar.top) <= 1 && Math.abs(after.bar.left - before.bar.left) <= 1,
      "row stays",
    )
  })
})

test("the closed row keeps within 10px of the box while the page scrolls", async () => {
  await withFrame(async ({ read }) => {
    await read(() => {
      const p = document.querySelector("#p1")
      p.style.marginTop = "400px"
    })
    await read(() => window.tool.select(document.querySelector("#p1")))
    for (const y of [0, 120, 200]) {
      await read(async (to) => {
        window.scrollTo(0, to)
        await new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)))
      }, y)
      const { bar, el } = await boxes(read)
      const gap = bar.bottom <= el.top ? el.top - bar.bottom : bar.top - el.bottom
      assert.ok(gap >= 0 && gap <= 10, `scrolled ${y}: ${JSON.stringify({ bar, el })}`)
    }
  }, TALL)
})
