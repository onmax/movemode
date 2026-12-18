import assert from "node:assert/strict"
import { execFileSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { chromium } from "playwright"
import { afterAll, beforeAll, test } from "vitest"

// The page `pnpm demo` publishes, built here so the test also runs from a clean checkout, and served from a URL so
// the clipboard works.
const URL = "https://demo.test/"
let html, browser
beforeAll(() => {
  execFileSync(process.execPath, [fileURLToPath(new globalThis.URL("../demo/build.ts", import.meta.url))])
  html = readFileSync(new globalThis.URL("../demo/dist/index.html", import.meta.url), "utf8")
}, 60_000)
afterAll(() => browser?.close())

async function open(width, height = 800) {
  browser ??= await chromium.launch()
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" })
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: URL })
  await context.route("**/*", (route) =>
    route.request().url() === URL ? route.fulfill({ contentType: "text/html", body: html }) : route.abort(),
  )
  const page = await context.newPage()
  page.setDefaultTimeout(5000)
  const errors = []
  page.on("pageerror", (error) => errors.push(String(error)))
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()))
  await page.goto(URL)
  const demo = page.locator("movemode-demo")
  const box = (selector) =>
    page.evaluate((s) => {
      const el = document.querySelector(s)
      el.scrollIntoView({ block: "center" })
      return el.getBoundingClientRect().toJSON()
    }, selector)
  // A point inside the element, clear of its left edge where the selection outline sits.
  const click = async (selector, options) => {
    const r = await box(selector)
    await page.mouse.click(r.x + r.width * 0.8, r.y + Math.min(12, r.height / 2), options)
  }
  const current = async () => {
    await page.evaluate(() => new Promise(requestAnimationFrame))
    return page.locator("move-mode .mv-name [aria-current]").textContent()
  }
  const elements = async () => Number((await demo.locator(".els").textContent()).replaceAll(",", ""))
  const toggle = demo.locator(".pill [data-do=changes]")
  const count = () => toggle.textContent()
  // Every part of the demo's own interface that shows now.
  const chrome = () =>
    page.evaluate(() =>
      [...document.querySelector("movemode-demo").shadowRoot.querySelectorAll(".pill, .pop:not([hidden])")].map((el) =>
        el.getBoundingClientRect().toJSON(),
      ),
    )
  return { page, demo, errors, box, click, current, elements, toggle, count, chrome }
}

const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
const TWO_DECIMALS = /^\d+\.\d{2}$/
const waitForReadout = (page) =>
  page.waitForFunction(
    (re) => new RegExp(re).test(document.querySelector("movemode-demo").shadowRoot.querySelector(".ms").textContent),
    TWO_DECIMALS.source,
  )

