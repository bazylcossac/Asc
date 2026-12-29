import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { RPC_ERRORS } from "@asc/contracts";
import {
  languages,
  pickLanguage,
  told,
  translator,
} from "../../desktop/ui/i18n.js";
import { sceneTexts } from "../../desktop/ui/scenery.js";
import type { Words } from "../lang";

const site = join(import.meta.dir, "..");
const ui = join(site, "../desktop/ui");
const web = join(site, "features/Dashboard/web");
const codes = Object.keys(languages).filter((code) => code !== "en");

const app: Record<string, Words> = {};
const own: Record<string, Words> = {};
for (const code of codes) {
  app[code] = (await import(`${ui}/lang/${code}.js`)).default;
  own[code] = (await import(`${site}/lang/${code}.ts`)).default;
}

const sources = (folder: string, ending: RegExp) =>
  readdirSync(folder)
    .filter((name) => ending.test(name))
    .map((name) => readFileSync(join(folder, name), "utf8"));
const find = (texts: string[], pattern: RegExp) =>
  texts.flatMap((text) => [...text.matchAll(pattern)].map((found) => found[1]));
/** The first argument of the functions that translate. */
const CALLS = /\b(?:t|pieces|rich|withPaste)\(\s*("(?:[^"\\]|\\.)*")/g;
const called = (texts: string[]) =>
  find(texts, CALLS).map((text) => JSON.parse(text) as string);

/** Names and keys that are the same in every language. */
const NAMES =
  /^(?:Asc|Asc Desktop|Codex|Claude Code|OpenRouter|Kilo Code|Liquid Glass|macOS|Esc|Tab|Ctrl.*)$/;
const pages = sources(ui, /\.html$/).map((page) =>
  page.replace(/<!--[^]*?-->/g, ""),
);
const written = [
  ...find(pages, />([^<>]+)</g),
  ...find(pages, /\s(?:title|aria-label|placeholder)="([^"]+)"/g),
]
  .map((text) => text.trim().replace(/\s+/g, " "))
  .filter((text) => /[a-z]{2}/i.test(text) && !NAMES.test(text));

const appTexts = [
  ...new Set([
    ...called([...sources(ui, /\.js$/), ...sources(web, /\.ts$/)]),
    ...find(sources(web, /^setup\.ts$/), /open: "([^"]+)"/g),
    ...written,
    ...sceneTexts,
    ...Object.values(RPC_ERRORS),
  ]),
].filter((text) => text && !NAMES.test(text));

const siteFiles = ["app", "components", "features/Connect"].flatMap((folder) =>
  (readdirSync(join(site, folder), { recursive: true }) as string[])
    .filter((name) => name.endsWith(".tsx"))
    .map((name) => readFileSync(join(site, folder, name), "utf8")),
);
siteFiles.push(...sources(join(site, "utils"), /^sign-in-methods\.ts$/));
const siteTexts = [
  ...new Set([
    ...called(siteFiles),
    ...find(siteFiles, /<T>([^<]+)<\/T>/g),
    // A status or an error is kept in English and translated when it shows.
    ...find(siteFiles, /"([A-Z][^"\n]* [^"\n]*[.…?])"/g),
  ]),
];

const placeholders = (text: string) =>
  [...new Set(text.match(/\{\w+\}/g) ?? [])].sort().join();

describe("translations", () => {
  test("the texts are found", () => {
    expect(appTexts.length).toBeGreaterThan(400);
    expect(siteTexts.length).toBeGreaterThan(60);
    expect(codes).toEqual(["de", "es", "fr", "pl", "ja", "zh"]);
  });

  for (const code of codes) {
    test(`${code} has every text`, () => {
      expect(appTexts.filter((text) => !(text in app[code]))).toEqual([]);
      expect(
        siteTexts.filter((text) => !(text in own[code]) && !(text in app[code])),
      ).toEqual([]);
      expect(Object.keys(app[code])).toEqual(Object.keys(app.pl));
      expect(Object.keys(own[code])).toEqual(Object.keys(own.pl));
    });

    test(`${code} keeps the values of every text`, () => {
      const plural = new Intl.PluralRules(code);
      for (const [text, found] of [
        ...Object.entries(app[code]),
        ...Object.entries(own[code]),
      ]) {
        if (typeof found === "string") {
          expect(placeholders(found)).toBe(placeholders(text));
          continue;
        }
        expect(found.other).toBeString();
        for (const count of [0, 1, 2, 5, 22]) {
          expect(found).toHaveProperty(plural.select(count));
        }
        for (const [form, words] of Object.entries(found)) {
          // "and its screenshot" has no need for the number.
          const expected = form === "one" && !words.includes("{count}")
            ? text.replace("{count}", "")
            : text;
          expect(placeholders(words)).toBe(placeholders(expected));
        }
      }
    });
  }

  test("a tag of a system or a browser gives a language", () => {
    expect(pickLanguage(["pl-PL", "en-US"])).toBe("pl");
    expect(pickLanguage(["zh-Hant-TW"])).toBe("zh");
    expect(pickLanguage(["nl", "de-AT"])).toBe("de");
    expect(pickLanguage(["", "constructor"])).toBe("en");
    expect(pickLanguage([])).toBe("en");
  });

  test("a count picks the form of the word", () => {
    const pl = translator(app.pl, "pl");
    expect([1, 3, 5, 22].map((count) => pl("{count} hours", { count }))).toEqual([
      "1 godzina",
      "3 godziny",
      "5 godzin",
      "22 godziny",
    ]);
    const en = translator({}, "en");
    expect(en("{count} hours", { count: 1 })).toBe("1 hour");
    expect(en("{count} hours", { count: 2 })).toBe("2 hours");
    expect(en("Not translated yet")).toBe("Not translated yet");
  });

  test("a message that arrives in English is translated with its values", () => {
    const page = globalThis as { document?: unknown };
    const before = page.document;
    page.document = { documentElement: { lang: "pl" } };
    try {
      expect(told("Asc is closed.")).toBe("Asc jest zamknięty.");
      expect(told("Attach up to 8 images.")).toBe("Dołącz do 8 obrazów.");
      expect(told("5 hours")).toBe("5 godzin");
      expect(
        told("Allow Asc to use the microphone in System Settings → Privacy & Security, then try again."),
      ).toContain("na użycie mikrofonu w");
      expect(told("Could not install the update: disk full")).toBe(
        "Nie udało się zainstalować aktualizacji: disk full",
      );
      expect(told("Something new from a CLI")).toBe("Something new from a CLI");
    } finally {
      page.document = before;
    }
  });
});
