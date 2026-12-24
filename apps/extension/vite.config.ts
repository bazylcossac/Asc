import { defineConfig } from "vite";
import react, { reactCompilerPreset } from "@vitejs/plugin-react";
import babel from "@rolldown/plugin-babel";
import path, { resolve } from "path";
import tailwindcss from "@tailwindcss/vite";
import { desktopParts, extensionBuildSettings } from "./build-settings.ts";

export default defineConfig(({ mode }) => {
  const settings = extensionBuildSettings(mode);
  return {
    define: settings.define,
    plugins: [
      react(),
      babel({ presets: [reactCompilerPreset()] }),
      tailwindcss(),
      desktopParts,
      settings.manifest,
    ],

    publicDir: "public",
    resolve: {
      alias: {
        "@": path.resolve(import.meta.dirname, "./src"),
      },
    },
    build: {
      cssCodeSplit: false,
      emptyOutDir: false,
      rolldownOptions: {
        input: {
          main: resolve(import.meta.dirname, "index.html"),
          connect: resolve(import.meta.dirname, "connect.html"),
        },
        output: {
          entryFileNames: "assets/[name]-[hash].js",
          chunkFileNames: "assets/[name]-[hash].js",
          assetFileNames: "assets/[name]-[hash].[ext]",
        },
      },
    },
  };
});
