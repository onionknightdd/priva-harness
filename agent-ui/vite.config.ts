import { cp } from "node:fs/promises"
import path from "node:path"

import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { build as esbuildBuild } from "esbuild"
import { defineConfig, type Plugin } from "vite"
import { htmlAssistRuntime } from "./scripts/html-assist-runtime-plugin.ts"

function isolatedDevCache(): Plugin {
  return {
    name: "isolated-dev-cache",
    apply: "serve",
    config(config) {
      // CLI options have been merged by this hook; fixture caches stay explicit.
      if (config.cacheDir) return
      return { cacheDir: `node_modules/.vite-${config.server?.port ?? 5173}` }
    },
  }
}

function materialIconThemeAssets(): Plugin {
  const sourceDirectory = path.resolve(
    import.meta.dirname,
    "node_modules/material-icon-theme/icons"
  )
  let outputDirectory = ""

  return {
    name: "material-icon-theme-assets",
    apply: "build",
    configResolved(config) {
      outputDirectory = path.resolve(
        config.root,
        config.build.outDir,
        "material-icon-theme"
      )
    },
    async writeBundle() {
      await cp(sourceDirectory, outputDirectory, { recursive: true })
    },
  }
}

function visualizeSandboxRuntime(): Plugin {
  const virtualId = "virtual:visualize-sandbox-runtime"
  const resolvedId = `\0${virtualId}`
  const entry = path.resolve(
    import.meta.dirname,
    "src/features/agent-message/visualize-sandbox/runtime-entry.ts"
  )
  const components = path.resolve(
    import.meta.dirname,
    "src/features/agent-message/visualize-sandbox/sandbox-components.tsx"
  )

  return {
    name: "visualize-sandbox-runtime",
    resolveId(id) {
      if (id === virtualId) {
        return resolvedId
      }
    },
    async load(id) {
      if (id !== resolvedId) {
        return
      }
      this.addWatchFile(entry)
      this.addWatchFile(components)
      const result = await esbuildBuild({
        absWorkingDir: import.meta.dirname,
        bundle: true,
        entryPoints: [entry],
        format: "iife",
        jsx: "automatic",
        minify: true,
        metafile: true,
        platform: "browser",
        target: "es2022",
        write: false,
        logLevel: "silent",
      })
      for (const source of Object.keys(result.metafile?.inputs ?? {})) {
        if (!source.includes("node_modules")) this.addWatchFile(path.resolve(import.meta.dirname, source))
      }
      const code = result.outputFiles[0]?.text
      if (!code) {
        throw new Error("visualize sandbox runtime bundle is empty")
      }
      return `export default ${JSON.stringify(code)};`
    },
  }
}

export default defineConfig({
  plugins: [
    isolatedDevCache(),
    react(),
    tailwindcss(),
    materialIconThemeAssets(),
    visualizeSandboxRuntime(),
    htmlAssistRuntime(),
  ],
  server: {
    // A fallback port would otherwise share the originally requested cache.
    strictPort: true,
    proxy: {
      "/api": {
        target: process.env.AGENT_RUNNER_URL ?? "http://127.0.0.1:8001",
        changeOrigin: true,
        ws: true,
      },
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  optimizeDeps: {
    include: [
      "@xyflow/react",
      "@animate-ui/react/primitives/slot",
      "@animate-ui/react/utils/motion",
      "@headless-tree/core",
      "@headless-tree/react",
      // Discover Worker-only imports up front. Re-optimizing on the first
      // 3MF load can give the lazy SVG exporter a second Three.js instance.
      "@zip.js/zip.js/index-native.js",
      "image-size/types/jpg",
      "image-size/types/png",
      "image-size/types/view",
      "meshoptimizer/simplifier",
      "d3-contour",
      "ol/geom/flat/simplify.js",
      "occt-import-js",
      "react-resizable-panels",
      "recharts",
      "react-is",
      "saxes",
      "xlsx",
    ],
  },
})
