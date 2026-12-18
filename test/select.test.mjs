import assert from "node:assert/strict"
import { test } from "vitest"
import { A, P1, PAGE, withFrame } from "./frame.mjs"

// The same page two levels deeper, so the row has ancestors the tool may select. Nothing moves on screen.
const NESTED = PAGE.replace("<body>", '<body><main><section id="free" class="card">').replace(
  "</body>",
  "</section></main></body>",
)

// What the tool drew on its last frame, read from the shadow root the frame puts it in.
const drawn = (read) =>
  read(async () => {
    await new Promise(requestAnimationFrame)
    const root = document.querySelector("my-review").shadowRoot
    const shown = (el) => el.style.display !== "none"
    const box = (el) => {
      const r = el.getBoundingClientRect()
      return [r.left, r.top, r.width, r.height].map(Math.round)
    }
    return {
      current: root.querySelector(".mv-name [aria-current]")?.textContent ?? null,
      crumbs: Array.from(root.querySelectorAll(".mv-name button"), (el) => el.textContent),
      hover: Array.from(root.querySelectorAll(".mv-hover"), (el) => el)
        .filter(shown)
        .map(box),
      tags: Array.from(root.querySelectorAll(".mv-tag"), (el) => el)
        .filter(shown)
        .map((el) => el.textContent),
      editing: !!root.querySelector(".mv-format"),
    }
  })
const boxOf = (read, selector) =>
  read((s) => {
    const r = document.querySelector(s).getBoundingClientRect()
    return [r.left, r.top, r.width, r.height].map(Math.round)
  }, selector)

test("the bar names only the selection, and its parent button outlines and selects the parent", async () => {
  await withFrame(async ({ page, read }) => {
    await page.mouse.click(A.x, A.y)
    const shown = await drawn(read)
    assert.equal(shown.current, "div#a")
    assert.deepEqual(shown.crumbs, [])
    assert.equal(
      await read(() => document.querySelector("my-review").shadowRoot.querySelector(".mv-name").textContent),
      "div#a",
    )

    const parent = page.frames()[1].locator(".mv-bar [data-do=parent]")
    await parent.hover()
    const hovering = await drawn(read)
    assert.deepEqual(hovering.hover, [await boxOf(read, "#row")])
    assert.ok(hovering.tags.includes("div#row"))

    await parent.click()
    assert.equal((await drawn(read)).current, "div#row")
  }, NESTED)
})

test("a double-click climbs to the parent, again and again, but edits text where there is text", async () => {
  await withFrame(async ({ page, read }) => {
    // The row's own padding, outside its boxes.
    await page.mouse.dblclick(5, 5)
    assert.equal((await drawn(read)).current, "section#free.card")
    await page.mouse.dblclick(5, 5)
    assert.equal((await drawn(read)).current, "main")
    // The body is not something to select, so the climb stops at main.
    await page.mouse.dblclick(5, 5)
    assert.equal((await drawn(read)).current, "main")

    // A single click still takes the deepest element.
    await page.mouse.click(5, 5)
    assert.equal((await drawn(read)).current, "div#row")

    // The row's bar covers the first paragraph until the row is deselected.
    await page.keyboard.press("Escape")
    await drawn(read)
    await page.mouse.dblclick(P1.x, P1.y)
    assert.equal((await drawn(read)).editing, true)
  }, NESTED)
})

test("hovering the page names what a click will take", async () => {
  await withFrame(async ({ page, read }) => {
    await page.mouse.move(A.x, A.y)
    const { hover, tags } = await drawn(read)
    assert.deepEqual(hover, [await boxOf(read, "#a")])
    assert.deepEqual(tags, ["div#a"])
  })
})

test("the bar is a dark pill with 28px buttons and a quiet focus ring", async () => {
  await withFrame(async ({ page, read }) => {
    await page.mouse.click(A.x, A.y)
    await drawn(read)
    await page.keyboard.press("Shift")
    const look = await read(() => {
      const root = document.querySelector("my-review").shadowRoot
      const bar = getComputedStyle(root.querySelector(".mv-bar"))
      const parent = root.querySelector("[data-do=parent]")
      parent.focus()
      const ring = getComputedStyle(parent)
      return {
        background: bar.backgroundColor,
        border: bar.border,
        radius: bar.borderRadius,
        heights: Array.from(root.querySelectorAll(".mv-bar button"), (el) => el.getBoundingClientRect().height),
        focused: parent.matches(":focus-visible"),
        ring: [ring.outlineStyle, ring.outlineWidth, ring.outlineColor, ring.outlineOffset],
        keys: parent.getAttribute("aria-keyshortcuts"),
        title: parent.title,
      }
    })
    assert.equal(look.background, "rgba(17, 17, 17, 0.92)")
    assert.equal(look.border, "1px solid rgba(255, 255, 255, 0.12)")
    assert.equal(look.radius, "12px")
    assert.ok(look.heights.length > 5 && look.heights.every((height) => height === 28), String(look.heights))
    assert.equal(look.focused, true)
    assert.deepEqual(look.ring, ["solid", "1px", "rgba(255, 255, 255, 0.45)", "-1px"])
    assert.equal(look.keys, "Shift+Enter")
    assert.equal(look.title, "Select parent (Shift Enter or double-click)")
  })
})

test("on a 320px wide screen the bar stays inside the viewport", async () => {
  await withFrame(async ({ page, read }) => {
    await page.setViewportSize({ width: 320, height: 600 })
    await page.mouse.click(P1.x, P1.y)
    await drawn(read)
    const fit = await read(() => {
      const root = document.querySelector("my-review").shadowRoot
      const bar = root.querySelector(".mv-bar").getBoundingClientRect()
      return { left: bar.left, right: bar.right, width: innerWidth }
    })
    assert.equal(fit.width, 320)
    assert.ok(fit.left >= 0 && fit.right <= fit.width, JSON.stringify(fit))
  }, NESTED)
})

test("duplicate shows a square with a plus, not the copy icon of two squares", async () => {
  await withFrame(async ({ page, read }) => {
    await page.mouse.click(A.x, A.y)
    const button = await read(() => {
      const it = document.querySelector("my-review").shadowRoot.querySelector("[data-do=duplicate]")
      return {
        svg: it.querySelector("svg").innerHTML,
        label: it.getAttribute("aria-label"),
        keys: it.getAttribute("aria-keyshortcuts"),
      }
    })
    assert.doesNotMatch(button.svg, /M4 16a2 2 0 0 1-2-2V4/)
    assert.equal(button.svg.match(/<rect/g).length, 1)
    assert.match(button.svg, /M12 8v8M8 12h8/)
    assert.deepEqual([button.label, button.keys], ["Duplicate", "Meta+D Control+D"])
  })
})
