import { defineConfig, type UserConfig } from "tsdown"

const config: UserConfig = defineConfig({
  entry: { index: "src/index.ts", change: "src/change.ts", engine: "src/engine.ts" },
  format: ["esm"],
  fixedExtension: true,
  dts: true,
  deps: { alwaysBundle: ["valibot"], onlyBundle: ["valibot"] },
  clean: true,
  publint: true,
})

export default config
