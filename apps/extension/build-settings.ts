import { loadEnv, type Plugin } from "vite";
import { cp, readFile, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseWebOrigin } from "@asc/contracts";

const desktopUi = resolve(import.meta.dirname, "../desktop/ui");
const ICONS = "attach capture check claude close codex copy down min new reply settings up".split(" ");

/** Lets the window on a page use the styles, Markdown and icons of Asc Desktop. */
export const desktopParts = {
  name: "asc-desktop-ui",
  config: () => ({ resolve: { alias: { "@desktop": desktopUi } } }),
  resolveId: (id) => (id === "virtual:asc-icons" ? `\0${id}` : undefined),
  load(id) {
    if (id !== "\0virtual:asc-icons") return;
    const file = resolve(desktopUi, "index.html");
    this.addWatchFile(file);
    const page = readFileSync(file, "utf8");
    // A silent miss would leave an empty button.
    const find = (pattern: RegExp) => {
      const [text, part] = pattern.exec(page) ?? [];
      if (!text) throw new Error(`apps/desktop/ui/index.html has no ${pattern}`);
      return part ?? text;
    };
    const brand = find(/<svg class="brand"[^>]*>(.*?)<\/svg>/s);
    const symbols = [
      ...ICONS.map((name) =>
        find(new RegExp(`<symbol id="i-${name}".*?</symbol>`, "s")),
      ),
      `<symbol id="i-asc" viewBox="0 0 224 108">${brand}</symbol>`,
    ];
    return `export default ${JSON.stringify(symbols.join(""))}`;
  },
  // KaTeX has U+FFFF in a pattern. Chrome then says that the script is not UTF-8 and loads no part of Asc.
  generateBundle(_, bundle) {
    for (const file of Object.values(bundle)) {
      if (file.type !== "chunk") continue;
      file.code = file.code.replace(
        /[\ufdd0-\ufdef\ufffe\uffff]/g,
        (sign) => `\\u${sign.charCodeAt(0).toString(16)}`,
      );
    }
  },
} satisfies Plugin;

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
        await cp(
          resolve(desktopUi, "vendor/fonts"),
          resolve(import.meta.dirname, "dist/fonts"),
          { recursive: true },
        );
      },
    } satisfies Plugin,
  };
}
