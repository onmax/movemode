import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { afterAll, beforeAll, test } from "vitest"

// The page `pnpm demo` publishes, built here so the test also runs from a clean checkout.
const URL = "https://demo.test/"
let html, browser
beforeAll(() => {
  execFileSync(process.execPath, [fileURLToPath(new globalThis.URL("../demo/build.ts", import.meta.url))])
  html = readFileSync(new globalThis.URL("../demo/dist/index.html", import.meta.url), "utf8")
}, 60_000)
afterAll(() => browser?.close())

async function open(width, height = 800, search = "") {
  browser ??= await chromium.launch()
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" })
  await context.route("**/*", (route) =>
    route.request().url() === URL + search ? route.fulfill({ contentType: "text/html", body: html }) : route.abort(),
  )
  const page = await context.newPage()
  page.setDefaultTimeout(5000)
  const errors = []
  page.on("pageerror", (error) => errors.push(String(error)))
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()))
  await page.goto(URL + search)
  // The page and the tool run in a frame that starts below the dock, and the dock is in the page around it.
  const site = page.frames()[1]
  const demo = page.locator("move-mode-dock")
  // An element's rect in the page's coordinates, for the mouse: the frame starts below the pill.
  const box = async (selector) => {
    const r = await site.evaluate((s) => {
      const el = document.querySelector(s)
      el.scrollIntoView({ block: "center" })
      return el.getBoundingClientRect().toJSON()
    }, selector)
    const frame = await page.locator("iframe").boundingBox()
    return { ...r, x: r.x + frame.x, y: r.y + frame.y }
  }
  // A point inside the element, clear of its left edge where the selection outline sits.
  const click = async (selector, options) => {
    const r = await box(selector)
    await page.mouse.click(r.x + r.width * 0.8, r.y + Math.min(12, r.height / 2), options)
  }
  const current = async () => {
    await site.evaluate(() => new Promise(requestAnimationFrame))
    return site.locator("move-mode .mv-card").getAttribute("aria-label")
  }
  const elements = () => site.evaluate(() => document.body.getElementsByTagName("*").length)
  // Every part of the demo's own interface that shows now.
  const chrome = () =>
    page.evaluate(() =>
      [...document.querySelector("move-mode-dock").shadowRoot.querySelectorAll(".pill, .pop:not([hidden])")].map((el) =>
        el.getBoundingClientRect().toJSON(),
      ),
    )
  return { page, site, demo, errors, box, click, current, elements, chrome }
}

const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height

