import assert from "node:assert/strict"
import { formatMoveChange, MoveChangeSchema } from "movemode/change"
import * as v from "valibot"
import { test } from "vitest"
import { P1, withFrame } from "./frame.mjs"

// One paragraph that already holds bold, a link and code.
const RICH = `<!doctype html><html><head><style>body{margin:0;font:16px/24px sans-serif}p{margin:20px;width:600px}</style></head><body>
<p id="t">Ship faster with <strong>less</strong> <a href="/docs">reading</a> and <code>pnpm</code></p>
</body></html>`
const BEFORE = `<p id="t">Ship faster with <strong>less</strong> <a href="/docs">reading</a> and <code>pnpm</code></p>`
const T = { x: 30, y: 32 }

async function editing(run, setup) {
  await withFrame(async (frame) => {
    const { page, read } = frame
    const html = () => read(() => document.querySelector("#t").outerHTML)
    const select = (word) =>
      read((word) => {
        const walker = document.createTreeWalker(document.querySelector("#t"), NodeFilter.SHOW_TEXT)
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          const at = node.data.indexOf(word)
          if (at < 0) continue
          const range = document.createRange()
          range.setStart(node, at)
          range.setEnd(node, at + word.length)
          getSelection().removeAllRanges()
          getSelection().addRange(range)
          return new Promise((resolve) => setTimeout(resolve, 20))
        }
        throw new Error(`No "${word}" in #t`)
      }, word)
    const pressed = () =>
      read(() =>
        Object.fromEntries(
          Array.from(document.querySelector("my-review").shadowRoot.querySelectorAll(".mv-format button"), (b) => [
            b.dataset.mark,
            b.getAttribute("aria-pressed"),
          ]),
        ),
      )
    const press = async (mark) => {
      const box = await read(
        (mark) =>
          document
            .querySelector("my-review")
            .shadowRoot.querySelector(`.mv-format [data-mark="${mark}"]`)
            .getBoundingClientRect()
            .toJSON(),
        mark,
      )
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
    }
    await setup?.(frame)
    await page.mouse.click(T.x, T.y)
    await page.keyboard.press("Enter")
    assert.equal(await read(() => document.querySelector("#t").getAttribute("contenteditable")), "plaintext-only")
    await run({ ...frame, html, select, pressed, press })
  }, RICH)
}

const inner = (html) => html.replace(/^<p id="t"(?: contenteditable="plaintext-only")?>|<\/p>$/g, "")

test("each shortcut marks the selected word and a second press takes the mark off", async () => {
  await editing(async ({ page, html, select }) => {
    for (const [key, tag] of [
      ["Control+b", "strong"],
      ["Control+i", "em"],
      ["Control+u", "u"],
      ["Control+Shift+X", "s"],
    ]) {
      await select("faster")
      await page.keyboard.press(key)
      assert.equal(inner(await html()), inner(BEFORE).replace("faster", `<${tag}>faster</${tag}>`), key)
      await page.keyboard.press(key)
      assert.equal(inner(await html()), inner(BEFORE), key)
    }

    // A link asks for its address in the strip, and an empty address takes the link off.
    await select("faster")
    await page.keyboard.press("Control+k")
    await page.keyboard.type("https://example.test/")
    await page.keyboard.press("Enter")
    assert.equal(inner(await html()), inner(BEFORE).replace("faster", '<a href="https://example.test/">faster</a>'))
    await page.keyboard.press("Control+k")
    await page.keyboard.press("Backspace")
    await page.keyboard.press("Enter")
    assert.equal(inner(await html()), inner(BEFORE))
  })
})

test("the strip's buttons do the same and show what the selection has", async () => {
  await editing(async ({ page, html, select, pressed, press }) => {
    await select("faster")
    assert.deepEqual(await pressed(), { strong: "false", em: "false", u: "false", s: "false", a: "false" })
    await press("strong")
    await press("em")
    assert.equal(inner(await html()), inner(BEFORE).replace("faster", "<strong><em>faster</em></strong>"))
    assert.deepEqual(await pressed(), { strong: "true", em: "true", u: "false", s: "false", a: "false" })
    await select("less")
    assert.deepEqual(await pressed(), { strong: "true", em: "false", u: "false", s: "false", a: "false" })
    await select("reading")
    assert.equal((await pressed()).a, "true")

    await select("Ship")
    await press("a")
    await page.keyboard.type("/ship")
    await page.keyboard.press("Enter")
    await press("u")
    await press("s")
    assert.deepEqual(await pressed(), { strong: "false", em: "false", u: "true", s: "true", a: "true" })
    await press("strong")
    await press("strong")
    await page.keyboard.press("Enter")
    assert.equal(
      await html(),
      BEFORE.replace("Ship faster", '<a href="/ship"><u><s>Ship</s></u></a> <strong><em>faster</em></strong>'),
    )
  })
})

