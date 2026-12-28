import { describe, expect, test } from "bun:test";
import { clipPath, isFrameUrl, parseToPage } from "../src/lib/frame";
import manifest from "../public/manifest.json";

describe("the frame of Asc on a page", () => {
  test("only its own page counts as the frame", () => {
    const id = "a".repeat(32);
    expect(isFrameUrl(`chrome-extension://${id}/overlay.html`, id)).toBe(true);
    for (const url of [
      `chrome-extension://${id}/connect.html`,
      `chrome-extension://${"b".repeat(32)}/overlay.html`,
      "https://page.example/overlay.html",
      undefined,
    ])
      expect(isFrameUrl(url, id)).toBe(false);
  });

  test("pages can load nothing else, and not under a fixed address", () => {
    expect(manifest.web_accessible_resources).toEqual([
      { resources: ["overlay.html"], matches: ["<all_urls>"], use_dynamic_url: true },
    ]);
  });

  test("the page takes only messages it knows", () => {
    expect(parseToPage({ type: "show", boxes: [[1, 2, 3, 4, 5]] })).toEqual({
      type: "show",
      boxes: [[1, 2, 3, 4, 5]],
    });
    expect(parseToPage({ type: "show", boxes: "all" })).toEqual({ type: "show", boxes: "all" });
    for (const message of [
      null,
      { type: "run" },
      { type: "hello" },
      { type: "show" },
      { type: "show", boxes: [[1, 2, 3, 4]] },
      { type: "show", boxes: [[1, 2, 3, 4, "5) url(x"]] },
      { type: "show", boxes: [[1, 2, 3, 4, NaN]] },
    ])
      expect(parseToPage(message)).toBeUndefined();
  });

  test("shows rounded boxes, also ones smaller than their corners", () => {
    expect(clipPath([[10, 20, 100, 50, 8]])).toBe(
      'path("M18 20h84a8 8 0 0 1 8 8v34a8 8 0 0 1 -8 8h-84a8 8 0 0 1 -8 -8v-34a8 8 0 0 1 8 -8z")',
    );
    expect(clipPath([[0, 0, 10, 4, 32]])).toContain("M2 0h6a2 2");
  });
});
