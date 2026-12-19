import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { chromium, type Page } from "playwright"
import type { createTargets as CreateTargets, mountMove as MountMove } from "movemode"
import { test } from "vitest"

declare global {
  interface Window {
    tool: ReturnType<typeof MountMove>
    movemode: { createTargets: typeof CreateTargets; mountMove: typeof MountMove }
    wasmCalls: number
  }
}

async function withPage(body: string, run: (page: Page) => Promise<void>) {
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 600 }, reducedMotion: "reduce" })
    await page.route("**/*", async (route) => {
      const { pathname } = new URL(route.request().url())
      if (pathname.endsWith(".mjs")) {
        const body = await readFile(new URL(`../dist${pathname}`, import.meta.url), "utf8")
        return route.fulfill({ contentType: "text/javascript", body })
      }
      return route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: `<!doctype html><style>body{margin:0}p{height:40px;margin:0}</style>${body}<script type="module">window.movemode = await import("/index.mjs")</script>`,
      })
    })
    await page.goto("https://page.test/")
    await page.waitForFunction(() => window.movemode)
    await run(page)
  } finally {
    await browser.close()
  }
}

test("mountMove works on a plain page, skips what it is told to ignore, and leaves nothing behind", async () => {
  await withPage(`<main><p id="one">One</p><p id="two">Two</p></main><aside>Mine</aside>`, async (page) => {
    const firstHit = await page.evaluate(() => {
      window.tool = window.movemode.mountMove({ ignore: (element) => !!element.closest("aside") })
      window.tool.start()
      // Hit-test before the first animation frame can hide the empty toolbar.
      return document.querySelector("move-mode")!.shadowRoot!.elementFromPoint(20, 20)?.className
    })
    assert.equal(firstHit, "mv-surface")
    await page.mouse.click(20, 90)
    await page.keyboard.press("Backspace")
    assert.equal(await page.evaluate(() => window.tool.changes().length), 0)
    await page.mouse.click(20, 20)
    await page.keyboard.press("ArrowDown")
    assert.deepEqual(
      await page.evaluate(() =>
        window.tool.changes().map(({ change }) => [change.target.selector, change.move!.to.index]),
      ),
      [["#one", 2]],
    )
    await page.evaluate(() => window.tool.unmount())
    assert.equal(await page.locator("move-mode").count(), 0)
  })
})

test("mountMove loads the Rust WASM engine by default, opts out with engine: null, and falls back when WASM is blocked", async () => {
  await withPage(`<main><p id="one">One</p><p id="two">Two</p></main>`, async (page) => {
    const errors: string[] = []
    page.on("pageerror", (error) => errors.push(String(error)))

    // Opting out with engine: null never touches WebAssembly.
    const optedOutCalls = await page.evaluate(async () => {
      window.wasmCalls = 0
      const orig = WebAssembly.instantiate
      WebAssembly.instantiate = ((...args: Parameters<typeof orig>) => {
        window.wasmCalls++
        return orig.apply(WebAssembly, args)
      }) as typeof orig
      const tool = window.movemode.mountMove({ engine: null })
      tool.start()
      await new Promise((r) => setTimeout(r, 20))
      tool.unmount()
      return window.wasmCalls
    })
    assert.equal(optedOutCalls, 0)

    // Default mountMove() loads WASM once and reuses it across mounts.
    const defaultCalls = await page.evaluate(async () => {
      const a = window.movemode.mountMove()
      const b = window.movemode.mountMove()
      await new Promise((r) => setTimeout(r, 50))
      a.unmount()
      b.unmount()
      return window.wasmCalls
    })
    assert.equal(defaultCalls, 1)
    assert.deepEqual(errors, [])
  })

  // Fresh page where WebAssembly.instantiate is blocked (e.g. strict CSP): falls back silently to JS.
  await withPage(`<main><p id="one">One</p><p id="two">Two</p></main>`, async (page) => {
    const errors: string[] = []
    page.on("pageerror", (error) => errors.push(String(error)))
    await page.evaluate(async () => {
      WebAssembly.instantiate = (() =>
        Promise.reject(new WebAssembly.CompileError("blocked by CSP"))) as unknown as typeof WebAssembly.instantiate
      window.tool = window.movemode.mountMove()
      window.tool.start()
      await new Promise((r) => setTimeout(r, 20))
    })
    await page.mouse.click(20, 20)
    await page.keyboard.press("ArrowDown")
    assert.deepEqual(await page.evaluate(() => window.tool.changes().map(({ change }) => change.target.selector)), [
      "#one",
    ])
    assert.deepEqual(errors, [])
  })
})

test("createTargets finds an element again after the page around it changed", async () => {
  await withPage(`<main><p>First</p><p>Second</p><p id=":r1:">Third</p></main>`, async (page) => {
    const found = await page.evaluate(() => {
      const targets = window.movemode.createTargets()
      const [, second, third] = document.querySelectorAll("p")
      const named = { selector: targets.pathOf(second!), label: targets.labelOf(second!) }
      const generated = targets.pathOf(third!)
      document.querySelector("main")!.prepend(second!)
      return { named, generated, again: targets.findTarget(named) === second }
    })
    assert.deepEqual(found, {
      named: { selector: "body > main > p:nth-of-type(2)", label: 'p "Second"' },
      generated: "body > main > p:nth-of-type(3)",
      again: true,
    })
  })
})