test("an edit keeps the markup it didn't touch and records the formatting as Markdown", async () => {
  await editing(async ({ page, html, select, changes }) => {
    await select("faster")
    await page.keyboard.press("Control+b")
    await select("Ship")
    await page.keyboard.type("Send")
    await page.keyboard.press("Enter")
    assert.equal(await html(), BEFORE.replace("Ship faster", "Send <strong>faster</strong>"))

    const [change] = await changes()
    assert.ok(v.safeParse(MoveChangeSchema, change).success)
    assert.deepEqual(change.text, {
      from: "Ship faster with less reading and pnpm",
      to: "Send faster with less reading and pnpm",
    })
    assert.deepEqual(change.format, {
      from: "Ship faster with **less** [reading](/docs) and `pnpm`",
      to: "Send **faster** with **less** [reading](/docs) and `pnpm`",
    })
    assert.deepEqual(formatMoveChange(change).split("\n").slice(1, 3), [
      'Text: "Ship faster with less reading and pnpm" → "Send faster with less reading and pnpm"',
      'Formatting: "Ship faster with **less** [reading](/docs) and `pnpm`" → "Send **faster** with **less** [reading](/docs) and `pnpm`"',
    ])
  })
})

test("a paste brings in words without their formatting, and Shift Enter breaks the line", async () => {
  await editing(async ({ page, html, select, read }) => {
    await select("faster")
    await read(() => {
      const data = new DataTransfer()
      data.setData("text/html", "<b style='color:red'>much</b> <i>faster</i>")
      data.setData("text/plain", "much\nfaster")
      document
        .querySelector("#t")
        .dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }))
    })
    await page.keyboard.press("Shift+Enter")
    await page.keyboard.press("Enter")
    assert.equal(await html(), BEFORE.replace("Ship faster with", "Ship much faster<br> with"))
  })
})

test("Escape puts back the exact markup, and so do undo, redo and reset after an edit", async () => {
  await editing(async ({ page, html, select, changes, read }) => {
    await select("faster")
    await page.keyboard.press("Control+b")
    await select("less")
    await page.keyboard.type("more")
    await page.keyboard.press("Escape")
    assert.equal(await html(), BEFORE)
    assert.deepEqual(await changes(), [])

    await page.keyboard.press("Enter")
    await select("faster")
    await page.keyboard.press("Control+i")
    await select("less")
    await page.keyboard.press("Control+b")
    await page.keyboard.press("Enter")
    const after = BEFORE.replace("faster", "<em>faster</em>").replace("<strong>less</strong>", "less")
    assert.equal(await html(), after)
    assert.equal((await changes()).length, 1)
    assert.equal(await html(), after)
    await read(() => window.tool.undo())
    assert.equal(await html(), BEFORE)
    await read(() => window.tool.redo())
    assert.equal(await html(), after)
    assert.equal(await read(() => window.tool.published(async () => document.querySelector("#t").outerHTML)), BEFORE)
    assert.equal(await html(), after)
    await read(() => window.tool.reset())
    assert.equal(await html(), BEFORE)
  })
})

test("the page's own handlers see none of the editing", async () => {
  await editing(async ({ page, html, select, read }) => {
    await read(() => {
      window.seen = []
      const note = (e) => window.seen.push(`${e.currentTarget.nodeName ?? "window"} ${e.type}`)
      for (const type of ["keydown", "keypress", "keyup", "beforeinput", "input", "click"]) {
        window.addEventListener(type, note)
        document.addEventListener(type, note)
        document.querySelector("#t").addEventListener(type, note)
      }
    })
    await select("Ship")
    await page.keyboard.type("Send")
    await page.keyboard.press("Control+b")
    await page.mouse.click(T.x + 60, T.y)
    await page.keyboard.press("Enter")
    assert.equal(await html(), BEFORE.replace("Ship", "Send"))
    assert.deepEqual(await read(() => window.seen.filter((it) => !it.endsWith("keyup"))), [])
  })
})

