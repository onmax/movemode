// A repeatable benchmark: `pnpm bench` builds, then drives the built tool on a large page in Chromium.
// `--runs 5` sets how many fresh pages to median over, `--json file` saves the numbers, `--against file` compares.
// `--engine wasm` gives the tool the Rust engine (the default; pass `--engine js` for plain JS), `--elements 50000` grows the page to about that.
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { parseArgs } from "node:util"
import { gzipSync } from "node:zlib"
import { chromium } from "playwright"
import { build } from "tsdown"
import { createMoveTool, createTargets, MOVE_CSS } from "movemode"
import { createEngine, ENGINE_WASM } from "movemode/engine"

const here = (path) => fileURLToPath(new URL(path, import.meta.url))
const { values: args } = parseArgs({
  options: {
    runs: { type: "string", default: "5" },
    json: { type: "string" },
    against: { type: "string" },
    engine: { type: "string", default: "wasm" },
    elements: { type: "string" },
  },
})
if (!["js", "wasm"].includes(args.engine)) throw new Error(`--engine is js or wasm, not ${args.engine}`)

const median = (values) => {
  const sorted = values.toSorted((a, b) => a - b)
  return sorted.length % 2
    ? sorted[(sorted.length - 1) / 2]
    : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2
}
const p95 = (values) => values.toSorted((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * 0.95))]

/** About 5,000 elements: 36 sections of a 4-column grid of cards with a flex row inside, a 400-row list, a table. */
function pageHtml(sections = 36) {
  const card = (s, c) =>
    `<article class="card"><div class="thumb"></div><h3>Card ${s}.${c}</h3><p>Plan ${c} for team ${s}</p>` +
    `<div class="tags"><span class="tag">new</span><span class="tag">beta</span><span class="tag">pro</span></div><button type="button">Open ${c}</button></article>`
  const section = (s) =>
    `<section class="sec" id="s${s}"><h2>Section ${s}</h2><p class="lead">What section ${s} is about.</p>` +
    `<div class="grid">${Array.from({ length: 12 }, (_, c) => card(s, c)).join("")}</div></section>`
  const row = (i) => `<li>Row ${i} <span class="meta">${i * 7} items</span></li>`
  const tr = (i) => `<tr>${Array.from({ length: 5 }, (_, c) => `<td>${i}.${c}</td>`).join("")}</tr>`
  return `<!doctype html><html><head><meta charset="utf-8"><style>
body{margin:0;font:14px/20px sans-serif;color:#222}
.nav{display:flex;align-items:center;gap:16px;height:56px;padding:0 24px;border-bottom:1px solid #ddd}.nav b{margin-right:auto}
main{padding:0 24px}.sec{padding:16px 0}.sec h2{margin:0;font-size:18px;line-height:24px}.lead{margin:0 0 12px}
.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}
.card{display:flex;flex-direction:column;gap:6px;padding:10px;border:1px solid #ddd;border-radius:8px}
.thumb{height:40px;background:#eee;border-radius:4px}.card h3,.card p{margin:0;font-size:14px}
.tags{display:flex;gap:6px}.tag{padding:0 6px;background:#eef;border-radius:99px;font-size:12px}
.card button{align-self:flex-start}
#list{margin:16px 0;padding:0;list-style:none}#list li{display:flex;justify-content:space-between;padding:6px 8px;border-bottom:1px solid #eee}
table{border-collapse:collapse}td{padding:4px 12px;border:1px solid #ddd}
</style></head><body>
<header class="nav"><b>Bench</b>${Array.from({ length: 6 }, (_, i) => `<a href="#s${i}">Link ${i}</a>`).join("")}<button type="button">Sign in</button></header>
<main>${Array.from({ length: sections }, (_, s) => section(s)).join("")}
<ul id="list">${Array.from({ length: 400 }, (_, i) => row(i)).join("")}</ul>
<table><tbody>${Array.from({ length: 30 }, (_, i) => tr(i)).join("")}</tbody></table></main>
</body></html>`
}

