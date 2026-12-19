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
      row: {
        left: root.querySelector(".mv-bar").firstElementChild.getBoundingClientRect().left,
        right: root.querySelector(".mv-bar").lastElementChild.getBoundingClientRect().right,
      },
      nav: box(root.querySelector(".mv-nav")),
      el: box(document.querySelector(s)),
      up: root.querySelector(".mv-card").hasAttribute("data-up"),
    }
  }, selector)

const open = async (page) => {
  await page.frames()[1].locator(".mv-bar [data-do=style]").click()
}

test("the three moves hang as a tab centred on the row, on the side opposite the open panel", async () => {
  await withFrame(async ({ page, read }) => {
    await page.mouse.click(40, 15)
    await read(() => window.tool.select(document.querySelector("#p1")))
    const closed = await boxes(read)
    await open(page)
    const opened = await boxes(read)
    for (const shown of [closed, opened]) {
      // The panel grows away from the row's edge the tab hangs from; the card is placed for it while closed too.
      const top = !opened.up
      const tuck = top ? shown.nav.bottom - shown.card.top : shown.card.bottom - shown.nav.top,
        visible = top ? shown.card.top - shown.nav.top : shown.nav.bottom - shown.card.bottom
      assert.ok(tuck >= 6 && tuck <= 12, JSON.stringify(shown))
      assert.ok(visible >= 19 && visible <= 24, JSON.stringify(shown))
      const mid = (shown.nav.left + shown.nav.right) / 2
      assert.ok(Math.abs(mid - (shown.row.left + shown.row.right) / 2) <= 1.5, JSON.stringify(shown))
      const { nav, el } = shown
      const clear = nav.bottom <= el.top || nav.top >= el.bottom || nav.right <= el.left || nav.left >= el.right
      assert.ok(clear, `the tab leaves the box clear: ${JSON.stringify(shown)}`)
      const hit = await read(
        ({ x, y }) => {
          const root = document.querySelector("my-review").shadowRoot
          const top = root.elementFromPoint(x, y)
          return top?.closest(".mv-card") ? "card" : top?.closest(".mv-nav") ? "nav" : "other"
        },
        { x: mid, y: top ? shown.card.top + 3 : shown.card.bottom - 3 },
      )
      assert.equal(hit, "card", "the card paints above the tab")
    }
    const look = await read(() => {
      const root = document.querySelector("my-review").shadowRoot
      const nav = root.querySelector(".mv-nav")
      const style = getComputedStyle(nav)
      return {
        bg: style.backgroundColor,
        border: style.borderTopWidth,
        radius: parseFloat(style.borderTopLeftRadius),
        filter: style.filter,
        shadow: style.boxShadow,
        inside: root.querySelectorAll(".mv-card [data-do=parent]").length,
      }
    })
    assert.notEqual(look.bg, "rgba(0, 0, 0, 0)")
    assert.equal(look.border, "1px")
    assert.equal(look.radius, 8)
    assert.equal(look.shadow, "none")
    assert.equal(look.inside, 0)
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
    assert.ok(
      after.nav.top >= after.card.bottom - 12 && after.nav.bottom <= after.el.top,
      "the tab hangs between row and box",
    )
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

test("the closed row stays beside the box, with room for the tab, while the page scrolls", async () => {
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
      const { bar, el, nav } = await boxes(read)
      // Placed for the open panel: above or below the box, or beside it when the whole panel only fits there.
      const beside = bar.left >= el.right || bar.right <= el.left
      const gap = beside
        ? Math.max(bar.left - el.right, el.left - bar.right)
        : bar.bottom <= el.top
          ? el.top - bar.bottom
          : bar.top - el.bottom
      assert.ok(gap >= 0 && gap <= (beside ? 10 : 36), `scrolled ${y}: ${JSON.stringify({ bar, el })}`)
      assert.ok(nav.bottom <= el.top || nav.top >= el.bottom || beside, `scrolled ${y}: the tab covers the box`)
      // Beside, the row starts level with the box, or higher only as far as the open panel needs to fit.
      if (beside && el.top >= 8) assert.ok(bar.top <= el.top + 1, `scrolled ${y}: ${JSON.stringify({ bar, el })}`)
    }
  }, TALL)
})

test("opening and closing the style panel moves no corner of the card", async () => {
  await withFrame(async ({ page, read }) => {
    for (const [width, height] of [
      [1280, 800],
      [1280, 720],
    ]) {
      await page.setViewportSize({ width, height })
      await page.evaluate((h) => (document.querySelector("iframe").style.height = `${h}px`), height)
      for (const selector of ["#p1", "#row", "#b", "#p1 + *"]) {
        await read(() => window.tool.select(null))
        await read((s) => window.tool.select(document.querySelector(s) ?? document.querySelector("#p1")), selector)
        const anchor = async () => {
          const shown = await boxes(read, "#p1")
          const left = await read(() =>
            document.querySelector("my-review").shadowRoot.querySelector(".mv-card").hasAttribute("data-left"),
          )
          return {
            x: left ? shown.card.right : shown.card.left,
            y: shown.up ? shown.card.bottom : shown.card.top,
            shown,
          }
        }
        const before = await anchor()
        await open(page)
        const after = await anchor()
        const body = await read(() => {
          const b = document.querySelector("my-review").shadowRoot.querySelector(".mv-panel-body")
          return b.scrollHeight - b.clientHeight
        })
        const tag = `${selector} ${width}x${height} ${JSON.stringify([before, after])}`
        assert.ok(Math.abs(after.x - before.x) <= 1 && Math.abs(after.y - before.y) <= 1, tag)
        assert.ok(body <= 0, `scrolls ${tag}`)
        await open(page)
        const closed = await anchor()
        assert.ok(Math.abs(closed.x - before.x) <= 1 && Math.abs(closed.y - before.y) <= 1, `closing ${tag}`)
      }
    }
  })
})