test("an edit of words alone is recorded and printed as before", async () => {
  await withFrame(async ({ page, changes, read }) => {
    await page.mouse.dblclick(P1.x, P1.y)
    await page.keyboard.press("ControlOrMeta+A")
    await page.keyboard.type("First")
    await page.keyboard.press("Enter")
    assert.equal(await read(() => document.querySelector("#p1").outerHTML), '<p id="p1">First</p>')
    const [change] = await changes()
    assert.equal("format" in change, false)
    assert.equal(
      formatMoveChange(change),
      'Element: p "One" `#p1`\nText: "One" → "First"\nBox: 300×30 at 10,90 → 300×30 at 10,90 (page px, 900px wide viewport)',
    )
  })
})

test("a double-click into the words draws one outline round them, and the page keeps its focus ring after", async () => {
  await withFrame(async ({ page, read }) => {
    const ring = () => read(() => getComputedStyle(document.querySelector("#p1")).outlineStyle)
    await page.mouse.dblclick(P1.x, P1.y)
    assert.equal(await read(() => document.activeElement?.id), "p1")
    assert.equal(await ring(), "none")
    await page.frameLocator("iframe").locator("my-review .mv-editing").first().waitFor({ state: "attached" })
    assert.equal(
      await read(() => document.querySelector("my-review").shadowRoot.querySelectorAll(".mv-editing").length),
      1,
    )
    await page.keyboard.press("Escape")
    assert.equal(await read(() => document.adoptedStyleSheets.length), 0)
    await read(() => {
      const p = document.querySelector("#p1")
      p.contentEditable = "true"
      p.focus()
    })
    assert.equal(await ring(), "auto")
  })
})

test("while the words are edited the card keeps its bar, with the edit button pressed, clear of them and of the strip", async () => {
  await editing(async ({ page, read }) => {
    const shown = () =>
      read(async () => {
        await new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)))
        const root = document.querySelector("my-review").shadowRoot
        const box = (el) => el.getBoundingClientRect().toJSON()
        const bar = root.querySelector(".mv-bar")
        return {
          bar: bar.hidden ? null : box(bar),
          card: box(root.querySelector(".mv-card")),
          strip: root.querySelector(".mv-format") && box(root.querySelector(".mv-format")),
          words: box(document.querySelector("#t")),
          pressed: root.querySelector("[data-do=text]").getAttribute("aria-pressed"),
          editing: document.querySelector("#t").hasAttribute("contenteditable"),
        }
      })
    const covers = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
    const click = async (act) => {
      const r = await read(
        (act) =>
          document
            .querySelector("my-review")
            .shadowRoot.querySelector(`.mv-bar [data-do=${act}]`)
            .getBoundingClientRect()
            .toJSON(),
        act,
      )
      await page.mouse.click(r.x + r.width / 2, r.y + r.height / 2)
    }
    // Folded, and with the style panel opened from the bar, which leaves the editing on.
    for (const open of [false, true]) {
      if (open) await click("style")
      const now = await shown()
      assert.equal(now.editing, true)
      assert.ok(now.bar && now.bar.width > 0, JSON.stringify(now))
      assert.equal(now.pressed, "true")
      assert.ok(!covers(now.card, now.words) && !covers(now.card, now.strip), JSON.stringify(now))
    }
    // The edit button ends the editing.
    await click("text")
    const after = await shown()
    assert.equal(after.editing, false)
    assert.equal(after.pressed, "false")
  })
})

test("a link takes web, mail, phone, fragment and relative addresses, and refuses a script", async () => {
  await editing(async ({ page, html, select }) => {
    await select("faster")
    await page.keyboard.press("Control+k")
    await page.keyboard.type("java\tscript:alert(1)")
    await page.keyboard.press("Enter")
    assert.equal(inner(await html()), inner(BEFORE))
    for (const href of ["mailto:a@b.test", "tel:+34123", "#top", "/docs/x:y", "next.html"]) {
      await select("faster")
      await page.keyboard.press("Control+k")
      await page.keyboard.type(href)
      await page.keyboard.press("Enter")
      assert.equal(inner(await html()), inner(BEFORE).replace("faster", `<a href="${href}">faster</a>`), href)
      await page.keyboard.press("Control+z")
    }
  })
})