test("the page shows the whole stack, keeps its own interface out of the page's way and writes every edit up for the agent", async () => {
  const { page, demo, errors, box, click, current, elements, toggle, count, chrome } = await open(1280)
  assert.ok(await demo.locator("#hint").isVisible(), "the shortcuts show at start")
  await page.keyboard.press("Escape")
  assert.ok(await demo.locator("#hint").isHidden())

  // The agent panel starts folded into its toggle, and with the hero heading selected nothing of the demo covers the
  // heading, the tool's selection bar or its style panel.
  assert.ok(await demo.locator("#agent").isHidden())
  assert.equal(await toggle.getAttribute("aria-expanded"), "false")
  assert.equal(await count(), "Changes 0")
  await click("h1")
  assert.equal(await current(), "h1")
  assert.ok(await page.locator("move-mode .mv-panel").isHidden(), "the style panel starts folded into the bar")
  await page.locator("move-mode .mv-bar [data-do=style]").click()
  await page.locator("move-mode .mv-panel").waitFor()
  const covered = {
    heading: await page.locator("h1").boundingBox(),
    bar: await page.locator("move-mode .mv-bar").boundingBox(),
    styles: await page.locator("move-mode .mv-panel").boundingBox(),
  }
  for (const part of await chrome())
    for (const [name, r] of Object.entries(covered))
      assert.ok(!overlap(part, r), `${name} ${JSON.stringify({ part, r })}`)

  // The parent button selects the element that holds the heading.
  await page.locator("move-mode .mv-bar [data-do=parent]").click()
  assert.match(await current(), /hero-copy/)

  // Double-click a word in a heading, select it and bold it.
  await click("h1", { clickCount: 2, delay: 20 })
  await page.evaluate(() => {
    const text = document.querySelector("h1").firstChild
    const range = document.createRange()
    range.setStart(text, text.data.indexOf("reports"))
    range.setEnd(text, text.data.indexOf("reports") + "reports".length)
    getSelection().removeAllRanges()
    getSelection().addRange(range)
  })
  await page.keyboard.press("Control+B")
  await page.keyboard.press("Enter")
  assert.match(await page.evaluate(() => document.querySelector("h1").innerHTML), /<strong>reports<\/strong>/)

  // Duplicate a card.
  const cards = () => page.evaluate(() => document.querySelectorAll(".feature").length)
  const before = await cards()
  const card = await box(".feature:nth-child(2)")
  await page.mouse.click(card.x + 8, card.y + 8)
  await page.keyboard.press("Control+D")
  assert.equal(await cards(), before + 1)

  // Font size 20 in the style panel, which stays open from the heading.
  await click("#features h2")
  await page.getByLabel("Font size", { exact: true }).fill("20")
  await page.keyboard.press("Enter")
  assert.equal(await page.evaluate(() => document.querySelector("#features h2").style.fontSize), "20px")
  assert.equal(await count(), "Changes 3")

  // Plain pointer moves over the page are timed, with two decimals, and each engine times its own.
  const r = await box("#features")
  await page.mouse.move(r.x + 20, r.y + 20)
  await page.mouse.move(r.x + r.width - 20, r.y + r.height / 2, { steps: 30 })
  await waitForReadout(page)
  const drag = async (selector, dx = 40, dy = 0) => {
    const r = await box(selector)
    const x = r.x + r.width / 2,
      y = r.y + r.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y + dy, { steps: 12 })
    await page.mouse.up()
  }
  await demo.getByRole("button", { name: "Rust" }).click()
  await page.waitForFunction(() =>
    document.querySelector("movemode-demo").shadowRoot.querySelector("[data-engine=Rust][aria-pressed=true]"),
  )
  await drag(".stat:nth-child(2)")
  await waitForReadout(page)
  await demo.getByRole("button", { name: "JS" }).click()
  await drag(".stat:nth-child(3)", 0, 30)
  await waitForReadout(page)
  assert.equal(await demo.locator(".note").textContent(), "")

  // The panel opens above the pill without moving it, and lists the changes as the agent gets them before the guide.
  const pill = await demo.locator(".pill").boundingBox()
  await toggle.click()
  assert.equal(await toggle.getAttribute("aria-expanded"), "true")
  const panel = await demo.locator("#agent").boundingBox()
  assert.deepEqual(await demo.locator(".pill").boundingBox(), pill)
  assert.ok(
    panel.width <= 420 && panel.height <= 480 && panel.y >= 0 && panel.y + panel.height <= pill.y,
    JSON.stringify(panel),
  )
  const rows = demo.locator(".changes li")
  const lines = await rows.locator("pre").allTextContents()
  assert.equal(lines.length, 5, lines.join("\n"))
  lines.forEach((line, i) => assert.ok(line.startsWith(`${i + 1}. Element: `), line))
  for (const part of ["Formatting:", "Duplicated:", "Style: font-size", "Placed freely:"])
    assert.ok(
      lines.some((line) => line.includes(part)),
      part,
    )
  assert.ok(
    await rows
      .last()
      .evaluate(
        (row) =>
          !!(row.compareDocumentPosition(row.getRootNode().querySelector(".guide")) & Node.DOCUMENT_POSITION_FOLLOWING),
      ),
    "the guide comes after the changes",
  )
  assert.ok(await demo.locator(".guide pre").isHidden(), "the guide starts folded")

  // A change opens to its before and after pictures and a note, which travels with it.
  const first = rows.first()
  await first.getByRole("button", { name: "Before and after, and a note, for change 1" }).click()
  await page.waitForFunction(
    () => {
      const shots = document
        .querySelector("movemode-demo")
        .shadowRoot.querySelectorAll(".changes li:first-child canvas")
      return shots.length === 2 && [...shots].every((shot) => shot.width > 0 && shot.height > 0)
    },
    undefined,
    { timeout: 15_000 },
  )
  for (const shot of await first.locator("canvas").all()) {
    const r = await shot.boundingBox()
    assert.ok(r.width > 0 && r.height > 0, JSON.stringify(r))
  }
  await first.getByRole("textbox", { name: "Note for the agent on change 1" }).fill("Keep it bold on phones too")
  assert.ok((await first.locator("pre").textContent()).endsWith("\n   Reviewer's note: Keep it bold on phones too"))

  // Escape folds the panel and puts focus back on its toggle.
  await page.keyboard.press("Escape")
  assert.ok(await demo.locator("#agent").isHidden())
  assert.equal(await toggle.getAttribute("aria-expanded"), "false")
  assert.equal(
    await page.evaluate(() => document.querySelector("movemode-demo").shadowRoot.activeElement?.dataset.do),
    "changes",
  )

  // Copy for agent copies the guide, then the changes with the note, and says so in place.
  const copyButton = demo.locator("[data-do=copy]")
  const width = (await copyButton.boundingBox()).width
  await copyButton.click()
  const text = await page.evaluate(() => navigator.clipboard.readText())
  assert.ok(text.startsWith("5 changes made in Move"), text)
  assert.ok(text.includes("\n\n1. Element: "))
  assert.ok(text.includes("Reviewer's note: Keep it bold on phones too"))
  for (const part of ["Formatting:", "Duplicated:", "Style: font-size", "Placed freely:"])
    assert.ok(text.includes(part), part)
  assert.equal(await copyButton.locator(".stack>span:not([hidden])").textContent(), "Copied")
  assert.equal((await copyButton.boundingBox()).width, width)

  // Stress adds 5,000 elements, which the count says, a drag there still lands, and turning it off takes them and
  // their changes away.
  const changes = await count()
  const plain = await elements()
  await demo.getByRole("button", { name: "Stress" }).click()
  assert.equal(await page.evaluate(() => document.querySelectorAll("[data-stress] *").length), 5000)
  await page.waitForFunction(
    (n) =>
      Number(document.querySelector("movemode-demo").shadowRoot.querySelector(".els").textContent.replaceAll(",", "")) >
      n + 5000,
    plain,
  )
  await drag("[data-stress] > :nth-child(3) > :nth-child(40)", 30, 20)
  assert.equal(await count(), "Changes 6")
  await waitForReadout(page)
  await demo.getByRole("button", { name: "Stress" }).click()
  assert.equal(await page.evaluate(() => document.querySelectorAll("[data-stress]").length), 0)
  assert.equal(await count(), changes)
  await page.waitForFunction(
    (n) =>
      Number(
        document.querySelector("movemode-demo").shadowRoot.querySelector(".els").textContent.replaceAll(",", ""),
      ) === n,
    plain,
  )

  assert.deepEqual(errors, [])
})

