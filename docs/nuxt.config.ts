import { fileURLToPath } from "node:url"

export default defineNuxtConfig({
  modules: ["@vite-hub/docs/nuxt"],
  docs: {
    site: {
      name: "movemode",
      url: "https://movemode.onmax.me",
      description: "Move elements on a rendered page and get a description a coding agent can apply to the source.",
    },
    // The header links beside the name. ViteHub Docs names the first one "Docs" and the rest by their labels.
    start: {
      section: "guide",
      links: [
        { label: "Guide", to: "/guide" },
        { label: "Playground", to: "/playground" },
        { label: "Reference", to: "/reference/api" },
      ],
    },
    github: { repo: "onmax/movemode", dir: "docs/content" },
    socials: [{ label: "movemode on npmx", icon: "i-lucide-package", to: "https://npmx.dev/package/movemode" }],
  },
  nitro: {
    // `pnpm demo` builds the toolbar that the playground loads into its output, and the same page on its own.
    publicAssets: [{ dir: fileURLToPath(new URL("../demo/dist", import.meta.url)), baseURL: "/demo", maxAge: 60 * 60 }],
    // Nitro keeps the export names of the chunks it bundles again, and the comark-ui chart chunk then exports two
    // things as `t`: the prerender build stops on "Duplicated export 't'". Short names are given out one by one.
    rolldownConfig: { output: { minifyInternalExports: true } },
  },
  compatibilityDate: "2026-11-01",
})
