import { defineConfig } from "vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import babel from "@rolldown/plugin-babel";
import path from "path";
import tailwindcss from "@tailwindcss/vite";
import { extensionBuildSettings } from "./build-settings.ts";

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    babel({ presets: [reactCompilerPreset()] }),
    tailwindcss(),
  ],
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
