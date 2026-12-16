# putthere

- `createMoveTool` and `createTargets` must name nothing outside their own bodies. Hosts embed them with `toString()` in a frame they can only send text to, so a helper moved to module scope breaks them there and nowhere else. `test/move.test.mjs` runs the built functions that way.
- Tests import `putthere`, which is `dist`. Run `pnpm test`, which builds first. A bare `vitest run` tests the previous build.
- `src/index.ts` has no runtime dependency. The schema and the sentences an agent reads live in `putthere/change`, which runs without a DOM and uses valibot.
- `targets.ts` started as `createCommentTargets` in vite-hub/vitehub. Saved comments hold its selectors and labels, so a change to what `pathOf` or `labelOf` returns is a breaking change.
