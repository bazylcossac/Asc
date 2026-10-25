import { defineConfig } from "vite";

export default defineConfig({
  publicDir: false,
  build: {
    outDir: "dist/background",
    emptyOutDir: false,
    lib: {
      entry: "src/background/service-worker.ts",
      name: "ServiceWorker",
      formats: ["iife"],
      fileName: () => "service-worker.js",
    },
    rolldownOptions: {
      output: {
        entryFileNames: "service-worker.js",
      },
    },
  },
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
  },
});
