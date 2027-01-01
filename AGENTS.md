# movemode

- `createMoveTool` and `createTargets` must name nothing outside their own bodies. Hosts embed them with `toString()` in a frame they can only send text to, so a helper moved to module scope breaks them there and nowhere else. `test/move.test.mjs` runs the built functions that way.
- Tests import `movemode`, which is `dist`. Run `pnpm test`, which builds first. A bare `vitest run` tests the previous build.
- `movemode` has no runtime dependencies. The schema and the sentences an agent reads live in `movemode/change`, which runs without a DOM and bundles the subset of `valibot` it uses (plus its types).
- `targets.ts` started as `createCommentTargets` in vite-hub/vitehub. Saved comments hold its selectors and labels, so a change to what `pathOf` or `labelOf` returns is a breaking change.
- Tests run with reduced motion, so nothing glides. A test of what happens during a drop's animation passes `"no-preference"` to `withFrame`.
- `docs/` is a ViteHub Docs site. Its playground loads `demo/dist/demo.iife.js` from `/demo`, and `pnpm demo` and the playground share one sample page, `docs/examples/landing/index.html`. `pnpm docs:build` runs `pnpm demo` first.
- The change texts in the README and in `docs/content` are copied from that sample page at 1280px wide. Copy them again when `formatMoveChange` or the page changes: a text written by hand soon says something the tool does not.
- The docs are the `movemode-docs` Worker at movemode.onmax.me. `pnpm docs:deploy` builds them for Cloudflare and deploys them with `docs/wrangler.jsonc`; run it from a commit that is on `main`. A page's HTML file is served before the Worker runs, so Markdown comes from `/guide.md`, not from `Accept: text/markdown` on `/guide`.
- `docs/package.json` lists `nitro` because the prerender build imports it from `docs/`, where pnpm only puts direct dependencies. Keep it on the version Nuxt uses.
- `pnpm bench` builds, then drives the built tool on a 5,000-element page in Chromium and prints the cost of each pointer move, of `changes()` and of mounting, and the size of each import. Save a run with `--json file` and compare a later one with `--against file`, both in the same session, since the machine's load moves the numbers. A `trace.*` line that says `DIFFERENT` means the tool drew or reported something else, not that it got faster.