test("the page shows the whole stack and keeps the dock, with only Design, Undo, Redo and Reset, out of the page's way", async () => {
  const { page, site, demo, errors, box, click, current, chrome } = await open(1280)
  // The dock holds exactly four buttons, and nothing else of the demo shows.
  assert.deepEqual(await demo.locator(".pill button").evaluateAll((els) => els.map((el) => el.dataset.do)), [
    "design",
    "undo",
    "redo",
    "reset",
  ])
  assert.deepEqual(
    await demo
      .locator(".pill button")
      .evaluateAll((els) => els.map((el) => el.textContent.trim() || el.getAttribute("aria-label"))),
    ["Design", "Undo", "Redo", "Reset"],
  )
  assert.equal(await demo.locator("#agent, #hint, .readouts").count(), 0)
  assert.equal(await demo.locator(".confirm").isVisible(), false, "the reset dialog starts closed")

  // Only a pressed toggle is drawn filled.
  const filled = await page.evaluate(() =>
    [...document.querySelector("move-mode-dock").shadowRoot.querySelectorAll(".pill button")]
      .filter((el) => getComputedStyle(el).backgroundColor !== "rgba(0, 0, 0, 0)")
      .map((el) => `${el.dataset.do}:${el.getAttribute("aria-pressed")}`),
  )
  assert.deepEqual(filled, ["design:true"])

  // With the hero heading selected nothing of the demo covers the heading, the tool's selection bar or its style panel.
  await click("h1")
  assert.equal(await current(), "h1")
  assert.ok(await site.locator("move-mode .mv-panel").isHidden(), "the style panel starts folded into the bar")
  await site.locator("move-mode .mv-bar [data-do=style]").click()
  await site.locator("move-mode .mv-panel").waitFor()
  const covered = {
    heading: await site.locator("h1").boundingBox(),
    card: await site.locator("move-mode .mv-card").boundingBox(),
  }
  for (const part of await chrome())
    for (const [name, r] of Object.entries(covered))
      assert.ok(!overlap(part, r), `${name} ${JSON.stringify({ part, r })}`)
  assert.ok(!overlap(covered.card, covered.heading), "the open card does not cover the heading")
  // Both tabs use the same dark surface and text as the Design pill.
  const looks = (selector) =>
    [
      ...(document.querySelector("move-mode-dock") ?? document.querySelector("move-mode")).shadowRoot.querySelectorAll(
        selector,
      ),
    ].map((el) => {
      const style = getComputedStyle(el)
      return [style.backgroundColor, style.borderColor, style.borderRadius, style.color]
    })
  const [[mode], [tab]] = [await page.evaluate(looks, ".mode"), await page.evaluate(looks, ".history")]
  const [[bar], [nav]] = [await site.evaluate(looks, ".mv-card"), await site.evaluate(looks, ".mv-nav")]
  assert.deepEqual(mode.slice(0, 2), bar.slice(0, 2))
  assert.deepEqual(tab, nav)
  assert.equal(tab[0], "rgba(17, 17, 17, 0.92)")
  assert.deepEqual(tab.slice(0, 2), mode.slice(0, 2))
  assert.equal(tab[3], mode[3])
  // The pill is at the top, clear of a host's bar along the bottom, and the page's frame, with all of the tool, starts
  // below it and below the history tab that comes out from under it.
  const pillBox = await demo.locator(".mode").boundingBox()
  const historyBox = await demo.locator(".history").boundingBox()
  const frame = await page.locator("iframe").boundingBox()
  assert.ok(pillBox.y <= 16 && historyBox.y === pillBox.y + pillBox.height - 8, JSON.stringify({ historyBox, pillBox }))
  assert.ok(frame.y >= historyBox.y + historyBox.height + 8, JSON.stringify({ frame, historyBox }))
  assert.ok(Math.abs(frame.y + frame.height - (await page.evaluate(() => innerHeight))) <= 1, JSON.stringify(frame))

  // The parent button selects the element that holds the heading.
  await site.locator("move-mode .mv-nav [data-do=parent]").click()
  assert.match(await current(), /hero-copy/)

  // Double-click a word in a heading, select it and bold it.
  await click("h1", { clickCount: 2, delay: 20 })
  await site.evaluate(() => {
    const text = document.querySelector("h1").firstChild
    const range = document.createRange()
    range.setStart(text, text.data.indexOf("reports"))
    range.setEnd(text, text.data.indexOf("reports") + "reports".length)
    getSelection().removeAllRanges()
    getSelection().addRange(range)
  })
  await page.keyboard.press("Control+B")
  await page.keyboard.press("Enter")
  assert.match(await site.evaluate(() => document.querySelector("h1").innerHTML), /<strong>reports<\/strong>/)

  // Each price with its card open: the card never covers the element it edits.
  const frames = () =>
    site.evaluate(() => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))))
  // Closed, the card is the bar above the price, so the next price is free to click.
  await page.keyboard.press("s")
  for (const nth of [1, 2, 3]) {
    const at = await box(`.plan:nth-child(${nth}) .price`)
    await page.mouse.click(at.x + 6, at.y + at.height / 2)
    assert.equal(await current(), "p.price")
    await page.keyboard.press("s")
    await frames()
    const price = await site.locator(`.plan:nth-child(${nth}) .price`).boundingBox()
    const card = await site.locator("move-mode .mv-card").boundingBox()
    assert.ok(!overlap(card, price), `price ${nth} ${JSON.stringify({ card, price })}`)
    await page.keyboard.press("s")
    await frames()
  }

  // Duplicate a card.
  const cards = () => site.evaluate(() => document.querySelectorAll(".feature").length)
  const before = await cards()
  const card = await box(".feature:nth-child(2)")
  await page.mouse.click(card.x + 8, card.y + 8)
  await page.keyboard.press("Control+D")
  assert.equal(await cards(), before + 1)

  // Font size 20 in the style panel, which opens from the bar's style button.
  await click("#features h2")
  const styleButton = site.locator("move-mode .mv-bar [data-do=style]")
  if ((await styleButton.getAttribute("aria-expanded")) !== "true") await styleButton.click()
  await site.getByLabel("Font size", { exact: true }).fill("20")
  await page.keyboard.press("Enter")
  assert.equal(await site.evaluate(() => document.querySelector("#features h2").style.fontSize), "20px")
  // Folded again, so the card is only the bar and leaves the stats below free to drag.
  await styleButton.click()

  // Dragging a stat places it freely, and the page is as the tool left it.
  const drag = async (selector, dx = 40, dy = 0) => {
    const r = await box(selector)
    const x = r.x + r.width / 2,
      y = r.y + r.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y + dy, { steps: 12 })
    await page.mouse.up()
  }
  await drag(".stat:nth-child(2)")
  await drag(".stat:nth-child(3)", 0, 30)
  assert.ok(await demo.locator(".pill [data-do=reset]").isEnabled())

  assert.deepEqual(errors, [])
})