const linkRecord = async (changes) => {
  const entry = (await changes()).find((change) => change.style)
  assert.ok(entry, "the link's style is in the record")
  return entry
}

test("styling a link after its paragraph's words were edited records the link on the page, not a copy", async () => {
  await editing(async ({ page, read, select, changes }) => {
    await read(() => {
      window.link = document.querySelector("#t a")
    })
    await select("Ship")
    await page.keyboard.type("Sail")
    await page.keyboard.press("Enter")
    assert.equal(await read(() => document.querySelector("#t a") === window.link), true, "the link is the page's own")
    await read(() => window.tool.setStyle(window.link, "color", "red"))
    const entry = await linkRecord(changes)
    assert.equal(entry.target.selector, "#t > a")
    assert.deepEqual(entry.style, [{ prop: "color", from: "#0000ee", to: "#ff0000" }])
    assert.ok(entry.box.before.w > 0 && entry.box.before.h > 0, "the link had a box on the published page")
  })
})

test("words edited after a link was styled keep the link on the page, through undo and redo", async () => {
  await editing(
    async ({ page, read, select, changes }) => {
      await select("Ship")
      await page.keyboard.type("Sail")
      await page.keyboard.press("Enter")
      const entry = await linkRecord(changes)
      assert.ok(entry.box.after.w > 0 && entry.box.after.h > 0, "the styled link still has a box")
      assert.deepEqual(entry.style, [{ prop: "color", from: "#0000ee", to: "#ff0000" }])
      const attached = () => read(() => window.link.isConnected && document.querySelector("#t a") === window.link)
      assert.equal(await attached(), true)
      await read(() => window.tool.undo())
      assert.equal(await attached(), true, "undo")
      assert.equal(await read(() => document.querySelector("#t").textContent.startsWith("Ship faster")), true)
      await read(() => window.tool.redo())
      assert.equal(await attached(), true, "redo")
      assert.equal(await read(() => document.querySelector("#t").textContent.startsWith("Sail faster")), true)
      await read(() => window.tool.reset())
      assert.equal(await attached(), true, "reset")
      assert.equal(await read(() => document.querySelector("#t").outerHTML), BEFORE.replace(/^<p id="t"/, '<p id="t"'))
    },
    async ({ read }) => {
      await read(() => {
        window.link = document.querySelector("#t a")
        window.tool.setStyle(window.link, "color", "red")
      })
    },
  )
})

test("a screenshot preserves live additions and removals alongside edited words", async () => {
  await editing(async ({ page, select, read, html }) => {
    await select("faster")
    await page.keyboard.type("sooner")
    await page.keyboard.press("Enter")
    await read(() =>
      window.tool.published(async () => {
        const t = document.querySelector("#t")
        t.querySelector("code").remove()
        t.insertAdjacentHTML("beforeend", "<span>live</span>")
      }),
    )
    assert.equal(await html(), BEFORE.replace("faster", "sooner").replace("<code>pnpm</code>", "<span>live</span>"))
  })
})

test("reset leaves replacement page text alone after formatting", async () => {
  await editing(async ({ page, select, read, html, changes }) => {
    await select("Ship faster with ")
    await page.keyboard.press("Control+b")
    await page.keyboard.press("Enter")
    assert.match(await html(), /<strong>Ship/)
    await read(() => {
      window.tool.stop()
      document.querySelector("#t").textContent = "Replacement"
    })
    assert.deepEqual(await changes(), [])
    await read(() => window.tool.reset())
    assert.equal(await html(), '<p id="t">Replacement</p>')
  })
})

test("undoing a mark preserves words the page updated inside it", async () => {
  await editing(async ({ page, select, read, html, changes }) => {
    await select("faster")
    await page.keyboard.press("Control+b")
    await page.keyboard.press("Enter")
    await read(() => {
      window.tool.stop()
      document.querySelector("#t strong").firstChild.data = "sooner"
    })
    await changes()
    assert.equal(await html(), BEFORE.replace("faster", "<strong>sooner</strong>"))
    await read(() => window.tool.reset())
    assert.equal(await html(), BEFORE.replace("faster", "sooner"))
  })
})

