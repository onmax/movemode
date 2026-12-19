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

async function open(width, height = 800, search = "") {
  browser ??= await chromium.launch()
  const context = await browser.newContext({ viewport: { width, height }, reducedMotion: "reduce" })
  await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: URL })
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
  const demo = page.locator("movemode-demo")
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
  return { page, site, demo, errors, box, click, current, elements, toggle, count, chrome }
}

const overlap = (a, b) => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height
const TWO_DECIMALS = /^\d+\.\d{2}$/
const waitForReadout = (page) =>
  page.waitForFunction(
    (re) => new RegExp(re).test(document.querySelector("movemode-demo").shadowRoot.querySelector(".ms").textContent),
    TWO_DECIMALS.source,
  )

test("the page shows the whole stack, keeps its own interface out of the page's way and writes every edit up for the agent", async () => {
  const { page, site, demo, errors, box, click, current, toggle, count, chrome } = await open(1280)
  assert.ok(await demo.locator("#hint").isHidden(), "the shortcuts open only from ?")
  const help = demo.locator(".pill [data-do=help]")
  await page.keyboard.press("?")
  assert.ok(await demo.locator("#hint").isVisible())
  assert.equal(await help.getAttribute("aria-expanded"), "true")
  await page.keyboard.press("?")
  assert.ok(await demo.locator("#hint").isHidden(), "? again closes them")
  await help.click()
  assert.ok(await demo.locator("#hint").isVisible())
  await page.keyboard.press("Escape")
  assert.ok(await demo.locator("#hint").isHidden())
  await help.click()
  await demo.getByRole("button", { name: "Close shortcuts" }).click()
  assert.ok(await demo.locator("#hint").isHidden())

  // The dock has no engine switch and no stress button, and only a pressed toggle is drawn filled.
  assert.equal(await demo.locator("[data-engine]").count(), 0)
  assert.equal(await demo.getByRole("button", { name: /^(JS|Rust|Stress)$/ }).count(), 0)
  const filled = await page.evaluate(() =>
    [...document.querySelector("movemode-demo").shadowRoot.querySelectorAll(".pill button")]
      .filter((el) => getComputedStyle(el).backgroundColor === "rgb(250, 250, 250)")
      .map((el) => `${el.dataset.do}:${el.getAttribute("aria-pressed") ?? el.getAttribute("aria-expanded")}`),
  )
  assert.deepEqual(filled, ["move:true"])

  // The agent panel starts folded into its toggle, and with the hero heading selected nothing of the demo covers the
  // heading, the tool's selection bar or its style panel.
  assert.ok(await demo.locator("#agent").isHidden())
  assert.equal(await toggle.getAttribute("aria-expanded"), "false")
  assert.equal(await count(), "Changes 0")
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
  // The pill is at the top, clear of a host's bar along the bottom, and the page's frame, with all of the tool, starts below it.
  const pillBox = await demo.locator(".pill").boundingBox()
  const frame = await page.locator("iframe").boundingBox()
  assert.ok(pillBox.y <= 16 && frame.y >= pillBox.y + pillBox.height + 8, JSON.stringify({ frame, pillBox }))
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
  assert.equal(await count(), "Changes 3")
  // Folded again, so the card is only the bar and leaves the stats below free to drag.
  await styleButton.click()

  // Plain pointer moves over the page are timed, with two decimals, on the Rust engine, and so are drags.
  assert.equal(await demo.locator(".engine").textContent(), "Rust")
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
  await drag(".stat:nth-child(2)")
  await waitForReadout(page)
  await drag(".stat:nth-child(3)", 0, 30)
  await waitForReadout(page)
  assert.equal(await demo.locator(".engine").textContent(), "Rust")

  // The panel opens below the pill without moving it, and lists the changes as the agent gets them before the guide.
  const pill = await demo.locator(".pill").boundingBox()
  await toggle.click()
  assert.equal(await toggle.getAttribute("aria-expanded"), "true")
  const panel = await demo.locator("#agent").boundingBox()
  assert.deepEqual(await demo.locator(".pill").boundingBox(), pill)
  assert.ok(
    panel.width <= 420 && panel.height <= 480 && panel.y >= pill.y + pill.height && panel.y + panel.height <= 800,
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

  assert.deepEqual(errors, [])
})

test("Copy for agent looks like the other dock buttons at rest and while the pointer is away", async () => {
  const { page, demo, errors } = await open(1280)
  const style = (selector) =>
    page.evaluate((s) => {
      const css = getComputedStyle(document.querySelector("movemode-demo").shadowRoot.querySelector(s))
      return { background: css.backgroundColor, color: css.color }
    }, selector)
  const copy = await style(".pill [data-do=copy]")
  assert.notEqual(copy.background, "rgb(250, 250, 250)")
  assert.deepEqual(copy, await style(".pill [data-do=reset]"))
  assert.equal(await demo.locator("[data-do=copy] .stack>span:not([hidden])").textContent(), "Copy for agent")
  assert.deepEqual(errors, [])
})

test("?stress opens the page with 5,000 more elements, timed on the Rust engine, and the dock has no button for it", async () => {
  const plain = await open(1280)
  const normal = await plain.elements()
  await plain.page.close()
  const { page, site, demo, errors, elements, box } = await open(1280, 800, "?stress")
  assert.equal(await site.evaluate(() => document.querySelectorAll("[data-stress] *").length), 5000)
  await page.waitForFunction(
    (n) =>
      Number(document.querySelector("movemode-demo").shadowRoot.querySelector(".els").textContent.replaceAll(",", "")) >
      n + 5000,
    normal,
  )
  assert.ok((await elements()) >= normal + 5000)
  const r = await box("[data-stress] > :nth-child(3)")
  await page.mouse.move(r.x + 4, r.y + 4)
  await page.mouse.move(r.x + r.width - 4, r.y + r.height - 4, { steps: 20 })
  await waitForReadout(page)
  assert.equal(await demo.locator(".engine").textContent(), "Rust")
  assert.equal(await demo.getByRole("button", { name: "Stress" }).count(), 0)
  assert.deepEqual(errors, [])
})

test("at 390px the pill, the agent sheet and the style sheet stay inside the viewport", async () => {
  const { page, site, demo, errors, click, toggle } = await open(390)
  const inside = async (locator) => {
    const r = await locator.boundingBox()
    assert.ok(r && r.x >= 0 && r.y >= 0 && r.x + r.width <= 390 && r.y + r.height <= 800, JSON.stringify(r))
    return r
  }
  assert.ok(await demo.locator("#hint").isHidden(), "the shortcuts open only from ?")
  await page.keyboard.press("?")
  assert.ok(await demo.locator("#hint").isVisible())
  await page.keyboard.press("Escape")
  assert.ok(await demo.locator("#hint").isHidden())
  const pill = await inside(demo.locator(".pill"))
  assert.ok(pill.height <= 96, JSON.stringify(pill))
  for (const button of await demo.locator(".pill button").all())
    assert.ok((await button.boundingBox()).height >= 28, await button.getAttribute("data-do"))

  // The agent panel is a sheet below the pill.
  await toggle.click()
  const sheet = await inside(demo.locator("#agent"))
  assert.ok(sheet.width >= 370 && sheet.y >= pill.y + pill.height, JSON.stringify({ sheet, pill }))
  await page.keyboard.press("Escape")
  assert.ok(await demo.locator("#agent").isHidden())

  // The style panel is a sheet at the bottom of the page's frame, which starts below the pill.
  await click("h1")
  await page.keyboard.press("s")
  const styles = await inside(site.locator("move-mode .mv-card"))
  const frame = await page.locator("iframe").boundingBox()
  assert.deepEqual([styles.x, styles.width, styles.y + styles.height], [0, 390, frame.y + frame.height])
  assert.ok(styles.y >= pill.y + pill.height, JSON.stringify({ styles, pill }))
  assert.equal(await site.evaluate(() => document.documentElement.scrollWidth), 390)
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
