// The bar, the format strip and the style panel by keyboard: named controls, Tab in visual order, Escape back to the page.
import assert from "node:assert/strict"
import { test } from "vitest"
import { A, withFrame } from "./frame.mjs"

/** Where the focus is: a control of the tool by its data-do or aria-label, or the page element that has it. */
const focused = (read) =>
  read(() => {
    const it = document.querySelector("my-review").shadowRoot.activeElement
    if (it) return it.dataset.do ?? it.getAttribute("aria-label") ?? it.textContent
    return document.activeElement === document.body ? "page" : document.activeElement.id
  })
const order = (read) => read(() => [...document.querySelector("#row").children].map((el) => el.id || "copy").join(","))
const bar = (page) => page.frames()[1].locator("my-review .mv-bar")

test("Tab and Shift+Tab move through the bar's buttons in the order they show, then leave it", async () => {
  await withFrame(async ({ page, read }) => {
    await page.mouse.click(A.x, A.y)
    const shown = await read(async () => {
      await new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)))
      return [...document.querySelector("my-review").shadowRoot.querySelectorAll(".mv-bar button:not(:disabled)")]
        .sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left)
        .map((button) => button.dataset.do ?? button.textContent)
    })
    await bar(page).locator("button").first().focus()
    const forward = [await focused(read)]
    while (forward.length < 20) {
      await page.keyboard.press("Tab")
      const now = await focused(read)
      if (!shown.includes(now)) break
      forward.push(now)
    }
    assert.deepEqual(forward, shown)
    await bar(page).locator("[data-do=remove]").focus()
    const back = [await focused(read)]
    for (let i = 1; i < shown.length; i++) {
      await page.keyboard.press("Shift+Tab")
      back.push(await focused(read))
    }
    assert.deepEqual(back, shown.toReversed())
    assert.equal(await order(read), "a,b,c")
    assert.equal(await page.frames()[1].locator("my-review .mv-card").getAttribute("aria-label"), "div#a")
  })
})

test("Escape on a bar button goes back to the selection on the page", async () => {
  await withFrame(async ({ page, read }) => {
    await page.mouse.click(A.x, A.y)
    await bar(page).locator("[data-do=duplicate]").focus()
    await page.keyboard.press("Escape")
    assert.equal(await focused(read), "page")
    assert.equal(await bar(page).isVisible(), true)
    await page.keyboard.press("ArrowRight")
    assert.equal(await order(read), "b,a,c")
  })
})

test("the bar's duplicate keeps the focus on the bar, and its delete and undo leave the keyboard on the page", async () => {
  await withFrame(async ({ page, read }) => {
    await page.mouse.click(A.x, A.y)
    await bar(page).locator("[data-do=duplicate]").click()
    assert.equal(await focused(read), "duplicate")
    await bar(page).locator("[data-do=remove]").click()
    assert.equal(await focused(read), "page")
    await page.keyboard.press("ControlOrMeta+Z")
    assert.equal(await focused(read), "page")
    assert.equal(await order(read), "a,copy,b,c")
    await page.keyboard.press("ControlOrMeta+Z")
    assert.equal(await order(read), "a,b,c")
  })
})

test("Delete releases focus before the next frame hides the bar", async () => {
  await withFrame(async ({ page, read }) => {
    await page.mouse.click(A.x, A.y)
    await bar(page).locator("[data-do=remove]").focus()
    const released = await read(() => {
      const root = document.querySelector("my-review").shadowRoot
      root.activeElement.click()
      return document.activeElement === document.body
    })
    assert.ok(released)
  })
})

test("every control of the bar, the format strip and the style panel has a name", async () => {
  await withFrame(async ({ page, read }) => {
    const count = (selector) =>
      read((s) => document.querySelector("my-review").shadowRoot.querySelectorAll(s).length, selector)
    await page.mouse.click(A.x, A.y)
    await page.keyboard.press("s")
    await page.keyboard.press("Enter")
    assert.equal(await count(".mv-format, .mv-panel:not([hidden])"), 2)
    const unnamed = await read(() =>
      [...document.querySelector("my-review").shadowRoot.querySelectorAll("button, input, select, [tabindex]")]
        .filter((el) => !el.getAttribute("aria-label")?.trim() && !el.textContent.trim() && !el.labels?.length)
        .map((el) => el.outerHTML.slice(0, 120)),
    )
    assert.deepEqual(unnamed, [])
  })
})

test("F6 and Enter reach the bar and select an element with the keyboard alone", async () => {
  await withFrame(async ({ page, read }) => {
    const said = () =>
      read(async () => {
        await new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)))
        return document.querySelector("my-review").shadowRoot.querySelector(".mv-card")?.getAttribute("aria-label")
      })
    // Nothing is selected: Enter takes the first element, or the one that has the focus.
    await read(() => document.querySelector("#c").setAttribute("tabindex", "0"))
    await page.keyboard.press("Tab")
    assert.equal(await focused(read), "c")
    await page.keyboard.press("Enter")
    assert.equal(await said(), "div#c")
    await page.keyboard.press("Escape")
    await read(() => document.activeElement.blur())
    await page.keyboard.press("Enter")
    assert.equal(await said(), "div#row")

    // F6 goes from the page to the bar, and back.
    await page.keyboard.press("F6")
    const inBar = await focused(read)
    assert.notEqual(inBar, "page")
    await page.keyboard.press("Tab")
    assert.notEqual(await focused(read), "page")
    await page.keyboard.press("F6")
    assert.equal(await focused(read), "page")
    assert.equal(await order(read), "a,b,c")
  })
})
