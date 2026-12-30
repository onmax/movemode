// A host can stop the tool and leave the edits showing while people use the page: what the page does then is its own.
import assert from "node:assert/strict"
import { test } from "vitest"
import { A, ABS, C, withFrame } from "./frame.mjs"

const ORDER = "#row > *"

test("an element the page took away stays away, and the other changes are still read", async () => {
  await withFrame(async ({ drag, ids, changes, read }) => {
    await drag(A, { x: C.x + 30, y: C.y })
    await read(() => window.tool.setStyle(document.querySelector("#b"), "color", "red"))
    assert.deepEqual(await ids(ORDER), ["b", "c", "a"])
    await read(() => {
      window.tool.stop()
      document.querySelector("#a").remove()
    })
    assert.deepEqual(
      (await changes()).map((change) => change.target.id),
      ["b"],
    )
    assert.deepEqual(await ids(ORDER), ["b", "c"])
    await read(() => window.tool.published(() => {}))
    assert.deepEqual(await ids(ORDER), ["b", "c"])
    await read(() => window.tool.reset())
    assert.deepEqual(await ids(ORDER), ["b", "c"])
    assert.equal(await read(() => document.querySelector("#b").getAttribute("style")), null)
  })
})

test("reading the changes leaves what the page added and restyled where it is", async () => {
  await withFrame(async ({ drag, ids, changes, read }) => {
    await drag(A, { x: C.x + 30, y: C.y })
    const styles = () =>
      read(() =>
        Array.from(document.querySelectorAll("#b, #c"), (el) => [el.style.color, el.style.height, el.style.display]),
      )
    await read(() => {
      const [b, c] = document.querySelectorAll("#b, #c")
      b.style.height = "50px"
      window.tool.setStyle(b, "color", "red")
      window.tool.select(c)
      dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", cancelable: true }))
      window.tool.stop()
      // The page adds an element after the one that was moved to the end, and opens something with an inline style.
      document.querySelector("#row").append(Object.assign(document.createElement("div"), { id: "d" }))
      b.style.height = "90px"
    })
    const used = await styles()
    assert.deepEqual(used, [
      ["red", "90px", ""],
      ["", "", "none"],
    ])
    assert.equal((await changes()).length, 3)
    assert.deepEqual(await ids(ORDER), ["b", "c", "a", "d"])
    assert.deepEqual(await styles(), used)

    // Undo and reset take back the reviewer's property and leave the page's.
    await read(() => window.tool.reset())
    assert.deepEqual(await ids(ORDER), ["a", "b", "c", "d"])
    assert.deepEqual(await styles(), [
      ["", "90px", ""],
      ["", "", ""],
    ])
  })
})

test("published() with a plain function has the edits back when it returns", async () => {
  await withFrame(async ({ drag, read }) => {
    await drag(A, { x: C.x + 30, y: C.y })
    const row = `Array.from(document.querySelectorAll("#row > *"), (el) => el.id).join("")`
    assert.deepEqual(await read(`[window.tool.published(() => ${row}), ${row}]`), ["abc", "bca"])
    assert.deepEqual(
      await read(
        `(() => { try { window.tool.published(() => { throw new Error("no") }) } catch { return ${row} } })()`,
      ),
      "bca",
    )
  })
})

test("reset() while the page shows as published leaves it published", async () => {
  await withFrame(async ({ page, ids, changes, read }) => {
    await read(() => {
      const b = document.querySelector("#b")
      b.style.height = "50px"
      window.tool.select(b)
    })
    await page.mouse.click(A.x, A.y)
    await read(() => {
      window.tool.select(document.querySelector("#b"))
      dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", cancelable: true }))
      window.shown = window.tool.published(() => new Promise((resolve) => (window.finish = resolve)))
      window.tool.reset()
      window.finish()
      return window.shown
    })
    assert.equal(await read(() => document.querySelector("#b").getAttribute("style")), "height: 50px;")
    assert.deepEqual(await ids(ORDER), ["a", "b", "c"])
    assert.deepEqual(await changes(), [])
  })
})

