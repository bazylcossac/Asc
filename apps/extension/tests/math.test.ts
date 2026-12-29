import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import manifest from "../public/manifest.json";
import { desktopParts } from "../build-settings";

const vendor = join(import.meta.dir, "../../desktop/ui/vendor");

test("a script has only characters that Chrome accepts", () => {
  const bundle = { "inject.js": { type: "chunk", code: 'x="[a-\uffff]"' } };
  (desktopParts.generateBundle as (options: unknown, bundle: unknown) => void)(null, bundle);
  expect(bundle["inject.js"].code).toBe(String.raw`x="[a-\uffff]"`);
});

test("a page cannot load the fonts, and the frame has a file for each of them", () => {
  const shared = manifest.web_accessible_resources.flatMap(({ resources }) => resources);
  expect(shared).toEqual(["overlay.html"]);
  const css = readFileSync(join(vendor, "katex-fonts.css"), "utf8");
  const files = [...css.matchAll(/url\((.*?)\)/g)].map(([, file]) => file);
  expect(files.length).toBe(20);
  for (const file of files) expect(existsSync(join(vendor, file))).toBe(true);
});
