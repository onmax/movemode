import assert from "node:assert/strict"
import { test } from "vitest"
import { A, C, P1, PAGE, withFrame } from "./frame.mjs"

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
      current: root.querySelector(".mv-card")?.getAttribute("aria-label") ?? null,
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

test("the card is named for the selection, its bar shows no name, and the parent button outlines and selects the parent", async () => {
  await withFrame(async ({ page, read }) => {
    await page.mouse.click(A.x, A.y)
    const shown = await drawn(read)
    assert.equal(shown.current, "div#a")
    assert.equal(
      await read(() => document.querySelector("my-review").shadowRoot.querySelector(".mv-bar").textContent.trim()),
      "",
    )

    const parent = page.frames()[1].locator(".mv-nav [data-do=parent]")
    await parent.hover()
    const hovering = await drawn(read)
    assert.deepEqual(hovering.hover, [await boxOf(read, "#row")])
    assert.ok(hovering.tags.includes("div#row"))

    await parent.click()
    assert.equal((await drawn(read)).current, "div#row")
  }, NESTED)
})

test("after climbing to the parent, the child button goes back down the same way", async () => {
  await withFrame(async ({ page, read }) => {
    const nav = (act) => page.frames()[1].locator(`.mv-nav [data-do=${act}]`)
    await page.mouse.click(C.x, C.y)
    assert.equal((await drawn(read)).current, "div#c")
    assert.ok(await nav("child").isDisabled(), "a leaf has no child to go down to")

    await nav("parent").click()
    await nav("parent").click()
    assert.equal((await drawn(read)).current, "section#free.card")
    await nav("child").hover()
    assert.deepEqual((await drawn(read)).hover, [await boxOf(read, "#row")])
    await nav("child").click()
    assert.equal((await drawn(read)).current, "div#row")
    // Back to the third box it came from, not the row's first child.
    await nav("child").click()
    assert.equal((await drawn(read)).current, "div#c")

    // With no climb to retrace, down is the first child, as Enter has always done.
    await page.mouse.click(5, 5)
    assert.equal((await drawn(read)).current, "div#row")
    await page.keyboard.press("Enter")
    assert.equal((await drawn(read)).current, "div#a")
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

test("the card is the white tab's box, with 28px buttons and a quiet focus ring", async () => {
  await withFrame(async ({ page, read }) => {
    await page.mouse.click(A.x, A.y)
    await drawn(read)
    await page.keyboard.press("Shift")
    const look = await read(() => {
      const root = document.querySelector("my-review").shadowRoot
      const bar = getComputedStyle(root.querySelector(".mv-card"))
      const tab = getComputedStyle(root.querySelector(".mv-nav"))
      const parent = root.querySelector("[data-do=parent]")
      parent.focus()
      const ring = getComputedStyle(parent)
      return {
        background: bar.backgroundColor,
        border: bar.border,
        tab: [tab.backgroundColor, tab.border],
        radius: bar.borderRadius,
        heights: Array.from(root.querySelectorAll(".mv-bar button"), (el) => el.getBoundingClientRect().height),
        focused: parent.matches(":focus-visible"),
        ring: [ring.outlineStyle, ring.outlineWidth, ring.outlineColor, ring.outlineOffset],
        keys: parent.getAttribute("aria-keyshortcuts"),
        title: parent.title,
      }
    })
    assert.equal(look.background, "rgb(255, 255, 255)")
    assert.equal(look.border, "1px solid rgba(0, 0, 0, 0.12)")
    assert.deepEqual(look.tab, [look.background, look.border])
    assert.equal(look.radius, "12px")
    assert.ok(look.heights.length === 4 && look.heights.every((height) => height === 28), String(look.heights))
    assert.equal(look.focused, true)
    assert.deepEqual(look.ring, ["solid", "1px", "rgba(0, 0, 0, 0.45)", "-1px"])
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

test("the selection outline follows the element when the page moves it between edits", async () => {
  await withFrame(async ({ page, read }) => {
    await page.mouse.click(A.x, A.y)
    await read(() => new Promise(requestAnimationFrame))
    // The page, not the tool, shifts the box: no edit, so nothing tells the tool it moved.
    await read(() => (document.querySelector("#a").style.translate = "0 20px"))
    // Hovering another box redraws the selection.
    await page.mouse.move(C.x, C.y)
    await page.mouse.move(C.x + 4, C.y + 4)
    const outlined = await read(async () => {
      await new Promise(requestAnimationFrame)
      const el = document.querySelector("my-review").shadowRoot.querySelector(".mv-sel")
      const r = el.getBoundingClientRect()
      return [r.left, r.top, r.width, r.height].map(Math.round)
    })
    assert.deepEqual(outlined, await boxOf(read, "#a"))
  })
})