test("reverting a style leaves a moved sibling before the page's new child", async () => {
  await withFrame(async ({ drag, read, ids }) => {
    await drag(A, { x: C.x + 30, y: C.y })
    await read(() => {
      const b = document.querySelector("#b")
      window.tool.setStyle(b, "color", "red")
      window.tool.stop()
      document.querySelector("#row").insertAdjacentHTML("beforeend", '<div id="d"></div>')
      window.tool.revert(b)
    })
    assert.deepEqual(await ids(ORDER), ["b", "c", "a", "d"])
  })
})

test("overlapping screenshots share the published page and changes still measures the edits", async () => {
  await withFrame(async ({ read }) => {
    assert.deepEqual(
      await read(async () => {
        const b = document.querySelector("#b")
        const tool = window.tool
        tool.setStyle(b, "color", "red")
        let finish
        const first = tool.published(() => new Promise((resolve) => (finish = resolve)))
        const second = tool.published(async () => {
          const count = tool.changes().length
          finish()
          await first
          return [count, b.style.color]
        })
        return [await second, b.style.color]
      }),
      [[1, ""], "red"],
    )
  })
})

test("a screenshot leaves live removals and unrelated styles alone", async () => {
  await withFrame(async ({ drag, read, ids }) => {
    await drag(A, { x: C.x + 30, y: C.y })
    assert.deepEqual(
      await read(async () => {
        const b = document.querySelector("#b")
        window.tool.setStyle(b, "color", "red")
        await window.tool.published(async () => {
          await Promise.resolve()
          document.querySelector("#a").remove()
          b.style.height = "90px"
        })
        return [b.style.color, b.style.height]
      }),
      ["red", "90px"],
    )
    assert.deepEqual(await ids(ORDER), ["b", "c"])
  })
})

test("reverting an earlier move restores its anchor before replaying the later move", async () => {
  await withFrame(async ({ drag, read, ids }) => {
    await drag(A, { x: C.x + 30, y: C.y })
    await drag(A, { x: C.x + 30, y: C.y })
    assert.deepEqual(await ids(ORDER), ["c", "a", "b"])
    await read(() => window.tool.revert(document.querySelector("#a")))
    assert.deepEqual(await ids(ORDER), ["a", "c", "b"])
    await read(() => window.tool.reset())
    assert.deepEqual(await ids(ORDER), ["a", "b", "c"])
  })
})

test("reading a move after the page removes the original parent keeps the element connected", async () => {
  await withFrame(async ({ drag, read, changes }) => {
    await drag(A, { x: 160, y: 119 })
    await read(() => document.querySelector("#row").remove())
    await changes()
    assert.equal(await read(() => document.querySelector("#a")?.parentElement.id), "col")
  })
})

test("a retained move measures and resets against the order before the reverted move", async () => {
  await withFrame(async ({ drag, read, ids, page }) => {
    await drag(A, { x: C.x + 30, y: C.y })
    await read(() => window.tool.select(document.querySelector("#c")))
    await page.keyboard.press("ArrowLeft")
    assert.deepEqual(await ids(ORDER), ["c", "b", "a"])
    await read(() => window.tool.revert(document.querySelector("#a")))
    assert.deepEqual(await ids(ORDER), ["a", "c", "b"])
    assert.deepEqual(
      await read(() => window.tool.published(() => Array.from(document.querySelector("#row").children, (el) => el.id))),
      ["a", "b", "c"],
    )
    await read(() => window.tool.reset())
    assert.deepEqual(await ids(ORDER), ["a", "b", "c"])
  })
})

test("reset uses the next surviving sibling when the original anchor disappears", async () => {
  await withFrame(async ({ drag, read, ids }) => {
    await drag(A, { x: C.x + 30, y: C.y })
    await read(() => {
      document.querySelector("#b").remove()
      window.tool.reset()
    })
    assert.deepEqual(await ids(ORDER), ["a", "c"])
  })
})

test("a screenshot does not return an element to a removed destination", async () => {
  await withFrame(async ({ drag, read, ids }) => {
    await drag(A, { x: 160, y: 119 })
    await read(() => window.tool.published(() => document.querySelector("#col").remove()))
    assert.deepEqual(await ids(ORDER), ["a", "b", "c"])
  })
})

