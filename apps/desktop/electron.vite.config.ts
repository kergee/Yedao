import { defineConfig } from "electron-vite"
import { resolve } from "pathe"

import { getGitHash } from "../../scripts/lib"
import rendererConfig from "./configs/vite.electron-render.config"

// The SDK re-exports server packages. Only the wire identifiers are used on desktop.
const protocol = resolve("configs/desktop-protocol.ts")
const protocolAliases = {
  "@folo-services/constants": protocol,
  "@folo-services/exceptions": protocol,
}

export default defineConfig({
  main: {
    build: {
      outDir: "dist/main",
      lib: {
        entry: "./layer/main/src/index.ts",
      },
      rollupOptions: {
        external: ["canvas", "jsdom"],
      },
    },
    resolve: {
      alias: {
        ...protocolAliases,
        "@shared": resolve("packages/shared/src"),
        "@pkg": resolve("./package.json"),
        "@locales": resolve("../../locales"),
        "~": resolve("./layer/main/src"),
        "utf-8-validate": resolve("./layer/main/src/shims/utf-8-validate.cjs"),
      },
    },
    define: {
      ELECTRON: "true",
      GIT_COMMIT_HASH: JSON.stringify(getGitHash()),
    },
  },
  preload: {
    build: {
      outDir: "dist/preload",
      lib: {
        entry: "./layer/main/preload/index.ts",
      },
    },
    resolve: {
      alias: {
        "@pkg": resolve("./package.json"),
        "@locales": resolve("../../locales"),
      },
    },
  },
  renderer: {
    ...rendererConfig,
    resolve: {
      ...rendererConfig.resolve,
      alias: { ...rendererConfig.resolve.alias, ...protocolAliases },
    },
  },
})
