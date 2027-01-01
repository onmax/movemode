import assert from "node:assert/strict"
import { readdirSync, readFileSync } from "node:fs"
import { MoveChangeSchema } from "movemode/change"
import * as v from "valibot"
import { test } from "vitest"

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8")

test("movemode installs with zero runtime dependencies and bundles reachable valibot types", () => {
  const pkg = JSON.parse(read("package.json"))
  assert.equal(pkg.dependencies?.valibot, undefined)
  assert.ok(pkg.files.includes("NOTICE"))
  assert.match(read("NOTICE"), /valibot/i)
  assert.match(read("NOTICE"), /MIT License/)

  const distDir = new URL("../dist/", import.meta.url)
  for (const file of readdirSync(distDir)) {
    const content = readFileSync(new URL(file, distDir), "utf8")
    assert.doesNotMatch(content, /from\s+["']valibot["']/, `${file} must not import valibot at runtime or in types`)
  }
})

test("MoveChangeSchema works via Standard Schema and with an external valibot import", () => {
  const valid = {
    target: { selector: "div", label: "div", tag: "div" },
    removed: true,
    box: { before: { x: 0, y: 0, w: 10, h: 10 } },
    viewport: { w: 1280, h: 800 },
  }
  const invalid = {
    target: { selector: "div", label: "div", tag: "div" },
    box: { before: { x: 0, y: 0, w: 10, h: 10 } },
    viewport: { w: 1280, h: 800 },
  }
  assert.equal("issues" in MoveChangeSchema["~standard"].validate(valid), false)
  assert.equal(v.safeParse(MoveChangeSchema, valid).success, true)
  assert.equal("issues" in MoveChangeSchema["~standard"].validate(invalid), true)
  assert.equal(v.safeParse(MoveChangeSchema, invalid).success, false)
})
