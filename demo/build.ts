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
const framed = page.replace(
  "</body>",
  () => `<script>${script.replaceAll("</script", "<\\/script")}</script>\n  </body>`,
)
// The page goes in a frame that starts below the dock, which the script puts in this shell around it.
const title = /<title>(.*?)<\/title>/s.exec(page)?.[1] ?? "movemode"
const shell = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${title}</title>
    <style>
      html,body{height:100%;margin:0;overflow:hidden;background:#e7e5e4}
      iframe{display:block;width:100%;height:calc(100% - var(--dock-room,0px) - var(--host-room,0px));margin-top:var(--dock-room,0px);border:0;box-shadow:0 1px 0 rgb(0 0 0/8%)}
    </style>
  </head>
  <body>
    <iframe data-movemode-page title="${title}" srcdoc="${framed.replaceAll("&", "&amp;").replaceAll('"', "&quot;")}"></iframe>
  </body>
</html>
`
const out = here("dist/index.html")
await writeFile(out, shell)
console.log(out)