test("Reset asks first: Cancel and Escape keep the edits, and Reset puts the page back", async () => {
  const { page, site, demo, errors, click } = await open(1280)
  const reset = demo.locator(".pill [data-do=reset]")
  const dialog = demo.locator(".confirm")
  const focused = () =>
    page.evaluate(() => document.querySelector("move-mode-dock").shadowRoot.activeElement?.dataset.do)
  const h2 = () => site.evaluate(() => document.querySelector("#features h2").style.fontSize)
  assert.ok(await reset.isDisabled(), "nothing to reset yet")

  await click("#features h2")
  const style = site.locator("move-mode .mv-bar [data-do=style]")
  if ((await style.getAttribute("aria-expanded")) !== "true") await style.click()
  await site.getByLabel("Font size", { exact: true }).fill("20")
  await page.keyboard.press("Enter")
  assert.equal(await h2(), "20px")
  await reset.focus()
  assert.ok(await reset.isEnabled())

  // It opens below the dock, centred on it, names itself and its note, and starts on Cancel.
  await reset.click()
  await dialog.waitFor()
  assert.equal(await dialog.getAttribute("role"), "alertdialog")
  assert.equal(await dialog.getByRole("heading").textContent(), "Reset all changes?")
  assert.equal(await dialog.locator("#confirm-note").textContent(), "This undoes every edit on the page.")
  assert.deepEqual(await dialog.locator("button").allTextContents(), ["Cancel", "Reset"])
  assert.equal(await focused(), "cancel")
  const pill = await demo.locator(".history").boundingBox()
  const box = await dialog.boundingBox()
  assert.ok(box.y >= pill.y + pill.height, JSON.stringify({ box, pill }))
  assert.ok(Math.abs(box.x + box.width / 2 - (pill.x + pill.width / 2)) <= 1, JSON.stringify({ box, pill }))

  // Cancel keeps the edit and gives focus back to Reset.
  await dialog.getByRole("button", { name: "Cancel" }).click()
  assert.ok(await dialog.isHidden())
  assert.equal(await h2(), "20px")
  assert.equal(await focused(), "reset")

  // So does Escape.
  await reset.click()
  await dialog.waitFor()
  await page.keyboard.press("Escape")
  assert.ok(await dialog.isHidden())
  assert.equal(await h2(), "20px")
  assert.equal(await focused(), "reset")

  // Reset undoes every edit and closes the dialog.
  await reset.click()
  await dialog.getByRole("button", { name: "Reset" }).click()
  assert.ok(await dialog.isHidden())
  assert.equal(await h2(), "")
  assert.ok(await reset.isDisabled())
  assert.deepEqual(errors, [])
})