/** What a bundler leaves of each thing a consumer imports, minified, with dependencies inside. */
async function sizes() {
  const out = here(".out/")
  await rm(out, { recursive: true, force: true })
  await mkdir(out, { recursive: true })
  const entries = {
    "createMoveTool + MOVE_CSS": `export { createMoveTool, MOVE_CSS } from "../../dist/index.mjs"`,
    createTargets: `export { createTargets } from "../../dist/index.mjs"`,
    mountMove: `export { mountMove } from "../../dist/index.mjs"`,
    "movemode (all)": `export * from "../../dist/index.mjs"`,
    "change: formatMoveChange + MOVE_GUIDE": `export { formatMoveChange, MOVE_GUIDE } from "../../dist/change.mjs"`,
    "change: MoveChangeSchema": `export { MoveChangeSchema } from "../../dist/change.mjs"`,
    "movemode/change (all)": `export * from "../../dist/change.mjs"`,
    "engine: createEngine + ENGINE_WASM": `export { createEngine, ENGINE_WASM } from "../../dist/engine.mjs"`,
  }
  const result = {}
  for (const [index, [name, source]] of Object.entries(entries).entries()) {
    await writeFile(`${out}e${index}.mjs`, source)
    await build({
      config: false,
      entry: `${out}e${index}.mjs`,
      outDir: `${out}o${index}`,
      format: "esm",
      platform: "neutral",
      minify: true,
      dts: false,
      deps: { alwaysBundle: [/./], onlyBundle: false },
      logLevel: "silent",
    })
    const code = await readFile(`${out}o${index}/e${index}.js`)
    result[name] = { min: code.length, gzip: gzipSync(code, { level: 9 }).length }
  }
  for (const file of ["index.mjs", "change.mjs"]) {
    const code = await readFile(here(`../dist/${file}`))
    result[`dist/${file} (as published)`] = { min: code.length, gzip: gzipSync(code, { level: 9 }).length }
  }
  await rm(out, { recursive: true, force: true })
  return result
}

// Opening tags count the elements: a page with `--elements` holds as many sections as come closest.
const tags = (html) => html.match(/<[a-z]/g).length
const html = args.elements
  ? pageHtml(
      Math.max(8, Math.round((Number(args.elements) - tags(pageHtml(0))) / (tags(pageHtml(1)) - tags(pageHtml(0))))),
    )
  : pageHtml()

const TOOL = `window.movemodeSource = { createMoveTool: ${createMoveTool.toString()}, createTargets: ${createTargets.toString()}, css: ${JSON.stringify(MOVE_CSS)}, createEngine: ${createEngine.toString()} }`
const SCENARIOS = [
  "hover",
  "select",
  "selectInList",
  "dragReorder",
  "dragFree",
  "dragInList",
  "dragSeveral",
  "scrollSelected",
  "marquee",
  "selectPanel",
]

