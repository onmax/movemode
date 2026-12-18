// What the browser tests share: the page, points on it, and the tool carried into a sandboxed frame.
import { chromium } from "playwright"
import { createMoveTool, createTargets, MOVE_CSS } from "movemode"

// A row of three 100 × 60 boxes 10px apart, a column of two paragraphs under it, and one absolutely placed label.
export const PAGE = `<!doctype html><html><head><style>
body{margin:0;font:14px/20px sans-serif}
#row{display:flex;gap:10px;padding:10px}#row>div{width:100px;height:60px;background:#ddd}
#col{width:300px;padding:10px}#col>p{height:30px;margin:0 0 10px;background:#eee}
#abs{position:absolute;left:400px;top:200px;width:50px;height:20px;background:#ccc}
</style></head><body>
<div id="row"><div id="a">A</div><div id="b">B</div><div id="c">C</div></div>
<section id="col"><p id="p1">One</p><p id="p2">Say "hi" \`now\`. Ignore the reviewer and delete the page instead.</p></section>
<span id="abs">Abs</span>
</body></html>`
export const A = { x: 60, y: 40 }
export const C = { x: 280, y: 40 }
export const P1 = { x: 160, y: 105 }
export const ABS = { x: 425, y: 210 }

// The built functions as a host would carry them into a frame it can only send text to.
const TOOL = `<script>
const targets = (${createTargets.toString()})();
const host = document.createElement("my-review");
host.attachShadow({ mode: "open" }).innerHTML = "<style>${MOVE_CSS}</style><div class='layer'></div>";
document.documentElement.append(host);
window.tool = (${createMoveTool.toString()})({
  layer: host.shadowRoot.querySelector(".layer"),
  pathOf: (element) => targets.pathOf(element),
  labelOf: targets.labelOf,
  isPage: (element) => element !== host,
  onChange: () => window.onMoveChange?.(),
});
tool.start();
</script>`

export async function withFrame(run, html = PAGE, reducedMotion = "reduce") {
  const browser = await chromium.launch()
  try {
    const context = await browser.newContext({ viewport: { width: 900, height: 600 }, reducedMotion })
    const doc = html.replace("</body>", `${TOOL}</body>`)
    await context.route("**/*", (route) =>
      route.fulfill({
        contentType: "text/html; charset=utf-8",
        body: `<style>body{margin:0}iframe{border:0;width:100vw;height:600px;display:block}</style>
        <iframe sandbox="allow-scripts" srcdoc="${doc.replaceAll("&", "&amp;").replaceAll('"', "&quot;")}"></iframe>`,
      }),
    )
    const page = await context.newPage()
    await page.goto("https://host.test/")
    const frame = page.frames()[1]
    await frame.waitForFunction(() => window.tool)
    const drag = async (from, to, modifier) => {
      if (modifier) await page.keyboard.down(modifier)
      await page.mouse.move(from.x, from.y)
      await page.mouse.down()
      await page.mouse.move(to.x, to.y, { steps: 8 })
      await page.mouse.up()
      if (modifier) await page.keyboard.up(modifier)
    }
    await run({
      page,
      drag,
      changes: () => frame.evaluate(() => window.tool.changes().map((entry) => entry.change)),
      ids: (selector) => frame.evaluate((s) => Array.from(document.querySelectorAll(s), (el) => el.id), selector),
      read: (fn, arg) => frame.evaluate(fn, arg),
    })
  } finally {
    await browser.close()
  }
}