test("reset joins formatted pieces before undoing an earlier text edit", async () => {
  await editing(async ({ page, select, read, html }) => {
    await select("faster")
    await page.keyboard.type("sooner")
    await page.keyboard.press("Enter")
    await page.keyboard.press("Enter")
    await select("sooner")
    await page.keyboard.press("Control+b")
    await page.keyboard.press("Enter")
    assert.equal(await html(), BEFORE.replace("faster", "<strong>sooner</strong>"))
    assert.equal(await read(() => window.tool.published(() => document.querySelector("#t").outerHTML)), BEFORE)
    await read(() => window.tool.reset())
    assert.equal(await html(), BEFORE)
  })
})

test("reset unwraps a mark whose contents the page replaced", async () => {
  await editing(async ({ page, select, read, html, changes }) => {
    await select("faster")
    await page.keyboard.press("Control+b")
    await page.keyboard.press("Enter")
    await read(() => {
      window.tool.stop()
      document.querySelector("#t strong").textContent = "sooner"
    })
    assert.equal((await changes()).length, 1)
    await read(() => window.tool.reset())
    assert.equal(await html(), BEFORE.replace("faster", "sooner"))
  })
})

for (const during of ["redo", "published", "in-place redo", "in-place published"]) {
  test(`${during} skips split fragments after the page replaces the paragraph`, async () => {
    await editing(async ({ page, select, read, html }) => {
      await select("faster")
      await page.keyboard.press("Control+b")
      await page.keyboard.press("Enter")
      assert.match(await html(), /<strong>faster/)
      await read((mode) => {
        const replace = () => {
          const paragraph = document.querySelector("#t")
          if (mode.startsWith("in-place")) paragraph.firstChild.data = "Replacement"
          else paragraph.textContent = "Replacement"
        }
        if (mode.endsWith("published")) window.tool.published(replace)
        else {
          window.tool.undo()
          replace()
          window.tool.redo()
        }
      }, during)
      assert.equal(
        await html(),
        during.startsWith("in-place")
          ? BEFORE.replace("Ship faster with ", "Replacement")
          : '<p id="t">Replacement</p>',
      )
    })
  })
}

test("reset unwraps children the page appended inside a mark", async () => {
  await editing(async ({ page, select, read, html, changes }) => {
    await select("faster")
    await page.keyboard.press("Control+b")
    await page.keyboard.press("Enter")
    await read(() => document.querySelector("#t strong").insertAdjacentHTML("beforeend", "<span>live</span>"))
    await changes()
    await read(() => window.tool.reset())
    assert.equal(await html(), BEFORE.replace("faster", "faster<span>live</span>"))
  })
})

test("reset preserves live words after typing and formatting in one edit", async () => {
  await editing(async ({ page, select, read, html }) => {
    await select("faster")
    await page.keyboard.type("sooner")
    await select("sooner")
    await page.keyboard.press("Control+b")
    await page.keyboard.press("Enter")
    await read(() => {
      document.querySelector("#t strong").firstChild.data = "today"
      window.tool.reset()
    })
    assert.equal(await html(), BEFORE.replace("faster", "today"))
  })
})

test("restoring a split keeps the page's new sibling after the whole sentence", async () => {
  await editing(async ({ page, select, read, html }) => {
    await select("faster")
    await page.keyboard.press("Control+b")
    await page.keyboard.press("Enter")
    await read(() =>
      window.tool.published(() => {
        document.querySelector("#t").firstChild.after("today")
      }),
    )
    assert.equal(await html(), BEFORE.replace("Ship faster with ", "Ship <strong>faster</strong> with today"))
  })
})

for (const mode of ["redo", "published"]) {
  test(`${mode} skips a stale suffix after formatting the first word`, async () => {
    await editing(async ({ page, select, read, html }) => {
      await select("Ship")
      await page.keyboard.press("Control+b")
      await page.keyboard.press("Enter")
      await read((mode) => {
        const replace = () => {
          document.querySelector("#t").firstChild.data = "Replacement"
        }
        if (mode === "published") window.tool.published(replace)
        else {
          window.tool.undo()
          replace()
          window.tool.redo()
        }
      }, mode)
      assert.equal(await html(), BEFORE.replace("Ship faster with ", "Replacement"))
    })
  })
}

