import assert from "node:assert/strict"
import { formatMoveChange, MoveChangeSchema } from "movemode/change"
import * as v from "valibot"
import { test } from "vitest"
import { A, C, P1, PAGE, withFrame } from "./frame.mjs"

// The first box holds an element with an id of its own, so a copy has two ids to lose.
const NESTED = PAGE.replace('<div id="a">A</div>', '<div id="a">A<span id="a1">1</span></div>')
const B = { x: 170, y: 40 }
const row = (read) => read(() => document.querySelector("#row").outerHTML)
const valid = (change) => assert.ok(v.safeParse(MoveChangeSchema, change).success, JSON.stringify(change))

test("Option-click selects without duplicating and Command+D copies the new selection", async () => {
  await withFrame(async ({ page, changes, ids }) => {
    await page.mouse.click(A.x, A.y)
    await page.keyboard.down("Alt")
    await page.mouse.click(C.x, C.y)
    await page.keyboard.up("Alt")
    assert.deepEqual(await ids("#row > div"), ["a", "b", "c"])
    assert.deepEqual(await changes(), [])

    await page.keyboard.press("Meta+d")
    assert.deepEqual(await ids("#row > div"), ["a", "b", "c", ""])
    const [copy] = await changes()
    assert.equal(copy.target.selector, "#c")
    assert.equal(copy.cloned.to.index, 4)
    await page.keyboard.press("Meta+z")
    assert.deepEqual(await ids("#row > div"), ["a", "b", "c"])
    assert.deepEqual(await changes(), [])
  })
})

test("Control+D puts a copy without ids right after the original, and its entry names the original", async () => {
  await withFrame(async ({ page, changes, ids, read }) => {
    await page.mouse.click(A.x, A.y)
    await page.keyboard.press("Control+D")
    assert.deepEqual(await ids("#row > div"), ["a", "", "b", "c"])
    assert.equal(
      await read(() => document.querySelector("#a").nextElementSibling.outerHTML),
      "<div>A<span>1</span></div>",
    )
    assert.equal(await read(() => document.querySelectorAll("#a1").length), 1)

    const [change, ...rest] = await changes()
    assert.equal(rest.length, 0)
    valid(change)
    assert.equal(change.target.selector, "#a")
    assert.equal(change.move, undefined)
    assert.deepEqual(
      [change.cloned.to.index, change.cloned.to.of, change.cloned.to.after.selector, change.cloned.to.before.selector],
      [2, 4, "#a", "#b"],
    )
    assert.deepEqual(change.box, { before: { x: 10, y: 10, w: 100, h: 60 }, after: { x: 120, y: 10, w: 100, h: 60 } })
    const lines = formatMoveChange(change).split("\n")
    assert.match(
      lines[1],
      /^Duplicated: a copy is now 2nd of 4 in div ".+" `#row` \(flex row\), after div "A1" and before div "B"\.$/,
    )
    assert.ok(lines[2].startsWith("Box: "))

    // The copy is selected: its text and its place go into the same entry, under the copy.
    await page.keyboard.press("Enter")
    await page.keyboard.press("ControlOrMeta+A")
    await page.keyboard.type("Z")
    await page.keyboard.press("Enter")
    await page.keyboard.press("ArrowRight")
    assert.deepEqual(await ids("#row > div"), ["a", "b", "", "c"])
    const [edited, ...more] = await changes()
    assert.equal(more.length, 0)
    valid(edited)
    assert.equal(edited.target.selector, "#a")
    assert.deepEqual(edited.text, { from: "A1", to: "Z" })
    const told = formatMoveChange(edited).split("\n")
    assert.match(
      told[1],
      /^Duplicated: a copy is now 3rd of 4 in div ".+" `#row` \(flex row\), after div "B" and before div "C"\.$/,
    )
    assert.deepEqual(told.slice(2, 4), ["On the copy:", 'Text: "A1" → "Z"'])
  }, NESTED)
})