test("in the page around the frame, D toggles Design without moving the page, and the history keys undo and redo", async () => {
  const { page, site, demo, errors, click } = await open(1280)
  const design = demo.getByRole("button", { name: "Design" })
  const h2 = () => site.evaluate(() => document.querySelector("#features h2").style.fontSize)
  await click("#features h2")
  const style = site.locator("move-mode .mv-bar [data-do=style]")
  if ((await style.getAttribute("aria-expanded")) !== "true") await style.click()
  await site.getByLabel("Font size", { exact: true }).fill("20")
  await page.keyboard.press("Enter")
  assert.equal(await h2(), "20px")

  // Keys pressed with the focus outside the frame are the dock's.
  await page.evaluate(() => document.activeElement.blur())
  await page.keyboard.press("ControlOrMeta+Z")
  assert.equal(await h2(), "")
  await page.keyboard.press("ControlOrMeta+Shift+Z")
  assert.equal(await h2(), "20px")

  const frame = await page.locator("iframe").boundingBox()
  await page.keyboard.press("d")
  assert.equal(await design.getAttribute("aria-pressed"), "false")
  assert.ok(await demo.locator(".history").isHidden())
  assert.deepEqual(await page.locator("iframe").boundingBox(), frame)
  await page.keyboard.press("d")
  assert.equal(await design.getAttribute("aria-pressed"), "true")
  assert.deepEqual(await page.locator("iframe").boundingBox(), frame)
  assert.deepEqual(errors, [])
})

test("?stress opens the page with 5,000 more elements, and the dock has no button for it", async () => {
  const plain = await open(1280)
  const normal = await plain.elements()
  await plain.page.close()
  const { site, demo, errors, elements, box, page } = await open(1280, 800, "?stress")
  assert.equal(await site.evaluate(() => document.querySelectorAll("[data-stress] *").length), 5000)
  assert.ok((await elements()) >= normal + 5000)
  const r = await box("[data-stress] > :nth-child(3)")
  await page.mouse.move(r.x + 4, r.y + 4)
  await page.mouse.move(r.x + r.width - 4, r.y + r.height - 4, { steps: 20 })
  assert.equal(await demo.getByRole("button", { name: "Stress" }).count(), 0)
  assert.deepEqual(errors, [])
})

test("at 390px the pill, the reset dialog and the style sheet stay inside the viewport", async () => {
  const { page, site, demo, errors, click } = await open(390)
  const inside = async (locator) => {
    const r = await locator.boundingBox()
    assert.ok(r && r.x >= 0 && r.y >= 0 && r.x + r.width <= 390 && r.y + r.height <= 800, JSON.stringify(r))
    return r
  }
  await inside(demo.locator(".mode"))
  const pill = await inside(demo.locator(".history"))
  assert.ok(pill.height <= 96, JSON.stringify(pill))
  for (const button of await demo.locator(".mode button").all())
    assert.ok((await button.boundingBox()).height >= 28, await button.getAttribute("data-do"))
  // The tab's buttons are smaller, and catch a tap up to 5px below them too.
  for (const button of await demo.locator(".history button").all()) {
    const r = await button.boundingBox()
    const hit = await page.evaluate(
      ([x, y]) => document.querySelector("move-mode-dock").shadowRoot.elementFromPoint(x, y)?.dataset.do,
      [r.x + r.width / 2, r.y + r.height + 4],
    )
    assert.equal(hit, await button.getAttribute("data-do"))
  }

  // The style panel is a sheet at the bottom of the page's frame, which starts below the dock.
  await click("h1")
  await page.keyboard.press("s")
  const styles = await inside(site.locator("move-mode .mv-card"))
  const frame = await page.locator("iframe").boundingBox()
  assert.deepEqual([styles.x, styles.width, styles.y + styles.height], [0, 390, frame.y + frame.height])
  assert.ok(styles.y >= pill.y + pill.height, JSON.stringify({ styles, pill }))
  assert.equal(await site.evaluate(() => document.documentElement.scrollWidth), 390)

  // The reset dialog, with an edit to reset, sits below the dock and inside the viewport.
  await site.getByLabel("Font size", { exact: true }).fill("20")
  await page.keyboard.press("Enter")
  await page.keyboard.press("Escape")
  await demo.locator(".pill [data-do=reset]").click()
  const sheet = await inside(demo.locator(".confirm"))
  assert.ok(sheet.y >= pill.y + pill.height, JSON.stringify({ sheet, pill }))
  await page.keyboard.press("Escape")
  assert.deepEqual(errors, [])
})

