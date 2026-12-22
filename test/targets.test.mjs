import assert from "node:assert/strict"
import { createTargets } from "movemode"
import { ordinal } from "movemode/change"
import { chromium } from "playwright"
import { afterAll, beforeAll, test } from "vitest"

let browser

beforeAll(async () => {
  browser = await chromium.launch()
})

afterAll(async () => {
  await browser?.close()
})

async function inPage(html, run) {
  const page = await browser.newPage({ viewport: { width: 800, height: 600 } })
  try {
    await page.setContent(`<!doctype html><html><head><style>body{margin:0}</style></head><body>${html}</body></html>`)
    return await page.evaluate(
      ({ source, fn }) => {
        const targets = new Function(`return (${source})`)()()
        return new Function("targets", `return (${fn})(targets)`)(targets)
      },
      { source: createTargets.toString(), fn: run.toString() },
    )
  } finally {
    await page.close()
  }
}

test("ordinal formats regular numbers and 11th/12th/13th exceptions", () => {
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 101, 111, 112, 113].map(ordinal), [
    "1st",
    "2nd",
    "3rd",
    "4th",
    "11th",
    "12th",
    "13th",
    "21st",
    "22nd",
    "23rd",
    "101st",
    "111th",
    "112th",
    "113th",
  ])
})

test("pathOf skips generated or duplicate ids, uses data-testid and fieldAttribute, and scopes tables", async () => {
  const result = await inPage(
    `
    <main>
      <div id="clean">Clean</div>
      <div id="hero.title">Dotted</div>
      <div id="radix-42" data-testid="save-btn">Save</div>
      <div id="item123456" data-field="email">Email</div>
      <div id="dup">One</div>
      <div id="dup">Two</div>
      <section id="tables">
        <table><tr><td>A</td></tr></table>
        <table><tr><td>B</td></tr></table>
      </section>
    </main>
    `,
    (targets) => {
      const main = document.querySelector("main")
      const divs = main.querySelectorAll("div")
      const tablesRoot = document.querySelector("#tables")
      const secondTable = tablesRoot.querySelectorAll("table")[1]
      return {
        clean: targets.pathOf(divs[0]),
        dotted: targets.pathOf(divs[1]),
        testId: targets.pathOf(divs[2]),
        field: targets.pathOf(divs[3], undefined, "data-field"),
        dup: targets.pathOf(divs[5]),
        tableSegment: targets.segment(secondTable, tablesRoot),
      }
    },
  )

  assert.deepEqual(result, {
    clean: "#clean",
    dotted: '[id="hero.title"]',
    testId: '[data-testid="save-btn"]',
    field: '[data-field="email"]',
    dup: "body > main > div:nth-of-type(6)",
    tableSegment: "table:nth-child(2 of table)",
  })
})

test("viewSelector scopes nested data-comment-id views and query rejects duplicate scoped matches", async () => {
  const result = await inPage(
    `
    <section data-comment-id="outer">
      <article data-comment-id="inner">
        <div id="card"><span>Title</span></div>
      </article>
    </section>
    <div data-comment-id="dup"><p>A</p></div>
    <div data-comment-id="dup"><p>B</p></div>
    `,
    (targets) => {
      const span = document.querySelector("span")
      const nested = targets.pathOf(span)
      const dupP = document.querySelector('[data-comment-id="dup"] p')
      const dupSelector = targets.pathOf(dupP)
      return {
        nested,
        nestedScoped: targets.scoped(nested),
        nestedHit: targets.query(nested) === span,
        dupSelector,
        dupScoped: targets.scoped(dupSelector),
        dupHit: targets.query(dupSelector),
        badQuery: targets.query("div[unclosed"),
      }
    },
  )

  assert.deepEqual(result, {
    nested: '[data-comment-id="outer"] > [data-comment-id="inner"] #card > span',
    nestedScoped: true,
    nestedHit: true,
    dupSelector: '[data-comment-id="dup"] > p',
    dupScoped: true,
    dupHit: null,
    badQuery: null,
  })
})