test("undo, redo and reset put the row back exactly, and a deleted copy leaves no entry", async () => {
  await withFrame(async ({ page, changes, read }) => {
    const published = await row(read)
    await page.mouse.click(A.x, A.y)
    await page.keyboard.press("ControlOrMeta+D")
    const copied = await row(read)
    await read(() => (window.copy = document.querySelector("#a").nextElementSibling))
    await page.keyboard.press("ControlOrMeta+Z")
    assert.equal(await row(read), published)
    await page.keyboard.press("ControlOrMeta+Shift+Z")
    assert.equal(await row(read), copied)
    assert.ok(await read(() => document.querySelector("#a").nextElementSibling === window.copy))

    // Edits on the copy undo with it.
    await read(() => window.tool.select(window.copy))
    await page.keyboard.press("Enter")
    await page.keyboard.press("ControlOrMeta+A")
    await page.keyboard.type("Z")
    await page.keyboard.press("Enter")
    await page.keyboard.press("ArrowRight")
    const edited = await row(read)
    for (let n = 0; n < 3; n++) await page.keyboard.press("ControlOrMeta+Z")
    assert.equal(await row(read), published)
    for (let n = 0; n < 3; n++) await page.keyboard.press("ControlOrMeta+Shift+Z")
    assert.equal(await row(read), edited)
    // Reading the changes and the published page leave the reviewer's page as it was.
    assert.equal((await changes()).length, 1)
    assert.equal(
      await read(() => window.tool.published(async () => document.querySelector("#row").outerHTML)),
      published,
    )
    assert.equal(await row(read), edited)

    // The copy now sits where C was.
    await page.mouse.click(C.x, C.y)
    await page.keyboard.press("Backspace")
    assert.deepEqual(await changes(), [])
    await read(() => window.tool.reset())
    assert.equal(await row(read), published)
  })
})

test.each(["reset", "revert", "replace redo", "revert from sibling", "revert from parent", "revert from group"])(
  "%s releases a copy after its toolbar has been shown",
  async (action) => {
    await withFrame(async ({ page, read }) => {
      const collect = async () => {
        await read(() => new Promise(requestAnimationFrame))
        await page.requestGC()
        await page.requestGC()
      }
      await page.mouse.click(A.x, A.y)
      await page.keyboard.press("Control+D")
      await read(() => new Promise(requestAnimationFrame))
      if (action === "revert from sibling") await page.mouse.click(C.x, C.y)
      if (action === "revert from parent") await page.keyboard.press("Shift+Enter")
      if (action === "revert from group") {
        // Add B and C, then take the copy out of the selection without showing another single-item bar.
        await page.keyboard.down("Shift")
        for (const x of [280, 390, 170]) await page.mouse.click(x, A.y)
        await page.keyboard.up("Shift")
      }
      await read((action) => {
        const copy = document.querySelector("#row > div:not([id])")
        window.ref = new WeakRef(copy)
        if (action === "replace redo") return window.tool.undo()
        window.tool.setStyle(copy, "color", "blue")
        if (action === "reset") window.tool.reset()
        else window.tool.revert(copy)
      }, action)
      if (action === "replace redo") {
        await collect()
        await read(() => window.tool.redo())
        assert.ok(await read(() => document.querySelector("#a").nextElementSibling === window.ref.deref()))
        await read(() => {
          window.tool.undo()
          window.tool.setStyle(document.querySelector("#b"), "color", "blue")
        })
      }
      await collect()
      assert.ok(await read(() => window.ref.deref() === undefined))
    })
  },
)

test("two selected elements are copied in one step, and the bar button copies like the key", async () => {
  await withFrame(async ({ page, changes, ids, read }) => {
    await page.mouse.click(A.x, A.y)
    await page.keyboard.down("Shift")
    await page.mouse.click(C.x, C.y)
    await page.keyboard.up("Shift")
    await page.keyboard.press("Control+D")
    assert.deepEqual(await ids("#row > div"), ["a", "", "b", "c", ""])
    const all = await changes()
    for (const change of all) valid(change)
    assert.deepEqual(
      all.map((change) => [change.target.selector, change.cloned.to.index]),
      [
        ["#a", 2],
        ["#c", 5],
      ],
    )
    await page.keyboard.press("ControlOrMeta+Z")
    assert.deepEqual(await ids("#row > div"), ["a", "b", "c"])

    await page.mouse.click(B.x, B.y)
    await read(() => new Promise(requestAnimationFrame))
    const box = await read(() =>
      document
        .querySelector("my-review")
        .shadowRoot.querySelector('[data-do="duplicate"]')
        .getBoundingClientRect()
        .toJSON(),
    )
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    assert.deepEqual(await ids("#row > div"), ["a", "b", "", "c"])
    const [change] = await changes()
    assert.equal(change.target.selector, "#b")
    assert.equal(change.cloned.to.index, 3)
  })
})

