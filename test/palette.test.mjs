import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "vitest"
import { A, P1, PAGE, withFrame } from "./frame.mjs"

// The sample page the demo and the docs playground load, with its colors in custom properties on :root.
const LANDING = readFileSync(new URL("../docs/examples/landing/index.html", import.meta.url), "utf8")

const inFrame = (page) => page.frames()[1]
const styleAttr = (read, selector) => read((s) => document.querySelector(s).getAttribute("style"), selector)
const shadow = (read, fn) => read(`(${fn})(document.querySelector("my-review").shadowRoot)`)
const palette = (page, name) => inFrame(page).getByRole("dialog", { name: `${name} palette` })
const chips = (page, name) =>
  palette(page, name)
    .locator(".mv-chip")
    .evaluateAll((all) => all.map((chip) => ({ color: chip.dataset.color, label: chip.getAttribute("aria-label") })))
const seen = (page, name) => palette(page, name).locator(".mv-see").textContent()
const panelOpen = (read) =>
  shadow(read, (root) => !!root.querySelector(".mv-panel") && !root.querySelector(".mv-panel").hidden)

async function open(page, name) {
  await inFrame(page).getByLabel(`${name} picker`, { exact: true }).click()
  await palette(page, name).waitFor()
  // Each corner of the palette, inside its rounding, is on top, so nothing around it clips or covers it.
  const hidden = await inFrame(page).evaluate(() => {
    const root = document.querySelector("my-review").shadowRoot
    const box = root.querySelector(".mv-palette").getBoundingClientRect()
    return [
      [box.left + 12, box.top + 12],
      [box.right - 12, box.top + 12],
      [box.left + 12, box.bottom - 12],
      [box.right - 12, box.bottom - 12],
    ].filter(([x, y]) => !root.elementFromPoint(x, y)?.closest(".mv-palette"))
  })
  assert.deepEqual(hidden, [], "every corner of the palette shows")
}

async function styling(run, html = PAGE, selector = "#p1") {
  await withFrame(async (frame) => {
    await frame.page.mouse.click(P1.x, P1.y)
    await frame.read((s) => window.tool.select(document.querySelector(s)), selector)
    await frame.page.keyboard.press("s")
    await run(frame)
  }, html)
}

