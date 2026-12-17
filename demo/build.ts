import { readFile, writeFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { build } from "tsdown"

const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

await build({
  config: false,
  entry: here("demo.ts"),
  outDir: here("dist"),
  format: "iife",
  platform: "browser",
  minify: true,
  dts: false,
  deps: { alwaysBundle: [/./], onlyBundle: false },
  logLevel: "warn",
})
const script = await readFile(here("dist/demo.iife.js"), "utf8")
// The sample page is the one the docs playground opens.
const page = await readFile(here("../docs/examples/landing/index.html"), "utf8")
const out = here("dist/index.html")
await writeFile(
  out,
  page.replace("</body>", () => `<script>${script.replaceAll("</script", "<\\/script")}</script>\n  </body>`),
)
console.log(out)