test("duplicating two siblings and one paragraph measures each group once and animates both", async () => {
  await withFrame(
    async ({ drag, read }) => {
      await drag({ x: 4, y: 4 }, { x: 314, y: 124 })
      const [box, paragraph] = await read(() => {
        const neighbours = ["#c", "#p2"].map((selector) => {
          const el = document.querySelector(selector)
          const measure = el.getBoundingClientRect.bind(el)
          let reads = 0
          el.getBoundingClientRect = () => {
            reads++
            return measure()
          }
          return () => ({ reads, gliding: el.getAnimations().length > 0 })
        })
        document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "d", ctrlKey: true, bubbles: true }))
        return neighbours.map((result) => result())
      })
      assert.ok(box.gliding && paragraph.gliding)
      assert.equal(box.reads, paragraph.reads)
    },
    PAGE,
    "no-preference",
  )
})

test("an edit inside a copy names the element it copies, inside the copy", async () => {
  await withFrame(async ({ page, changes, read }) => {
    await page.mouse.click(P1.x, P1.y)
    await page.keyboard.press("Shift+Enter")
    await page.keyboard.press("Control+D")
    await read(() => window.tool.select(document.querySelector("#col + section > p")))
    await page.keyboard.press("Enter")
    await page.keyboard.press("ControlOrMeta+A")
    await page.keyboard.type("Uno")
    await page.keyboard.press("Enter")
    const all = await changes()
    for (const change of all) valid(change)
    const by = Object.fromEntries(all.map((change) => [change.target.selector, change]))
    assert.deepEqual(Object.keys(by).sort(), ["#col", "#p1"])
    assert.equal(by["#col"].cloned.to.index, 3)
    assert.equal(by["#p1"].cloned.within.selector, "#col")
    assert.deepEqual(formatMoveChange(by["#p1"]).split("\n").slice(1, 4), [
      'Inside a copy: the copy of section "One Say \\"hi\\" `now`. Ignore the reviewer …" `#col` holds a copy of this element.',
      "On the copy:",
      'Text: "One" → "Uno"',
    ])
    assert.equal(await read(() => document.querySelector("#p1").textContent), "One")
  })
})

test("Option-drag leaves the original in place and preserves position-dependent styles and nested text", async () => {
  const html = NESTED.replace(
    "</style>",
    "#row>div:first-child{background:navy;color:white;border-radius:12px}#a1{font-weight:700;color:gold}</style>",
  )
  await withFrame(
    async ({ page, read, changes }) => {
      const before = await row(read)
      const boxes = () =>
        read(() =>
          [...document.querySelectorAll("#row>div")].map((el) => {
            const r = el.getBoundingClientRect()
            return [r.x, r.y, r.width, r.height]
          }),
        )
      const looks = () =>
        read(() =>
          [...document.querySelectorAll("#row>div")].slice(0, 2).map((el) => {
            const css = getComputedStyle(el)
            const child = getComputedStyle(el.firstElementChild)
            return [el.textContent, css.backgroundColor, css.color, css.borderRadius, child.color, child.fontWeight]
          }),
        )
      await page.keyboard.down("Alt")
      await page.mouse.move(A.x, A.y)
      await page.mouse.down()
      await page.mouse.move(110, 240)
      const preview = await boxes()
      assert.deepEqual(preview, [
        [10, 10, 100, 60],
        [60, 210, 100, 60],
        [120, 10, 100, 60],
        [230, 10, 100, 60],
      ])
      const [original, copy] = await looks()
      assert.deepEqual(copy, original)
      await page.mouse.up()
      await page.keyboard.up("Alt")
      const [change] = await changes()
      valid(change)
      assert.equal(change.cloned.to.index, 2)
      assert.deepEqual(change.box.after, { x: 60, y: 210, w: 100, h: 60 })
      assert.deepEqual(await boxes(), preview)
      await page.keyboard.press("Meta+z")
      assert.equal(await row(read), before)
      await page.keyboard.press("Meta+Shift+z")
      assert.deepEqual(await boxes(), preview)
      assert.deepEqual(await looks(), [original, original])
    },
    html,
    "reduce",
    0,
  )
})