test("the palette lists the landing page's colors, most used first, with the custom properties that hold them", async () => {
  await styling(
    async ({ page }) => {
      await open(page, "Text color")
      const list = await chips(page, "Text color")
      assert.ok(list.length > 4 && list.length <= 24, `${list.length} colors`)
      assert.ok(list.every(({ color }) => /^#[\da-f]{6}([\da-f]{2})?$/.test(color) && !/^#[\da-f]{6}00$/.test(color)))
      assert.equal(new Set(list.map(({ color }) => color)).size, list.length, "each color once")
      for (const name of ["--fieldnote-ink", "--fieldnote-accent", "--fieldnote-line"])
        assert.ok(
          list.some(({ label }) => label.endsWith(` ${name}`)),
          `${name} in ${JSON.stringify(list)}`,
        )
    },
    LANDING,
    "h1",
  )
})

const current = (read) => shadow(read, (root) => root.querySelector(".mv-card").getAttribute("aria-label"))
const focused = (read) => shadow(read, (root) => root.activeElement?.getAttribute("aria-label") ?? null)
const chip = (page, color) => palette(page, "Background color").getByRole("button", { name: color, exact: true })

test("the page's colors come most used first, and the palette reads them again after the page changes", async () => {
  await styling(async ({ page }) => {
    await open(page, "Background color")
    const colors = async () => (await chips(page, "Background color")).map(({ color }) => color)
    assert.deepEqual(await colors(), ["#000000", "#dddddd", "#eeeeee", "#cccccc"])
    await chip(page, "#cccccc").click()
    await open(page, "Background color")
    assert.deepEqual(await colors(), ["#000000", "#dddddd", "#cccccc", "#eeeeee"])
  })
})

test("a swatch under the pointer previews its color and shows its value, and leaving the swatches puts it back", async () => {
  await styling(async ({ page, read, changes }) => {
    await open(page, "Background color")
    assert.match(await seen(page, "Background color"), /#eeeeee/)
    await chip(page, "#dddddd").hover()
    assert.equal(await styleAttr(read, "#p1"), "background-color: rgb(221, 221, 221);")
    assert.match(await seen(page, "Background color"), /#dddddd/)
    await palette(page, "Background color").locator(".mv-see").hover()
    assert.equal(await styleAttr(read, "#p1"), null)
    assert.match(await seen(page, "Background color"), /#eeeeee/)
    assert.deepEqual(await changes(), [])
  })
})

test("a click on a swatch applies its color as one change in the record, and closes only the palette", async () => {
  await styling(async ({ page, read, changes }) => {
    await open(page, "Background color")
    await chip(page, "#cccccc").click()
    assert.equal(await palette(page, "Background color").isVisible(), false)
    assert.equal(await panelOpen(read), true)
    assert.equal(await styleAttr(read, "#p1"), "background-color: rgb(204, 204, 204);")
    assert.equal(await inFrame(page).getByLabel("Background color", { exact: true }).inputValue(), "#cccccc")
    const all = await changes()
    assert.equal(all.length, 1)
    assert.deepEqual(all[0].style, [{ prop: "background-color", from: "#eeeeee", to: "#cccccc" }])
    await read(() => window.tool.undo())
    assert.equal(await styleAttr(read, "#p1"), null)
  })
})

test("the keys open the palette on the current color, walk the swatches with a preview, and Enter applies", async () => {
  await styling(async ({ page, read, changes }) => {
    await inFrame(page).getByLabel("Background color picker", { exact: true }).focus()
    await page.keyboard.press("Enter")
    await palette(page, "Background color").waitFor()
    assert.equal(await focused(read), "#eeeeee")
    assert.equal(await styleAttr(read, "#p1"), null, "opening previews nothing")
    await page.keyboard.press("ArrowRight")
    assert.equal(await focused(read), "#cccccc")
    assert.equal(await styleAttr(read, "#p1"), "background-color: rgb(204, 204, 204);")
    await page.keyboard.press("ArrowLeft")
    await page.keyboard.press("ArrowLeft")
    assert.equal(await focused(read), "#dddddd")
    await page.keyboard.press("Enter")
    assert.equal(await palette(page, "Background color").isVisible(), false)
    assert.equal(await focused(read), "Background color picker")
    assert.deepEqual((await changes())[0].style, [{ prop: "background-color", from: "#eeeeee", to: "#dddddd" }])
  })
})

test("Escape and a click outside close the palette and nothing else", async () => {
  await styling(async ({ page, read, changes }) => {
    await open(page, "Background color")
    await page.keyboard.press("ArrowRight")
    await page.keyboard.press("Escape")
    assert.equal(await palette(page, "Background color").isVisible(), false)
    assert.equal(await styleAttr(read, "#p1"), null, "the preview is put back")
    assert.equal(await panelOpen(read), true)
    assert.equal(await current(read), "p#p1")
    await open(page, "Background color")
    await page.mouse.click(A.x, A.y)
    assert.equal(await palette(page, "Background color").isVisible(), false)
    assert.equal(await panelOpen(read), true)
    assert.equal(await current(read), "p#p1")
    assert.deepEqual(await changes(), [])
  })
})

test("the palette keeps a picker for any other color, and what it picks lands in the record", async () => {
  await styling(async ({ page, read, changes }) => {
    await open(page, "Background color")
    await palette(page, "Background color").getByLabel("Other color", { exact: true }).fill("#2563eb")
    assert.equal(await styleAttr(read, "#p1"), "background-color: rgb(37, 99, 235);")
    assert.deepEqual((await changes())[0].style, [{ prop: "background-color", from: "#eeeeee", to: "#2563eb" }])
  })
})

test("hidden elements leave room for visible colors and revealing one refreshes the palette", async () => {
  const hidden = '<i hidden style="background:#123456"></i>'
  const html = PAGE.replace("<body>", `<body>${hidden.repeat(5000)}`)
  await styling(async ({ page, read }) => {
    await open(page, "Background color")
    const colors = async () => (await chips(page, "Background color")).map(({ color }) => color)
    assert.deepEqual(await colors(), ["#000000", "#dddddd", "#eeeeee", "#cccccc"])
    await page.keyboard.press("Escape")
    await read(() => (document.querySelector("i").hidden = false))
    await open(page, "Background color")
    assert.ok((await colors()).includes("#123456"))
  }, html)
})

test("on a page of thousands of elements the palette reads the styles of 1,500 at most, and only once", async () => {
  const html = PAGE.replace("</body>", `<div>${'<b style="color:#123456">x</b>'.repeat(5000)}</div></body>`)
  await styling(async ({ page, read }) => {
    // Count only the synchronous palette scan, excluding pointer movement and animation frames.
    const openAndCount = () =>
      read(() => {
        const native = window.getComputedStyle
        let reads = 0
        window.getComputedStyle = (el, pseudo) => (reads++, native(el, pseudo))
        try {
          document.querySelector("my-review").shadowRoot.querySelector("[aria-label='Background color picker']").click()
          return reads
        } finally {
          window.getComputedStyle = native
        }
      })
    const first = await openAndCount()
    assert.ok(first > 1000 && first <= 1502, `${first} reads`)
    await page.keyboard.press("Escape")
    assert.ok((await openAndCount()) < 50, "the second opening reads the page from the cache")
    await palette(page, "Background color").waitFor()
  }, html)
})

test("near the bottom of a short viewport the palette opens where it fits, inside the viewport and off its swatch", async () => {
  await styling(async ({ page, read }) => {
    for (const height of [600, 380, 300, 240]) {
      await page.setViewportSize({ width: 900, height })
      await read(() => {
        const body = document.querySelector("my-review").shadowRoot.querySelector(".mv-panel-body")
        body.scrollTop = body.scrollHeight
        return new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)))
      })
      await open(page, "Background color")
      const [box, swatch] = await read(() => {
        const root = document.querySelector("my-review").shadowRoot
        return [
          root.querySelector(".mv-palette").getBoundingClientRect().toJSON(),
          root.querySelector("[aria-label='Background color picker']").getBoundingClientRect().toJSON(),
        ]
      })
      const at = `${height}px ${JSON.stringify({ box, swatch })}`
      assert.ok(box.top >= 8 && box.bottom <= height - 8 && box.left >= 8 && box.right <= 900 - 8, at)
      const covers =
        box.left < swatch.right && swatch.left < box.right && box.top < swatch.bottom && swatch.top < box.bottom
      assert.ok(!covers, at)
      await page.keyboard.press("Escape")
    }
  })
})

test("stop() closes the palette and its veil, so the tool starts again with neither in the way", async () => {
  await styling(async ({ page, read }) => {
    await inFrame(page).getByLabel("Background color picker", { exact: true }).focus()
    await page.keyboard.press("Enter")
    await palette(page, "Background color").waitFor()
    await read(() => (window.tool.stop(), window.tool.start()))
    const open = await shadow(
      read,
      (root) => [...root.querySelectorAll(".mv-palette, .mv-veil")].filter((node) => !node.hidden).length,
    )
    assert.equal(open, 0, "no palette or veil is open")
  })
})

test("stop() drops a color that was only previewed with the keys instead of committing it", async () => {
  await styling(async ({ page, read, changes }) => {
    await inFrame(page).getByLabel("Background color picker", { exact: true }).focus()
    await page.keyboard.press("Enter")
    await palette(page, "Background color").waitFor()
    await page.keyboard.press("ArrowRight")
    assert.equal(await styleAttr(read, "#p1"), "background-color: rgb(204, 204, 204);")
    await read(() => window.tool.stop())
    assert.equal(await styleAttr(read, "#p1"), null, "the preview is gone")
    await read(() => window.tool.start())
    assert.deepEqual(await changes(), [])
  })
})
