// mountMove's dock: the Design toggle, with Undo, Redo and Reset on the page's side of it while the tool is on.
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { chromium } from "playwright"
import { afterAll, test } from "vitest"

const BODY = `<main><p id="one">One</p><p id="two">Two</p><p id="three">Three</p></main>`
let browser
afterAll(() => browser?.close())

async function open(options) {
  browser ??= await chromium.launch()
  const page = await browser.newPage({ viewport: { width: 900, height: 600 }, reducedMotion: "reduce" })
  const errors = []
  page.on("pageerror", (error) => errors.push(String(error)))
  await page.route("**/*", async (route) => {
    const { pathname } = new URL(route.request().url())
    if (pathname.endsWith(".mjs")) {
      const body = await readFile(new URL(`../dist${pathname}`, import.meta.url), "utf8")
      return route.fulfill({ contentType: "text/javascript", body })
    }
    return route.fulfill({
      contentType: "text/html; charset=utf-8",
      body: `<!doctype html><style>body{margin:0}p{height:40px;margin:0}</style>${BODY}<script type="module">window.movemode = await import("/index.mjs")</script>`,
    })
  })
  await page.goto("https://page.test/")
  await page.waitForFunction(() => window.movemode)
  await page.evaluate((options) => {
    window.left = 0
    window.states = 0
    window.tool = window.movemode.mountMove({
      ...options,
      onLeave: () => window.left++,
      onChange: () => window.states++,
    })
  }, options)
  const dock = page.locator("move-mode-dock")
  const design = dock.getByRole("button", { name: "Design" })
  const history = dock.locator(".history")
  const pressed = () => design.getAttribute("aria-pressed")
  const active = () => page.evaluate(() => !!document.querySelector("move-mode").shadowRoot.querySelector(".mv"))
  return { page, dock, design, history, pressed, active, errors }
}

test("Design starts off and turns the tool on and off from a click, from D and from the host's start and stop", async () => {
  const { page, dock, design, history, pressed, active, errors } = await open({ dock: true })
  assert.equal(await design.getAttribute("title"), "Design (D)")
  assert.equal(await design.getAttribute("aria-keyshortcuts"), "D")
  assert.equal(await dock.getByText(/Move/).count(), 0)
  assert.equal(await pressed(), "false")
  assert.equal(await active(), false)
  // Off, Undo, Redo and Reset are hidden and out of the tab order.
  assert.ok(await history.isHidden())
  assert.equal(await history.evaluate((el) => el.inert), true)

  await design.click()
  assert.equal(await pressed(), "true")
  assert.equal(await active(), true)
  assert.ok(await history.isVisible())
  assert.deepEqual(await history.locator("button").evaluateAll((els) => els.map((el) => el.ariaLabel)), [
    "Undo",
    "Redo",
    "Reset",
  ])

  await page.mouse.click(450, 500)
  await page.keyboard.press("d")
  assert.equal(await pressed(), "false")
  assert.equal(await active(), false)
  await page.keyboard.press("D")
  assert.equal(await pressed(), "true")

  // The host's own stop and start keep the toggle in step.
  await page.evaluate(() => window.tool.stop())
  assert.equal(await pressed(), "false")
  assert.ok(await history.isHidden())
  await page.evaluate(() => window.tool.start())
  assert.equal(await pressed(), "true")
  assert.ok((await page.evaluate(() => window.states)) > 0, "the host's onChange still runs")

  // Escape with nothing selected turns it off and still tells the host.
  await page.keyboard.press("Escape")
  assert.equal(await pressed(), "false")
  assert.equal(await page.evaluate(() => window.left), 1)

  // D in a field is typing.
  await page.evaluate(() => {
    const input = document.body.appendChild(document.createElement("input"))
    input.focus()
  })
  await page.keyboard.press("d")
  assert.equal(await pressed(), "false")

  await page.evaluate(() => window.tool.unmount())
  assert.equal(await page.locator("move-mode, move-mode-dock").count(), 0)
  assert.deepEqual(errors, [])
})

