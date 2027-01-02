// Edits in a parent with many children, such as a long list: what each one costs, and what the page does between them.
import assert from "node:assert/strict"
import { test } from "vitest"
import { withFrame } from "./frame.mjs"

const list = (count) =>
  `<!doctype html><html><body><ul id="list">${Array.from({ length: count }, (_, i) => `<li id="i${i}">${i}</li>`).join("")}</ul></body></html>`

test("reading and resetting moves in a long list does not copy the list for each move", async () => {
  await withFrame(async ({ read }) => {
    const copied = await read(() => {
      let count = 0
      const arrays = Array.prototype,
        maps = Map.prototype
      const { push } = arrays
      const { set } = maps
      const counting = (run) => {
        count = 0
        arrays.push = function (...items) {
          count += items.length
          return push.apply(this, items)
        }
        maps.set = function (key, value) {
          count++
          return set.call(this, key, value)
        }
        try {
          run()
        } finally {
          arrays.push = push
          maps.set = set
        }
        return count
      }
      const { tool } = window
      for (let i = 0; i < 40; i += 2) {
        tool.select(document.querySelector(`#i${i}`))
        dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", cancelable: true }))
      }
      let moves
      const changes = counting(() => (moves = tool.changes().length))
      return { moves, changes, reset: counting(() => tool.reset()) }
    })
    assert.equal(copied.moves, 20)
    // One move alone used to copy the 1,000 items five times.
    assert.ok(copied.changes < 2000, `changes() copied ${copied.changes}`)
    assert.ok(copied.reset < 1000, `reset() copied ${copied.reset}`)
  }, list(1000))
})

test("moves that share a list still tell what the page changed in it between them", async () => {
  await withFrame(async ({ read, changes, ids }) => {
    const down = (id) =>
      read((id) => {
        window.tool.select(document.querySelector(id))
        dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", cancelable: true }))
      }, id)
    await down("#i0")
    await down("#i2")
    await read(() => {
      const list = document.querySelector("#list")
      document.querySelector("#i3").remove()
      list.prepend(Object.assign(document.createElement("li"), { id: "new" }))
    })
    await down("#i4")
    assert.deepEqual(await ids("li"), ["new", "i1", "i0", "i2", "i5", "i4"])
    assert.deepEqual(
      (await changes()).map((change) => change.target.id),
      ["i0", "i2", "i4"],
    )
    assert.deepEqual(await ids("li"), ["new", "i1", "i0", "i2", "i5", "i4"])
    // The page takes i1 past both moved items: their order is the page's now, and reset leaves it.
    await read(() => document.querySelector("#list").append(document.querySelector("#i1")))
    await read(() => window.tool.reset())
    assert.deepEqual(await ids("li"), ["new", "i0", "i2", "i5", "i4", "i1"])
  }, list(6))
})