async function run(browser, driver) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, reducedMotion: "reduce" })
  const page = await context.newPage()
  page.on("pageerror", (error) => {
    throw error
  })
  // Cross-origin isolation gives the page a 5µs clock instead of a 100µs one.
  await context.route("**/*", (route) =>
    route.fulfill({
      contentType: "text/html; charset=utf-8",
      headers: { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" },
      body: html,
    }),
  )
  await page.goto("https://bench.test/")
  const cdp = await context.newCDPSession(page)
  await cdp.send("Performance.enable")
  const metrics = async () =>
    Object.fromEntries((await cdp.send("Performance.getMetrics")).metrics.map(({ name, value }) => [name, value]))
  const listeners = async () => {
    let count = 0
    for (const expression of ["window", "document", "document.documentElement", "document.body"]) {
      const { result } = await cdp.send("Runtime.evaluate", { expression })
      count += (await cdp.send("DOMDebugger.getEventListeners", { objectId: result.objectId })).listeners.length
    }
    return count
  }
  const kept = async () => {
    await cdp.send("HeapProfiler.collectGarbage")
    await cdp.send("HeapProfiler.collectGarbage")
    const { usedSize } = await cdp.send("Runtime.getHeapUsage")
    const { nodes, jsEventListeners } = await cdp.send("Memory.getDOMCounters")
    return { heap: usedSize, nodes, jsEventListeners }
  }

  const out = { elements: await page.evaluate(() => document.querySelectorAll("*").length), trace: {} }
  await page.addScriptTag({ content: TOOL })
  if (args.engine === "wasm")
    await page.evaluate(async (wasm) => {
      window.movemodeEngine = await window.movemodeSource.createEngine(wasm)
    }, ENGINE_WASM)
  await page.addScriptTag({ content: driver })
  const idle = await listeners()
  await page.evaluate(() => window.bench.open())
  out.listeners = { started: (await listeners()) - idle }

  for (const name of SCENARIOS) {
    const before = await metrics()
    const result = await page.evaluate((scenario) => window.bench[scenario](), name)
    const after = await metrics()
    const steps = result.samples.length
    out[name] = {
      ms: median(result.samples.map((sample) => sample.total)),
      p95: p95(result.samples.map((sample) => sample.total)),
      handler: median(result.samples.map((sample) => sample.handler)),
      draw: median(result.samples.map((sample) => sample.draw)),
      flush: median(result.samples.map((sample) => sample.flush)),
      layouts: (after.LayoutCount - before.LayoutCount) / steps,
      styles: (after.RecalcStyleCount - before.RecalcStyleCount) / steps,
      ...(result.first === undefined ? {} : { first: result.first }),
      ...(result.drop === undefined ? {} : { drop: result.drop }),
      ...(result.lines === undefined ? {} : { movesWithDropLine: result.lines, movesWithGuide: result.guides }),
    }
    out.trace[name] = result.trace
  }
  const changes = await page.evaluate(() => window.bench.changes())
  out.changes = {
    entries: changes.entries,
    all: median(changes.all),
    one: median(changes.one),
    published: median(changes.published),
    undo: median(changes.undo),
    redo: median(changes.redo),
    reset: changes.reset,
  }
  out.trace.changes = changes.trace
  const mount = await page.evaluate(() => window.bench.mount())
  out.mount = { create: median(mount.create), start: median(mount.start) }

  await page.evaluate(() => window.bench.stop())
  out.listeners.stopped = (await listeners()) - idle
  await page.evaluate(() => window.bench.unmount())
  out.listeners.unmounted = (await listeners()) - idle
  await page.evaluate(() => window.bench.cycle(20))
  const from = await kept()
  await page.evaluate(() => window.bench.cycle(200))
  const to = await kept()
  out.kept = {
    heapPerCycle: (to.heap - from.heap) / 200,
    nodesPerCycle: (to.nodes - from.nodes) / 200,
    listenersPerCycle: (to.jsEventListeners - from.jsEventListeners) / 200,
  }
  await context.close()
  return out
}

function merge(runs) {
  const fold = (values) =>
    typeof values[0] === "number"
      ? median(values)
      : Object.fromEntries(Object.keys(values[0]).map((key) => [key, fold(values.map((value) => value[key]))]))
  return fold(runs)
}

function flat(value, prefix = "") {
  return Object.entries(value).flatMap(([key, inner]) =>
    typeof inner === "number"
      ? [[prefix + key, inner]]
      : typeof inner === "object"
        ? flat(inner, `${prefix}${key}.`)
        : [],
  )
}

const bundle = await sizes()
const driver = await readFile(here("driver.js"), "utf8")
const browser = await chromium.launch()
const runs = []
try {
  for (let i = 0; i < Number(args.runs); i++) runs.push(await run(browser, driver))
} finally {
  await browser.close()
}
const result = { engine: args.engine, ...merge(runs), bundle }
if (args.json) await writeFile(args.json, `${JSON.stringify(result, null, 2)}\n`)

const against = args.against ? JSON.parse(await readFile(args.against, "utf8")) : null
const base = against ? Object.fromEntries(flat(against)) : null
const show = (n) => (Number.isInteger(n) ? String(n) : n.toFixed(Math.abs(n) < 10 ? 3 : 1))
console.log(
  `movemode bench: ${result.elements} elements, ${result.engine} engine, median of ${runs.length} runs. ms unless a name says otherwise.`,
)
if (against)
  console.log(`Compared with ${args.against}: ${against.elements} elements, ${against.engine ?? "js"} engine.`)
console.log("trace.* fold what the tool drew and reported into one number: a different number is different behavior.")
console.log(
  "ms/p95/handler/draw/flush are per pointer move; layouts and styles are counts per move; bundle sizes in bytes.",
)
for (const [name, value] of flat(result)) {
  const was = base?.[name]
  if (name.startsWith("trace.")) {
    console.log(
      `${name.padEnd(48)} ${String(value).padStart(10)}${was === undefined ? "" : value === was ? "  same" : "  DIFFERENT"}`,
    )
    continue
  }
  const delta = was ? `  was ${show(was)} (${value >= was ? "+" : ""}${(((value - was) / was) * 100).toFixed(0)}%)` : ""
  console.log(`${name.padEnd(48)} ${show(value).padStart(10)}${delta}`)
}