test("imageKey tracks src/alt changes and findTarget rejects mismatched images, scoped misses, and ambiguous text", async () => {
  const result = await inPage(
    `
    <main>
      <img id="hero" src="/a.png" alt="Hero" />
      <img id="blank" />
      <img id="scoped-img" data-comment-id="shot" src="/a.png" alt="Shot" />
      <p>Repeat</p>
      <p>Repeat</p>
      <section data-comment-id="panel"><p>Unique In Panel</p></section>
    </main>
    `,
    (targets) => {
      const hero = document.querySelector("#hero")
      const blank = document.querySelector("#blank")
      const scopedImg = document.querySelector("#scoped-img")
      const keyBefore = targets.imageKey(hero)
      const matchBefore =
        targets.findTarget({ selector: "#hero", label: targets.labelOf(hero), imageKey: keyBefore }) === hero

      hero.setAttribute("src", "/b.png")
      const keyAfter = targets.imageKey(hero)
      const matchAfterChange = targets.findTarget({
        selector: "#hero",
        label: targets.labelOf(hero),
        imageKey: keyBefore,
      })

      const ambiguous = targets.findTarget({ selector: "body > main > p:nth-of-type(99)", label: 'p "Repeat"' })
      const scopedMiss = targets.findTarget({
        selector: '[data-comment-id="panel"] > p:nth-of-type(2)',
        label: 'p "Unique In Panel"',
      })

      return {
        hasKey: Boolean(keyBefore),
        keyChanged: keyBefore !== keyAfter,
        blankKey: targets.imageKey(blank),
        scopedImgKey: targets.imageKey(scopedImg),
        matchBefore,
        matchAfterChange,
        ambiguous,
        scopedMiss,
        legacyMismatch: targets.matchesImage(hero, undefined, 'img "Other"'),
        legacyMatch: targets.matchesImage(hero, undefined, 'img "Hero"'),
      }
    },
  )

  assert.deepEqual(result, {
    hasKey: true,
    keyChanged: true,
    blankKey: undefined,
    scopedImgKey: undefined,
    matchBefore: true,
    matchAfterChange: null,
    ambiguous: null,
    scopedMiss: null,
    legacyMismatch: false,
    legacyMatch: true,
  })
})

test("pinnedOf ignores fullscreen overlays, strokeTarget filters anchors, and areaTarget prefers pinned layers", async () => {
  const result = await inPage(
    `
    <style>
      #overlay { position: fixed; inset: 0; }
      #wrapper { position: relative; width: 400px; height: 300px; }
      #header { position: sticky; top: 0; width: 200px; height: 40px; }
      #btn { display: inline-block; width: 80px; height: 24px; }
      #photo { display: block; width: 60px; height: 60px; }
      #plain { width: 60px; height: 20px; }
    </style>
    <div id="overlay">
      <div id="wrapper">
        <header id="header"><button id="btn">Save</button></header>
        <img id="photo" src="/pic.png" alt="Pic" />
        <div id="plain">Plain</div>
      </div>
    </div>
    `,
    (targets) => {
      const btn = document.querySelector("#btn")
      const photo = document.querySelector("#photo")
      const plain = document.querySelector("#plain")
      const wrapper = document.querySelector("#wrapper")

      const btnRect = btn.getBoundingClientRect()
      const picked = targets.areaTarget(
        btnRect.left + 2,
        btnRect.top + 2,
        btnRect.right - 2,
        btnRect.bottom - 2,
        () => true,
      )
      const pinnedPicked = targets.areaTarget(0, 0, 120, 60, () => true)
      const imgStroke = targets.strokeTarget(wrapper, photo)
      const plainStroke = targets.strokeTarget(wrapper, plain)

      return {
        pinnedOfBtn: targets.pinnedOf(btn)?.id ?? null,
        pinnedOfPlain: targets.pinnedOf(plain)?.id ?? null,
        areaPicked: picked.id,
        pinnedPicked: pinnedPicked.id,
        imgStrokeSelector: imgStroke?.selector,
        imgStrokeHasKey: Boolean(imgStroke?.imageKey),
        imgStrokeLabel: imgStroke?.label,
        plainStroke,
      }
    },
  )

  assert.deepEqual(result, {
    pinnedOfBtn: "header",
    pinnedOfPlain: null,
    areaPicked: "btn",
    pinnedPicked: "header",
    imgStrokeSelector: "#photo",
    imgStrokeHasKey: true,
    imgStrokeLabel: 'img "Pic"',
    plainStroke: undefined,
  })
})