// Opening Style shows the whole panel: nothing inside it scrolls, and all of it is in the viewport.
for (const [width, height, selectors] of [
  [1280, 800, ["h1", "#features h2 + p", "#pricing article", ".foot"]],
  [1280, 720, ["#pricing article"]],
]) {
  test(`opening Style at ${width}×${height} shows the whole panel for ${selectors.join(", ")}`, async () => {
    const { page, site, errors, click } = await open(width, height)
    const frame = await page.locator("iframe").boundingBox()
    for (const selector of selectors) {
      await click(selector)
      await site.locator("move-mode .mv-bar [data-do=style]").click()
      await site.locator("move-mode .mv-panel").waitFor()
      await site.evaluate(() => new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn))))
      const shown = await site.evaluate(() => {
        const root = document.querySelector("move-mode").shadowRoot
        const body = root.querySelector(".mv-panel-body")
        const card = root.querySelector(".mv-card").getBoundingClientRect()
        return {
          scrolls: body.scrollHeight - body.clientHeight,
          card: card.toJSON(),
          width: innerWidth,
          height: innerHeight,
        }
      })
      assert.ok(shown.scrolls <= 0, `${selector} scrolls ${shown.scrolls}`)
      assert.ok(
        shown.card.top >= 0 && shown.card.bottom <= frame.height && shown.card.left >= 0 && shown.card.right <= width,
        `${selector} ${JSON.stringify(shown)}`,
      )
      await page.keyboard.press("Escape")
      await page.keyboard.press("Escape")
    }
    assert.deepEqual(errors, [])
  })
}

test("the playground reviews the real reorder and keeps the full agent message when copying fails", async () => {
  browser ??= await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" })
  const sample = readFileSync(new globalThis.URL("../docs/examples/landing/index.html", import.meta.url), "utf8")
  await page.setContent(sample)
  await page.addScriptTag({ path: fileURLToPath(new globalThis.URL("../demo/dist/demo.iife.js", import.meta.url)) })
  const changes = page.getByRole("button", { name: /Changes/ })
  const hint = page.getByText("Drag an item to move it")
  assert.ok(await hint.isVisible())
  assert.ok(await changes.isHidden())
  await page.getByText("See a sample report").first().click({ force: true })
  await page.keyboard.press("ArrowLeft")
  assert.ok(await hint.isHidden())
  await changes.click()
  const field = page.getByRole("textbox", { name: "Changes" })
  await page.getByRole("heading", { name: "Changes" }).click()
  await page.keyboard.press("ArrowRight")
  await page.keyboard.press("d")
  assert.equal(await page.locator("move-mode-dock [data-do=design]").getAttribute("aria-pressed"), "true")
  assert.ok(await page.locator("move-mode-dock [aria-haspopup=dialog]").last().isVisible())
  const edit = await field.inputValue()
  const guide = readFileSync(new globalThis.URL("../docs/content/guide/changes.md", import.meta.url), "utf8")
  // System fonts change the measured width across machines.
  assert.equal(edit.split("\nBox:")[0], guide.split("```text\n")[1].split("\nBox:")[0])
  assert.match(edit, /Box: .*1280px wide viewport\)$/)
  await page.getByRole("button", { name: "Copy for agent" }).click()
  const { MOVE_GUIDE } = await import("movemode/change")
  assert.equal(await field.inputValue(), MOVE_GUIDE + "\n\n" + edit)
  assert.ok(await field.evaluate((el) => el.selectionStart === 0 && el.selectionEnd === el.value.length))
  await page.keyboard.press("Escape")
  assert.ok(await changes.evaluate((el) => el.matches(":focus")))
  await page.getByRole("button", { name: "Undo" }).click()
  assert.ok(await changes.isHidden())
  assert.ok(await hint.isVisible())
  await page.close()
})

// The docs playground: the built script on a page of its own, counting how often the host reads the changes. Each read
// puts the scroll position back once.
async function playground() {
  browser ??= await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" })
  await page.setContent(
    `<main style="padding:120px"><p id="a">First words</p><p id="b">Second words</p><p id="c">Third words</p></main>`,
  )
  await page.evaluate(() => {
    const { scrollTo } = window
    window.reads = 0
    window.scrollTo = (...at) => {
      window.reads++
      scrollTo(...at)
    }
  })
  await page.addScriptTag({ path: fileURLToPath(new globalThis.URL("../demo/dist/demo.iife.js", import.meta.url)) })
  const button = page.locator("move-mode-dock [aria-haspopup=dialog]")
  const pick = async (id) => {
    const r = await page.locator(id).boundingBox()
    await page.mouse.click(r.x + 200, r.y + r.height / 2)
  }
  const reads = () => page.evaluate(() => window.reads)
  const paused = () => page.waitForTimeout(500)
  return { page, button, pick, reads, paused }
}