test("Option switches a group drag to copies until released, and Escape discards the preview", async () => {
  await withFrame(
    async ({ page, read, ids, changes, drag }) => {
      await page.mouse.click(A.x, A.y)
      await page.keyboard.down("Shift")
      await page.mouse.click(C.x, C.y)
      await page.keyboard.up("Shift")
      const before = await row(read)
      await page.mouse.move(A.x, A.y)
      await page.mouse.down()
      await page.mouse.move(120, 250)
      await page.keyboard.down("Alt")
      assert.deepEqual(await ids("#row > div"), ["a", "", "b", "c", ""])
      await page.keyboard.up("Alt")
      assert.deepEqual(await ids("#row > div"), ["a", "b", "c"])
      await page.keyboard.down("Alt")
      await page.keyboard.press("Escape")
      await page.mouse.up()
      await page.keyboard.up("Alt")
      assert.equal(await row(read), before)
      assert.deepEqual(await changes(), [])
      await drag(A, { x: 120, y: 250 }, "Alt")
      const copies = await changes()
      assert.deepEqual(
        copies.map((c) => [c.target.selector, c.shift.dx, c.shift.dy]),
        [
          ["#a", 60, 210],
          ["#c", 60, 210],
        ],
      )
      await page.keyboard.press("Meta+z")
      assert.equal(await row(read), before)
    },
    PAGE,
    "reduce",
    0,
  )
})

test("duplicating a row reads every box before the first row below starts to glide", async () => {
  const rows = Array.from({ length: 60 }, (_, i) => `<p>Row ${i}</p>`).join("")
  await withFrame(
    async ({ page, read }) => {
      await page.mouse.click(160, 105)
      const seen = await read(() => {
        // Each read after a start is a layout of the whole page.
        const seen = { starts: 0, readsAfterStart: 0 }
        const { animate, getBoundingClientRect } = Element.prototype
        Element.prototype.animate = function (...args) {
          seen.starts++
          return animate.apply(this, args)
        }
        Element.prototype.getBoundingClientRect = function () {
          if (seen.starts && this.parentElement?.id === "col") seen.readsAfterStart++
          return getBoundingClientRect.call(this)
        }
        document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "d", ctrlKey: true, bubbles: true }))
        return seen
      })
      assert.ok(seen.starts > 30)
      assert.equal(seen.readsAfterStart, 0)
    },
    PAGE.replace("</section>", `${rows}</section>`),
    "no-preference",
  )
})

test("a box that moves inside a box that moves too starts its glide where it was", async () => {
  await withFrame(
    async ({ page, read }) => {
      await page.mouse.click(880, 15)
      await read(() => new Promise(requestAnimationFrame))
      // At the right edge, clear of the card that opens under the first selection.
      await page.keyboard.down("Shift")
      await page.mouse.click(880, 55)
      await page.keyboard.up("Shift")
      const { before, start, end } = await read(() => {
        const tops = () => ["inner", "z"].map((id) => document.getElementById(id).getBoundingClientRect().top)
        const before = tops()
        document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "d", ctrlKey: true, bubbles: true }))
        const start = tops()
        for (const glide of document.getAnimations()) glide.finish()
        return { before, start, end: tops() }
      })
      assert.deepEqual(before, [40, 80])
      assert.deepEqual(start, before)
      // The copy of X moves both, and the copy of Y moves Z once more.
      assert.deepEqual(end, [80, 160])
    },
    `<!doctype html><style>body{margin:0}p{margin:0;height:40px}</style><body><p id="x">X</p><section id="inner"><p id="y">Y</p><p id="z">Z</p></section></body>`,
    "no-preference",
  )
})

