// What changes() records stays valid for the schema, and what the dock reads from the state stays cheap.
import assert from "node:assert/strict"
import { MoveChangeSchema } from "movemode/change"
import * as v from "valibot"
import { test } from "vitest"
import { A, withFrame } from "./frame.mjs"

const page = (extra) => `<!doctype html><html><head><style>
body{margin:0;font:14px/20px sans-serif}
#row{display:flex;gap:10px;padding:10px}#row>div{width:100px;height:60px;background:#ddd}
#tall{height:150000px}
</style><script>window.noise = 1</script></head><body>
<div id="row"><div id="a">A</div><div id="b">B</div><script>1</script><style>#x{}</style><template></template><div id="c">C</div></div>
<div id="tall"></div><my_el id="far" style="display:block;width:50px;height:50px">far</my_el>${extra ?? ""}
</body></html>`

test("a box far down a long page and an odd tag name still validate", async () => {
  await withFrame(async ({ changes, read }) => {
    await read(() => {
      const far = document.querySelector("#far")
      window.tool.select(far)
      window.tool.setStyle(far, "width", "90px")
    })
    const all = await changes()
    assert.equal(all[0].target.tag, "my_el")
    assert.ok(all[0].box.before.y > 100_000)
    assert.ok(v.safeParse(MoveChangeSchema, all[0]).success, JSON.stringify(all[0]))
  }, page())
})

test("a place counts only the elements that show: scripts, styles and templates are not siblings", async () => {
  await withFrame(async ({ page: browser, changes, read }) => {
    await browser.mouse.click(A.x, A.y)
    await browser.keyboard.press("ArrowRight")
    const [change] = await changes()
    assert.equal(change.move.to.of, 3)
    assert.equal(change.move.to.index, 2)
    assert.equal(change.move.to.before.label.startsWith("div"), true)
    assert.equal(await read(() => document.querySelector("#row").children[0].id), "b")
  }, page())
})

test("quotes and colons stay in a recorded value, and the schema takes them", async () => {
  await withFrame(async ({ changes, read }) => {
    await read(() => {
      const a = document.querySelector("#a")
      window.tool.setStyle(a, "background-image", 'url("https://x.test/a.png")')
      window.tool.setStyle(a, "font-family", '"Comic Sans MS", serif')
    })
    const [change] = await changes()
    assert.ok(v.safeParse(MoveChangeSchema, change).success, JSON.stringify(change))
    const to = Object.fromEntries(change.style.map((row) => [row.prop, row.to]))
    assert.equal(to["background-image"], 'url("https://x.test/a.png")')
    assert.equal(to["font-family"], '"Comic Sans MS", serif')
    assert.equal(
      v.safeParse(MoveChangeSchema, { ...change, style: [{ prop: "color", from: "red", to: "red;}" }] }).success,
      false,
    )
  }, page())
})

test("the state counts the elements with edits without measuring the page", async () => {
  await withFrame(async ({ page: browser, read }) => {
    await read(() => {
      window.seen = []
      window.onMoveChange = (state) => window.seen.push(state.changed)
      const changes = window.tool.changes
      window.measured = 0
      window.tool.changes = (...args) => (window.measured++, changes(...args))
    })
    await browser.mouse.click(A.x, A.y)
    await browser.keyboard.press("ArrowRight")
    await browser.keyboard.press("ControlOrMeta+Z")
    await browser.keyboard.press("ControlOrMeta+Shift+Z")
    assert.deepEqual(await read(() => [window.seen.at(-1), window.measured]), [1, 0])
    await read(() => window.tool.reset())
    assert.equal(await read(() => window.seen.at(-1)), 0)
  }, page())
})