test("at 390px the pill, the agent sheet and the style sheet stay inside the viewport", async () => {
  const { page, demo, errors, click, toggle } = await open(390)
  const inside = async (locator) => {
    const r = await locator.boundingBox()
    assert.ok(r && r.x >= 0 && r.y >= 0 && r.x + r.width <= 390 && r.y + r.height <= 800, JSON.stringify(r))
    return r
  }
  assert.ok(await demo.locator("#hint").isHidden(), "the shortcuts open only from ?")
  const pill = await inside(demo.locator(".pill"))
  assert.ok(pill.height <= 96, JSON.stringify(pill))
  for (const button of await demo.locator(".pill button").all())
    assert.ok((await button.boundingBox()).height >= 28, await button.getAttribute("data-do"))

  // The agent panel is a sheet above the pill.
  await toggle.click()
  const sheet = await inside(demo.locator("#agent"))
  assert.ok(sheet.width >= 370 && sheet.y + sheet.height <= pill.y, JSON.stringify({ sheet, pill }))
  await page.keyboard.press("Escape")
  assert.ok(await demo.locator("#agent").isHidden())

  // The style panel is a sheet at the bottom, and the pill rides above it.
  await click("h1")
  await page.keyboard.press("s")
  const styles = await inside(page.locator("move-mode .mv-panel"))
  assert.deepEqual([styles.x, styles.width, styles.y + styles.height], [0, 390, 800])
  await page.waitForFunction(
    (top) =>
      document.querySelector("movemode-demo").shadowRoot.querySelector(".pill").getBoundingClientRect().bottom <= top,
    styles.y,
  )
  await inside(demo.locator(".pill"))
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
  assert.deepEqual(errors, [])
})
