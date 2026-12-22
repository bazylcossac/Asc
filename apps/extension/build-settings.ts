import { loadEnv, type Plugin } from "vite";
import { readFile, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseWebOrigin } from "@asc/contracts";

export function extensionBuildSettings(mode: string) {
  const environment = loadEnv(mode, import.meta.dirname, "VITE_");
  const webOrigin = parseWebOrigin(
    environment.VITE_ASC_WEB_ORIGIN || "http://localhost:3000",
    mode !== "release",
  );
  const apiOrigin = parseWebOrigin(
    environment.VITE_PROXY_BASE_URL || "http://localhost:3002",
    mode !== "release",
  );
  const url = new URL(webOrigin);
  return {
    define: {
      "import.meta.env.VITE_ASC_WEB_ORIGIN": JSON.stringify(webOrigin),
      "import.meta.env.VITE_PROXY_BASE_URL": JSON.stringify(apiOrigin),
    },
    manifest: {
      name: "asc-manifest",
      async closeBundle() {
        const manifest = JSON.parse(
          await readFile(
            resolve(import.meta.dirname, "public/manifest.json"),
            "utf8",
          ),
        );
        // Keeps the same ID for every unpacked copy. Leave it out of Chrome Web Store uploads.
        if (environment.VITE_ASC_EXTENSION_KEY)
          manifest.key = environment.VITE_ASC_EXTENSION_KEY;
        manifest.externally_connectable = {
          matches: [`${url.protocol}//${url.hostname}/*`],
        };
        await writeFile(
          resolve(import.meta.dirname, "dist/manifest.json"),
          JSON.stringify(manifest, null, 2) + "\n",
        );
      },
    } satisfies Plugin,
  };
}