test("a held arrow reads the changes for the first step and after the last, not for each", async () => {
  const { page, button, pick, reads, paused } = await playground()
  await pick("#a")
  await page.evaluate(() => {
    for (let i = 0; i < 100; i++)
      dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, repeat: i > 0, cancelable: true }))
  })
  assert.equal(await reads(), 1)
  await paused()
  assert.equal(await reads(), 2)
  assert.equal(await button.textContent(), "Changes (1)")
  await paused()
  assert.equal(await reads(), 2)
  await page.close()
})

test("the number leaves out an element moved away and back, and one the page removed", async () => {
  const { page, button, pick, paused } = await playground()
  for (const id of ["#a", "#b", "#c"]) {
    await pick(id)
    await page.keyboard.press("Alt+ArrowRight")
  }
  await paused()
  assert.equal(await button.textContent(), "Changes (3)")
  await page.keyboard.press("Alt+ArrowLeft")
  await paused()
  assert.equal(await button.textContent(), "Changes (2)")
  await page.evaluate(() => document.querySelector("#b").remove())
  await pick("#a")
  await page.keyboard.press("Alt+ArrowLeft")
  await paused()
  assert.ok(await button.isHidden())
  await page.close()
})

test("opening the list right after an edit shows that edit, and the last undo hides the button at once", async () => {
  const { page, button, pick, paused } = await playground()
  await pick("#a")
  await page.keyboard.press("Alt+ArrowRight")
  await paused()
  assert.equal(await button.textContent(), "Changes (1)")
  const text = await page.evaluate(() => {
    dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", altKey: true, cancelable: true }))
    document.querySelector("move-mode-dock").shadowRoot.querySelector("[aria-haspopup=dialog]").click()
    return document.querySelector("move-review").shadowRoot.querySelector("textarea").value
  })
  assert.match(text, /2px/)
  await page.keyboard.press("Escape")
  const hidden = await page.evaluate(() => {
    const root = document.querySelector("move-mode-dock").shadowRoot
    while (!root.querySelector("[data-do=undo]").disabled) root.querySelector("[data-do=undo]").click()
    return root.querySelector("[aria-haspopup=dialog]").hidden
  })
  assert.ok(hidden)
  await page.close()
})

test("reading the changes waits for the text edit, field value or drag that began after the last edit", async () => {
  const { page, button, pick, reads, paused } = await playground()
  await pick("#a")
  await page.keyboard.press("Alt+ArrowRight")
  await page.keyboard.press("Alt+ArrowRight")
  await page.keyboard.press("Enter")
  await paused()
  assert.equal(await reads(), 1)
  assert.equal(await page.locator("#a").getAttribute("contenteditable"), "plaintext-only")
  await page.keyboard.type("New words")
  await paused()
  await page.keyboard.press("Enter")
  await paused()
  assert.equal(await page.locator("#a").textContent(), "New words")
  assert.equal(await reads(), 2)
  assert.equal(await button.textContent(), "Changes (1)")

  // A value stepped in a field is entered with Enter, and the number follows while the field keeps the focus.
  await pick("#b")
  await page.keyboard.press("Alt+ArrowRight")
  await paused()
  assert.equal(await reads(), 3)
  await page.keyboard.press("s")
  const size = page.getByLabel("Font size", { exact: true })
  await size.press("ArrowUp")
  await size.press("Enter")
  await size.press("ArrowUp")
  await paused()
  assert.equal(await reads(), 3)
  await size.press("Enter")
  await paused()
  assert.equal(await reads(), 4)
  assert.equal(await button.textContent(), "Changes (2)")
  await page.evaluate(() => document.querySelector("move-mode").shadowRoot.activeElement.blur())
  await page.keyboard.press("s")

  await pick("#c")
  await page.keyboard.press("Alt+ArrowRight")
  const r = await page.locator("#c").boundingBox()
  await page.mouse.move(r.x + 200, r.y + 8)
  await page.mouse.down()
  await page.mouse.move(r.x + 230, r.y + 8, { steps: 4 })
  await paused()
  assert.equal(await reads(), 4)
  await page.mouse.up()
  await paused()
  assert.equal(await reads(), 5)
  assert.equal(await button.textContent(), "Changes (3)")
  await page.close()
})