test("when a glide makes a page scrolled sideways scroll back, the boxes after it still start where they were", async () => {
  await withFrame(
    async ({ read }) => {
      const { before, start, scrolled } = await read(() => {
        const left = () => document.querySelector("#y").getBoundingClientRect().left
        window.tool.select(document.querySelector("#x"))
        scrollTo(90, 0)
        const before = [scrollX, left()]
        document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "d", ctrlKey: true, bubbles: true }))
        return { before, start: left(), scrolled: scrollX }
      })
      assert.deepEqual(before, [90, -90])
      // The wide box glides from 10px instead of 10%, so the page has less to scroll over.
      assert.ok(scrolled < 90)
      assert.equal(start, -90)
    },
    `<!doctype html><style>body{margin:0}p{margin:0;height:40px}</style><body><p id="x">X</p><p style="translate:10%">Wide</p><p id="y">Y</p></body>`,
    "no-preference",
  )
})

// 300 rows of 40px in an 800px high window. The copy moves every row below the first down by one.
const LONG = `<!doctype html><style>body{margin:0}p{margin:0;height:40px}</style><body>${Array.from({ length: 300 }, (_, i) => `<p id="r${i}">Row ${i}</p>`).join("")}</body>`
const copyFirst = () => {
  window.tool.select(document.querySelector("#r0"))
  document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "d", ctrlKey: true, bubbles: true }))
}

test("rows far below the window are in place from the start, unless a box inside them can be seen", async () => {
  await withFrame(
    async ({ read }) => {
      await read(copyFirst)
      const { gliding, near, last } = await read(() => ({
        gliding: document.getAnimations().map((glide) => glide.effect.target.id),
        near: [...document.querySelectorAll("p")]
          .filter((row) => row.getBoundingClientRect().top < innerHeight * 2)
          .every((row) => row.id === "r0" || row.getAnimations().length === 1),
        last: document.querySelector("#r299").getBoundingClientRect().top,
      }))
      assert.ok(near)
      assert.ok(gliding.length < 80, `${gliding.length} glides`)
      for (const id of ["r200", "r210", "r220"]) assert.ok(gliding.includes(id), id)
      assert.ok(!gliding.includes("r230"))
      assert.equal(last, 300 * 40)
    },
    LONG.replace("Row 200", `<b style="position:fixed;top:90px">Pinned</b>`)
      .replace("Row 210", `<b style="position:absolute;top:90px">Placed</b>`)
      .replace("Row 220", `<b style="position:relative;top:-8800px">Sticks out</b>`),
    "no-preference",
  )
})

test("undoing a tall copy halfway through its glide leaves every row it brings back gliding", async () => {
  await withFrame(
    async ({ read }) => {
      const rows = await read(() => {
        const first = document.querySelector("#r0")
        first.style.height = "4000px"
        window.tool.select(first)
        scrollTo(0, 3600)
        document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "d", ctrlKey: true, bubbles: true }))
        for (const glide of document.getAnimations()) glide.currentTime = 60
        window.tool.undo()
        // On the screen now, or on it once the glide lands.
        const seen = (row) => row.getBoundingClientRect().top < innerHeight
        const now = [...document.querySelectorAll("p")].filter((row) => row !== first)
        const moving = new Set(now.filter((row) => row.getAnimations().length))
        const before = now.filter(seen)
        for (const glide of document.getAnimations()) glide.finish()
        return {
          moving: moving.size,
          seen: new Set([...before, ...now.filter(seen)]).size,
          still: [...before, ...now.filter(seen)].filter((row) => !moving.has(row)).length,
        }
      })
      assert.ok(rows.moving < 299)
      assert.ok(rows.seen > 5)
      assert.equal(rows.still, 0)
    },
    LONG,
    "no-preference",
  )
})

test("duplicating again while the rows glide starts every row on the screen where it was", async () => {
  await withFrame(
    async ({ read }) => {
      await read(copyFirst)
      const { before, start } = await read(() => {
        const tops = () => ["r1", "r10", "r19"].map((id) => document.getElementById(id).getBoundingClientRect().top)
        for (const glide of document.getAnimations()) {
          glide.pause()
          glide.currentTime = 60
        }
        const before = tops()
        document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "d", ctrlKey: true, bubbles: true }))
        return { before, start: tops() }
      })
      assert.ok(before[0] > 40 && before[0] < 80)
      start.forEach((top, i) => assert.ok(Math.abs(top - before[i]) < 0.5))
    },
    LONG,
    "no-preference",
  )
})
