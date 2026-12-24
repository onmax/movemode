import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { test } from "vitest"

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8")
const { name } = JSON.parse(read("package.json"))

test("the landing page's install command names the published package, as the guide does", () => {
  assert.ok(read("docs/content/guide/installation.md").includes(`pnpm add ${name}\n`))
  // The hero builds the command for each package manager from one template.
  assert.match(read("docs/app/components/content/MovemodeHero.vue"), new RegExp(`"install" : "add"\\} ${name}\``))
  assert.ok(read("docs/content/landing/pages/homepage/current.md").includes(`\`pnpm add ${name}\``))
})