test("reset joins a split even when the page replaced another formatted branch", async () => {
  await editing(async ({ page, select, read, html }) => {
    for (const word of ["faster", "reading"]) {
      await select(word)
      await page.keyboard.press("Control+b")
    }
    await page.keyboard.press("Enter")
    await read(() => {
      document.querySelector("#t a").textContent = "live"
      window.tool.reset()
    })
    assert.equal(await html(), BEFORE.replace("reading", "live"))
  })
})

test("joining a split leaves a live sibling before the next word", async () => {
  await editing(async ({ page, select, read, html }) => {
    await select("faster")
    await page.keyboard.press("Control+b")
    await page.keyboard.press("Enter")
    await read(() => {
      document.querySelectorAll("#t strong")[1].insertAdjacentHTML("beforebegin", "<span>live</span>")
      window.tool.reset()
    })
    assert.equal(await html(), BEFORE.replace("<strong>", "<span>live</span><strong>"))
  })
})

test("reset leaves a live sibling between formatted pieces", async () => {
  await editing(async ({ page, select, read, html }) => {
    await select("faster")
    await page.keyboard.press("Control+b")
    await page.keyboard.press("Enter")
    await read(() => {
      document.querySelector("#t strong").insertAdjacentHTML("beforebegin", "<span>live</span>")
      window.tool.reset()
    })
    assert.equal(await html(), BEFORE.replace("faster", "<span>live</span>faster"))
  })
})

test("reset keeps the page's order of existing siblings after a split", async () => {
  await editing(async ({ page, select, read, html }) => {
    await select("faster")
    await page.keyboard.press("Control+b")
    await page.keyboard.press("Enter")
    await read(() => {
      document.querySelector("#t a").before(document.querySelector("#t code"))
      window.tool.reset()
    })
    assert.equal(await html(), BEFORE.replace("<code>pnpm</code>", "").replace("<a ", "<code>pnpm</code><a "))
  })
})

test("redo skips newer edits after the page takes over the same text", async () => {
  await editing(async ({ page, select, read, html }) => {
    await select("faster")
    await page.keyboard.type("sooner")
    await page.keyboard.press("Enter")
    await page.keyboard.press("Enter")
    await select("sooner")
    await page.keyboard.type("today")
    await page.keyboard.press("Enter")
    await read(() => {
      window.tool.undo()
      window.tool.undo()
      document.querySelector("#t").firstChild.data = "Ship sooner with "
      window.tool.redo()
      window.tool.redo()
    })
    assert.equal(await html(), BEFORE.replace("faster", "sooner"))
  })
})

test("the format buttons read the same words as a full intersectsNode scan, for any selection", async () => {
  const nested = (frame) =>
    frame.read(() => {
      const el = document.querySelector("#t")
      el.innerHTML =
        "<!--a-->one <b>two <i>three<br><u>four</u></i></b><br><!--b--> five <b></b><i><!--c--></i><a href='/x'><b>six</b> seven<s> eight <b><i>nine</i></b></s></a><br>"
      el.querySelector("u").before("")
      el.querySelector("u").append("", "ten")
      el.querySelector("s").prepend("")
      el.append("", document.createElement("b"))
    })
  await editing(async ({ read }) => {
    const { ranges, wrong } = await read(() => {
      const el = document.querySelector("#t")
      const nodes = [el]
      const walker = document.createTreeWalker(el)
      while (walker.nextNode()) nodes.push(walker.currentNode)
      let seed = 10
      const random = (below) => (seed = (seed * 48271) % 2147483647) % below
      const point = () => {
        const node = nodes[random(nodes.length)]
        const length = node.nodeType === 1 ? node.childNodes.length : node.length
        return [node, [0, length, random(length + 1)][random(3)]]
      }
      // The tool reads the text of each selected node once per button, which shows which nodes it took.
      const own = Object.getOwnPropertyDescriptor(Node.prototype, "textContent")
      let seen = []
      Object.defineProperty(Node.prototype, "textContent", {
        ...own,
        get() {
          seen.push(nodes.indexOf(this))
          return own.get.call(this)
        },
      })
      const tested = { ranges: 0, wrong: [] }
      for (let i = 0; i < 4000; i++) {
        const range = document.createRange()
        if (i) {
          range.setStart(...point())
          const [node, offset] = point()
          if (range.comparePoint(node, offset) < 0) range.setStart(node, offset)
          else range.setEnd(node, offset)
        } else range.selectNodeContents(el)
        getSelection().removeAllRanges()
        getSelection().addRange(range)
        const { startContainer, startOffset, endContainer, endOffset } = getSelection().getRangeAt(0)
        const taken = range.collapsed
          ? [startContainer]
          : nodes.filter(
              (node) =>
                node.nodeType === 3 &&
                node.length &&
                range.intersectsNode(node) &&
                !(node === startContainer && startOffset === node.length) &&
                !(node === endContainer && endOffset === 0),
            )
        const indexes = taken.map((node) => nodes.indexOf(node))
        seen = []
        document.dispatchEvent(new Event("selectionchange"))
        const at = [nodes.indexOf(startContainer), startOffset, nodes.indexOf(endContainer), endOffset]
        if (!range.collapsed) tested.ranges++
        if (seen.join() !== Array(5).fill(indexes).flat().join()) tested.wrong.push({ at, indexes, seen })
      }
      Object.defineProperty(Node.prototype, "textContent", own)
      return tested
    })
    assert.ok(ranges > 3000, `${ranges} ranges held something`)
    assert.deepEqual(wrong.slice(0, 3), [])
  }, nested)
})