test("the page can replace a reviewed property before or during a screenshot", async () => {
  await withFrame(async ({ read, changes }) => {
    await read(() => {
      const b = document.querySelector("#b")
      const c = document.querySelector("#c")
      window.tool.setStyle(b, "color", "red")
      window.tool.setStyle(b, "color", "purple")
      window.tool.setStyle(c, "color", "red")
      window.tool.stop()
      b.style.color = "red"
      window.tool.published(() => {
        c.style.setProperty("color", "green", "important")
      })
    })
    assert.deepEqual(await changes(), [])
    await read(() => window.tool.reset())
    assert.deepEqual(await read(() => Array.from(document.querySelectorAll("#b, #c"), (el) => el.style.color)), [
      "red",
      "green",
    ])
  })
})

test("a screenshot restores a move before the next surviving sibling", async () => {
  await withFrame(async ({ drag, read, ids }) => {
    await drag(C, { x: A.x - 30, y: A.y })
    assert.deepEqual(await ids(ORDER), ["c", "a", "b"])
    await read(() => window.tool.published(() => document.querySelector("#a").remove()))
    assert.deepEqual(await ids(ORDER), ["c", "b"])
    await read(() => window.tool.undo())
    assert.deepEqual(await ids(ORDER), ["b", "c"])
    await read(() => window.tool.redo())
    assert.deepEqual(await ids(ORDER), ["c", "b"])
  })
})

test("a page translation and a restored element supersede shifts and deletions", async () => {
  await withFrame(async ({ read, changes, page }) => {
    await page.mouse.click(ABS.x, ABS.y)
    await page.keyboard.press("ArrowRight")
    await read(() => window.tool.select(document.querySelector("#b")))
    await page.keyboard.press("Backspace")
    assert.equal((await changes()).length, 2)
    await read(() => {
      window.tool.stop()
      document.querySelector("#abs").style.translate = "40px"
      document.querySelector("#b").style.display = "block"
    })
    assert.deepEqual(await changes(), [])
    await read(() => {
      window.tool.start()
      window.tool.select(document.querySelector("#abs"))
    })
    await page.keyboard.press("ArrowRight")
    assert.equal((await changes())[0].shift.dx, 1)
    assert.equal(await read(() => parseFloat(document.querySelector("#abs").style.translate)), 41)
    await read(() => window.tool.reset())
    assert.equal(await read(() => document.querySelector("#abs").style.translate), "40px")
    assert.equal(await read(() => document.querySelector("#b").style.display), "block")
  })
})

test("a new reviewer color survives a read after the page replaced an older edit", async () => {
  await withFrame(async ({ read, changes }) => {
    await read(() => {
      const a = document.querySelector("#a")
      window.tool.setStyle(a, "color", "red")
      window.tool.stop()
      a.style.color = "blue"
      window.tool.start()
      window.tool.setStyle(a, "color", "green")
    })
    assert.equal((await changes()).length, 1)
    assert.equal(await read(() => document.querySelector("#a").style.color), "green")
    await read(() => window.tool.reset())
    assert.equal(await read(() => document.querySelector("#a").style.color), "blue")
  })
})

test("an explicit reviewer translation can replace a nudge and reset with it", async () => {
  await withFrame(async ({ read, changes, page }) => {
    await page.mouse.click(ABS.x, ABS.y)
    await page.keyboard.press("ArrowRight")
    assert.equal((await changes())[0].shift.dx, 1)
    await read(() => window.tool.setStyle(document.querySelector("#abs"), "translate", "40px"))
    assert.equal((await changes()).length, 1)
    assert.equal(await read(() => document.querySelector("#abs").style.translate), "40px")
    await read(() => window.tool.reset())
    assert.equal(await read(() => document.querySelector("#abs").style.translate), "")
  })
})