for (const at of ["bottom", "top"]) {
  test(`at the ${at}, the history group is on the page's side of the pill`, async () => {
    const { page, dock, design, history } = await open({ dock: at === "bottom" ? true : { at } })
    await design.click()
    const pill = await dock.locator(".mode").boundingBox()
    const group = await history.boundingBox()
    // The group is a smaller tab that comes out from under the pill: its edge on the pill's side hides 8px under it.
    if (at === "bottom") {
      assert.ok(Math.abs(600 - (pill.y + pill.height) - 64) <= 1, JSON.stringify(pill))
      assert.ok(Math.abs(group.y + group.height - (pill.y + 8)) <= 1, JSON.stringify({ pill, group }))
    } else {
      assert.ok(Math.abs(pill.y - 12) <= 1, JSON.stringify(pill))
      assert.ok(Math.abs(group.y - (pill.y + pill.height - 8)) <= 1, JSON.stringify({ pill, group }))
    }
    assert.ok(Math.abs(group.x + group.width / 2 - (pill.x + pill.width / 2)) <= 1)
    assert.ok(group.width < pill.width && group.height < pill.height, JSON.stringify({ pill, group }))
    const onTop = await page.evaluate(
      ([x, y]) =>
        document.querySelector("move-mode-dock").shadowRoot.elementFromPoint(x, y)?.closest(".pill")?.className,
      [pill.x + pill.width / 2, at === "bottom" ? pill.y + 4 : pill.y + pill.height - 4],
    )
    assert.equal(onTop, "pill mode")
    // A click on the pill reaches the dock, not the tool under it.
    await page.mouse.click(pill.x + pill.width / 2, pill.y + pill.height / 2)
    assert.equal(await design.getAttribute("aria-pressed"), "false")
  })
}

test("Undo, Redo and Reset follow the edits, and Reset asks first", async () => {
  for (const at of ["bottom", "top"]) {
    const { page, dock, design, history, errors } = await open({ dock: { at } })
    const button = (name) => history.getByRole("button", { name })
    const dialog = dock.locator(".confirm")
    // The dialog's close event, which gives focus back, comes a task after it closes.
    const focused = () =>
      page.evaluate(async () => {
        await new Promise((done) => setTimeout(done))
        return document.querySelector("move-mode-dock").shadowRoot.activeElement?.dataset.do
      })
    const order = () => page.evaluate(() => [...document.querySelectorAll("main p")].map((p) => p.id).join())
    await design.click()
    for (const name of ["Undo", "Redo", "Reset"]) assert.ok(await button(name).isDisabled(), name)

    await page.mouse.click(20, 20)
    await page.keyboard.press("ArrowDown")
    assert.equal(await order(), "two,one,three")
    assert.ok(await button("Undo").isEnabled())
    assert.ok(await button("Redo").isDisabled())
    assert.ok(await button("Reset").isEnabled())
    await button("Undo").click()
    assert.equal(await order(), "one,two,three")
    assert.ok(await button("Redo").isEnabled())
    assert.ok(await button("Reset").isDisabled())
    await button("Redo").click()
    assert.equal(await order(), "two,one,three")

    // The dialog opens on the page's side of the dock and starts on Cancel, not on the destructive button.
    await button("Reset").click()
    await dialog.waitFor()
    assert.equal(await dialog.getAttribute("role"), "alertdialog")
    assert.equal(await dialog.getByRole("heading").textContent(), "Reset all changes?")
    assert.equal(await focused(), "cancel")
    const box = await dialog.boundingBox()
    const group = await history.boundingBox()
    if (at === "bottom") assert.ok(box.y + box.height <= group.y, JSON.stringify({ box, group }))
    else assert.ok(box.y >= group.y + group.height, JSON.stringify({ box, group }))

    await dialog.getByRole("button", { name: "Cancel" }).click()
    assert.ok(await dialog.isHidden())
    assert.equal(await order(), "two,one,three")
    assert.equal(await focused(), "reset")

    // Escape closes the dialog only, and keeps the edit.
    await button("Reset").click()
    await dialog.waitFor()
    await page.keyboard.press("Escape")
    assert.ok(await dialog.isHidden())
    assert.equal(await order(), "two,one,three")
    assert.equal(await focused(), "reset")
    assert.equal(await design.getAttribute("aria-pressed"), "true")

    await button("Reset").click()
    await dialog.getByRole("button", { name: "Reset" }).click()
    assert.ok(await dialog.isHidden())
    assert.equal(await order(), "one,two,three")
    assert.ok(await button("Reset").isDisabled())
    assert.equal(await focused(), "design")
    assert.deepEqual(errors, [])
    await page.close()
  }
})

test("light history and navigation tabs keep their ink on hover and keyboard focus", async () => {
  const { page, design, history } = await open({ dock: true })
  await page.addStyleTag({ content: "move-mode, move-mode-dock { --mv-nav-bg: white; --mv-nav-ink: #525252 }" })
  await design.click()
  await page.mouse.click(20, 20)
  await page.keyboard.press("ArrowDown")
  const undo = history.getByRole("button", { name: "Undo" })
  const parent = page.locator("move-mode .mv-nav [data-do=parent]")
  for (const button of [undo, parent]) {
    await button.hover()
    await page.keyboard.press("Shift")
    await button.focus()
    const colors = await button.evaluate((el) => {
      const style = getComputedStyle(el)
      return [style.color, style.outlineColor, style.outlineStyle]
    })
    assert.deepEqual(colors, ["rgb(82, 82, 82)", "rgb(82, 82, 82)", "solid"])
  }
  await page.close()
})