test("one more selected letter reads only the texts near it, however long the element is", async () => {
  const long = (frame) =>
    frame.read(() => {
      document.querySelector("#t").innerHTML = "<b>const</b> value = <i>1</i>; ".repeat(1000)
    })
  await editing(async ({ page, read, select, pressed }) => {
    await select("const")
    await read(() => {
      window.calls = 0
      for (const [owner, name] of [
        [Range.prototype, "intersectsNode"],
        [TreeWalker.prototype, "nextNode"],
      ]) {
        const own = owner[name]
        owner[name] = function (...args) {
          window.calls++
          return own.apply(this, args)
        }
      }
    })
    await page.keyboard.press("Shift+ArrowRight")
    await read(() => new Promise((resolve) => setTimeout(resolve, 50)))
    assert.equal((await pressed()).strong, "false")
    const calls = await read(() => window.calls)
    assert.ok(calls > 0 && calls < 20, `${calls} calls`)
  }, long)
})

test("taking Bold off many words makes no range per word, as the browser updates each one on every later change", async () => {
  await editing(
    async ({ page, html, read }) => {
      await read(() => {
        const t = document.querySelector("#t")
        getSelection().setBaseAndExtent(t.querySelector("b").firstChild, 0, t, t.childNodes.length)
        window.ranges = 0
        const createRange = document.createRange.bind(document)
        document.createRange = () => {
          window.ranges++
          return createRange()
        }
      })
      await page.keyboard.press("Control+b")
      assert.equal(inner(await html()), "Go " + "word ".repeat(40))
      assert.equal(await read(() => window.ranges), 0)
    },
    ({ read }) => read(() => (document.querySelector("#t").innerHTML = "Go " + "<b>word</b> ".repeat(40))),
  )
})

test("taking Bold off part of several marks keeps the rest marked and the words selected", async () => {
  const was = "Go <strong>one <em>two three</em> four</strong> <b>five <strong>six</strong> seven</b>"
  const now = "Go <strong>one <em>two </em></strong><em>three</em> four five six<b> seven</b>"
  await editing(
    async ({ page, html, read, pressed }) => {
      await read(() => {
        const t = document.querySelector("#t")
        getSelection().setBaseAndExtent(t.querySelector("em").firstChild, 4, t.querySelector("b strong").firstChild, 3)
        return new Promise((resolve) => setTimeout(resolve, 20))
      })
      assert.equal((await pressed()).strong, "true")
      await page.keyboard.press("Control+b")
      assert.equal(await read(() => getSelection().toString()), "three four five six")
      assert.equal((await pressed()).strong, "false")
      await page.keyboard.press("Enter")
      assert.equal(inner(await html()), now)
      await read(() => window.tool.undo())
      assert.equal(inner(await html()), was)
      await read(() => window.tool.redo())
      assert.equal(inner(await html()), now)
    },
    ({ read }) => read((was) => (document.querySelector("#t").innerHTML = was), was),
  )
})