test("a page reparenting during a screenshot supersedes the move through reset", async () => {
  await withFrame(async ({ drag, read, changes }) => {
    await drag(A, { x: 160, y: 119 })
    await read(() => window.tool.published(() => document.body.append(document.querySelector("#a"))))
    assert.deepEqual(await changes(), [])
    await read(() => window.tool.reset())
    assert.equal(await read(() => document.querySelector("#a").parentElement.tagName), "BODY")
  })
})

test.each(["stopped", "published"])("a page reorder while %s supersedes a move within the row", async (when) => {
  await withFrame(async ({ drag, read, ids, changes }) => {
    await drag(A, { x: C.x + 30, y: C.y })
    assert.deepEqual(await ids(ORDER), ["b", "c", "a"])
    await read((when) => {
      const reorder = () => document.querySelector("#c").before(document.querySelector("#a"))
      if (when === "published") window.tool.published(reorder)
      else {
        window.tool.stop()
        reorder()
      }
    }, when)
    assert.deepEqual(await changes(), [])
    await read(() => window.tool.reset())
    assert.deepEqual(await ids(ORDER), ["b", "a", "c"])
  })
})

test("a group nudge starts from the translation the page supplied", async () => {
  await withFrame(async ({ page, read }) => {
    await page.mouse.click(A.x, A.y)
    await page.keyboard.down("Shift")
    await page.mouse.click(C.x, C.y)
    await page.keyboard.up("Shift")
    await page.keyboard.press("ArrowRight")
    await read(() => {
      document.querySelector("#a").style.translate = "40px"
    })
    await page.keyboard.press("ArrowRight")
    assert.equal(await read(() => parseFloat(document.querySelector("#a").style.translate)), 41)
  })
})

test("redo does not reclaim a move the page made after undo", async () => {
  await withFrame(async ({ drag, read, ids }) => {
    await drag(A, { x: C.x + 30, y: C.y })
    await read(() => {
      window.tool.undo()
      document.querySelector("#row").append(document.querySelector("#a"))
      window.tool.redo()
      window.tool.reset()
    })
    assert.deepEqual(await ids(ORDER), ["b", "c", "a"])
  })
})

test("a sibling move does not revive a move superseded by the page", async () => {
  await withFrame(async ({ drag, read, changes, ids }) => {
    await drag(A, { x: C.x + 30, y: C.y })
    await read(() => document.querySelector("#c").before(document.querySelector("#a")))
    await drag(C, { x: A.x - 30, y: A.y })
    assert.deepEqual(await ids(ORDER), ["c", "b", "a"])
    assert.deepEqual(
      (await changes()).map((entry) => entry.target.id),
      ["c"],
    )
  })
})

test("undoing a superseded color keeps the newer color available for redo", async () => {
  await withFrame(async ({ read }) => {
    const colors = await read(() => {
      const a = document.querySelector("#a")
      window.tool.setStyle(a, "color", "red")
      a.style.color = "blue"
      window.tool.setStyle(a, "color", "green")
      window.tool.undo()
      window.tool.undo()
      window.tool.redo()
      const first = a.style.color
      window.tool.redo()
      return [first, a.style.color]
    })
    assert.deepEqual(colors, ["blue", "green"])
  })
})

test("redo restores a move before a sibling the page appended", async () => {
  await withFrame(async ({ drag, read, ids }) => {
    await drag(A, { x: C.x + 30, y: C.y })
    await read(() => {
      window.tool.stop()
      document.querySelector("#row").insertAdjacentHTML("beforeend", '<div id="d"></div>')
      window.tool.start()
      window.tool.undo()
    })
    assert.deepEqual(await ids(ORDER), ["a", "b", "c", "d"])
    await read(() => window.tool.redo())
    assert.deepEqual(await ids(ORDER), ["b", "c", "a", "d"])
  })
})

test("reset keeps the source anchor added during a published read", async () => {
  await withFrame(async ({ drag, read, ids }) => {
    await drag(C, { x: A.x - 30, y: A.y })
    await read(() => {
      window.tool.published(() => {
        document.querySelector("#row").insertAdjacentHTML("beforeend", '<div id="d"></div>')
      })
      window.tool.reset()
    })
    assert.deepEqual(await ids(ORDER), ["a", "b", "c", "d"])
  })
})
