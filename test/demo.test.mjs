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
  // A point right of the agent panel, which covers the page's left edge.
  const click = async (selector, options) => {
    const r = await box(selector)
    await page.mouse.click(r.x + r.width * 0.8, r.y + Math.min(12, r.height / 2), options)
  }
  const current = async () => {
    await page.evaluate(() => new Promise(requestAnimationFrame))
    return page.locator("move-mode .mv-name [aria-current]").textContent()
  }
  const readout = () => demo.locator(".readout").textContent()
  const count = () => demo.locator(".count").textContent()
  return { page, demo, errors, box, click, current, readout, count }
}

test("the page shows the whole stack and writes every edit up for the agent", async () => {
  const { page, demo, errors, box, click, current, readout, count } = await open(1280)
  assert.ok(await demo.locator("#hint").isVisible(), "the shortcuts show at start")
  await page.keyboard.press("Escape")
  assert.ok(await demo.locator("#hint").isHidden())

  // A crumb selects that ancestor.
  await click("h1")
  assert.equal(await current(), "h1")
  await page.locator("move-mode .mv-name button", { hasText: "hero-copy" }).click()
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

  // Font size 20 in the style panel, which opens on its own at this width.
  await click("#features h2")
  await page.getByLabel("Font size", { exact: true }).fill("20")
  await page.keyboard.press("Enter")
  assert.equal(await page.evaluate(() => document.querySelector("#features h2").style.fontSize), "20px")
  assert.equal(await count(), "3 changes")

  // The agent panel and the style panel sit side by side.
  const agent = await demo.locator(".agent").boundingBox()
  const styles = await page.locator("move-mode .mv-panel").boundingBox()
  assert.ok(agent.x + agent.width <= styles.x, JSON.stringify({ agent, styles }))

  // Each engine times the drags it runs, and the readout names it.
  const drag = async (selector, dx = 40, dy = 0) => {
    const r = await box(selector)
    const x = r.x + r.width / 2,
      y = r.y + r.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + dx, y + dy, { steps: 12 })
    await page.mouse.up()
  }
  assert.match(await readout(), /^–ms \/ move ·JS$/)
  await demo.getByRole("button", { name: "Rust" }).click()
  await page.waitForFunction(() =>
    document.querySelector("movemode-demo").shadowRoot.querySelector("[data-engine=Rust][aria-pressed=true]"),
  )
  await drag(".stat:nth-child(2)")
  await page.waitForFunction(
    () => !/–/.test(document.querySelector("movemode-demo").shadowRoot.querySelector(".readout").textContent),
  )
  assert.match(await readout(), /^(<0\.1|\d+\.\d+)ms \/ move ·Rust$/)
  await demo.getByRole("button", { name: "JS" }).click()
  await drag(".stat:nth-child(3)", 0, 30)
  await page.waitForFunction(() =>
    /^(<0\.1|\d+\.\d+)ms \/ move ·JS$/.test(
      document.querySelector("movemode-demo").shadowRoot.querySelector(".readout").textContent,
    ),
  )
  assert.equal(await demo.locator(".note").textContent(), "")

  // The summaries name each kind of change, and the agent text holds the full lines.
  const summaries = await demo.locator(".summaries li").allTextContents()
  assert.ok(
    summaries.some((line) => line.startsWith('h1 "Site') && line.includes("formatted as “Site **reports**")),
    summaries.join("\n"),
  )
  assert.ok(
    summaries.some((line) => /^Duplicated article ".+ as 3rd of \d+$/.test(line)),
    summaries.join("\n"),
  )
  assert.ok(
    summaries.some((line) => line.endsWith("styled font-size 20px")),
    summaries.join("\n"),
  )
  const text = await demo.locator(".text").textContent()
  for (const line of ["Formatting:", "Duplicated:", "Style: font-size", "Placed freely:"])
    assert.ok(text.includes(line), line)
  assert.ok(text.startsWith(`${summaries.length} changes made in Move`))

  // Copy for agent copies that text and says so in place.
  const copyButton = demo.locator("[data-do=copy]")
  const width = (await copyButton.boundingBox()).width
  await copyButton.click()
  assert.equal(await page.evaluate(() => navigator.clipboard.readText()), text)
  assert.equal(await copyButton.locator(".stack>span:not([hidden])").textContent(), "Copied")
  assert.equal((await copyButton.boundingBox()).width, width)

  // Stress adds 5,000 elements, a drag there still lands, and turning it off takes them and their changes away.
  const changes = await count()
  await demo.getByRole("button", { name: "Stress" }).click()
  assert.equal(await page.evaluate(() => document.querySelectorAll("[data-stress] *").length), 5000)
  await drag("[data-stress] > :nth-child(3) > :nth-child(40)", 30, 20)
  assert.equal(await count(), `${summaries.length + 1} changes`)
  await page.waitForFunction(() =>
    /^(<0\.1|\d+\.\d+)ms \/ move ·JS$/.test(
      document.querySelector("movemode-demo").shadowRoot.querySelector(".readout").textContent,
    ),
  )
  await demo.getByRole("button", { name: "Stress" }).click()
  assert.equal(await page.evaluate(() => document.querySelectorAll("[data-stress]").length), 0)
  assert.equal(await count(), changes)

  assert.deepEqual(errors, [])
})

test("at 390px the pill, the agent panel and the style sheet stay inside the viewport", async () => {
  const { page, demo, errors, click } = await open(390)
  const inside = async (locator) => {
    const r = await locator.boundingBox()
    assert.ok(r && r.x >= 0 && r.y >= 0 && r.x + r.width <= 390 && r.y + r.height <= 800, JSON.stringify(r))
    return r
  }
  await inside(demo.locator(".pill"))
  await inside(demo.locator(".agent"))
  for (const button of await demo.locator(".pill button").all())
    assert.ok((await button.boundingBox()).height >= 28, await button.getAttribute("data-do"))
  await demo.locator(".agent .head").click()
  await inside(demo.locator(".agent"))
  await demo.locator(".agent .head").click()
  await page.keyboard.press("Escape")

  await click("h1")
  await page.keyboard.press("s")
  const sheet = await inside(page.locator("move-mode .mv-panel"))
  assert.deepEqual([sheet.x, sheet.width, sheet.y + sheet.height], [0, 390, 800])
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390)
  assert.deepEqual(errors, [])
})
