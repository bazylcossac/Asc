import { describe, expect, test } from "bun:test";
import { legalContact, OPERATOR, readLegal } from "../legal";

describe("legal pages", () => {
  test("both languages have the same sections", () => {
    for (const name of ["privacy", "terms"] as const) {
      const en = readLegal(name, "en").legal;
      const pl = readLegal(name, "pl").legal;
      expect(pl.sections.map(({ text }) => text.length)).toEqual(
        en.sections.map(({ text }) => text.length),
      );
      for (const legal of [en, pl])
        expect(JSON.stringify(legal).split("{operator}")).toHaveLength(2);
    }
  });

  test("other languages get English", () => {
    for (const language of ["de", "constructor", ""])
      expect(readLegal("terms", language).language).toBe("en");
  });

  test("an email address replaces the profile of the operator", () => {
    expect(legalContact("privacy@asc.example").href).toBe("mailto:privacy@asc.example");
    expect(legalContact("")).toBe(OPERATOR);
  });
});
