import { defineConfig } from "vite";
import path from "path";
import { extensionBuildSettings } from "./build-settings.ts";

export default defineConfig(({ mode }) => ({
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  publicDir: false,
  define: {
    ...extensionBuildSettings(mode).define,
    "process.env.NODE_ENV": JSON.stringify("production"),
  },
  build: {
    outDir: "dist/content",
    emptyOutDir: false,
    lib: {
      entry: "src/inject.ts",
      name: "AscContent",
      formats: ["iife"],
      fileName: () => "inject.js",
    },
    rolldownOptions: {
      output: {
        assetFileNames: "asc.[ext]",
        extend: true,
      },
    },
  },
}));
