import type { DocsRenderFunction } from "@vite-hub/docs/runnable"

const render: DocsRenderFunction = (files) => {
  const page = files["index.html"]
  if (page === undefined) return { html: "", issues: [{ message: "Create index.html to move things around." }] }
  // The toolbar and the list of changes of `pnpm demo`, which nuxt.config.ts serves at /demo.
  const tool = new URL("/demo/demo.iife.js", location.href).href
  // The output frame pads its body, and the sample page draws to the edges.
  return { html: `<style>body{padding:0}</style>${page}<script src="${tool}"></script>` }
}

export default render
