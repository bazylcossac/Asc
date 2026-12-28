import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import manifest from "../public/manifest.json";
import { desktopParts } from "../build-settings";

const vendor = join(import.meta.dir, "../../desktop/ui/vendor");

test("the script for web pages has only characters that Chrome accepts", () => {
  const bundle = { "inject.js": { type: "chunk", code: 'x="[a-\uffff]"' } };
  (desktopParts.generateBundle as (options: unknown, bundle: unknown) => void)(null, bundle);
  expect(bundle["inject.js"].code).toBe(String.raw`x="[a-\uffff]"`);
});

test("a page gets every font of the formulas and no other file", async () => {
  expect(manifest.web_accessible_resources).toEqual([{ matches: ["<all_urls>"], resources: ["fonts/*"] }]);
  const css = readFileSync(join(vendor, "katex-fonts.css"), "utf8");
  const files = [...css.matchAll(/url\((.*?)\)/g)].map(([, file]) => file);
  expect(files.length).toBe(20);
  for (const file of files) expect(existsSync(join(vendor, file))).toBe(true);

  const page = globalThis as Record<string, unknown>;
  const before = { chrome: page.chrome, document: page.document, FontFace: page.FontFace };
  const added: { family: string; source: string }[] = [];
  Object.assign(page, {
    chrome: { runtime: { getURL: (file: string) => `chrome-extension://asc/${file}` } },
    document: { fonts: { add: (face: (typeof added)[number]) => added.push(face) } },
    FontFace: class {
      family: string;
      source: string;
      constructor(family: string, source: string) {
        this.family = family;
        this.source = source;
      }
    },
  });
  try {
    const { addMathFonts } = await import("../src/lib/math-fonts");
    addMathFonts(css);
    expect(added.map(({ source }) => source)).toEqual(files.map((file) => `url("chrome-extension://asc/${file}")`));
    expect(added.every(({ family }) => /^KaTeX_\w+$/.test(family))).toBe(true);
  } finally {
    Object.assign(page, before);
  }
});
