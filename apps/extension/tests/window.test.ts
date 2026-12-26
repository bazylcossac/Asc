import { describe, expect, mock, test } from "bun:test";
import type { WindowSettings } from "@asc/contracts";
import { createSettings } from "../src/background/settings";
import { splitQuote, withQuote } from "../../desktop/ui/quote.js";
import { apart, beside, chosen, covers, inside, WIDTH } from "../src/lib/placement";

const view = { width: 1280, height: 800 };
const card = { width: WIDTH, height: 162 };
const region = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });

describe("place of the card", () => {
  test("next to the region, where it fits", () => {
    expect(beside(region(100, 200, 300, 100), card, view)).toEqual({ x: 418, y: 200 });
    expect(beside(region(800, 200, 300, 100), card, view)).toEqual({ x: 342, y: 200 });
    expect(beside(region(300, 50, 700, 200), card, view)).toEqual({ x: 300, y: 268 });
  });

  test("in the farthest corner when the region is too large", () => {
    expect(beside(region(100, 300, 900, 480), card, view)).toEqual({ x: 826, y: 14 });
    expect(beside(region(0, 0, 1280, 800), card, view)).toEqual({ x: 826, y: 624 });
  });

  test("a card that grows or loses room stays in sight", () => {
    expect(inside({ x: 400, y: 700 }, { width: WIDTH, height: 500 }, view)).toEqual({ x: 400, y: 286 });
    expect(inside({ x: 900, y: 20 }, card, { width: 400, height: 100 })).toEqual({ x: 14, y: 14 });
  });

  test("only a covered region moves an open card", () => {
    expect(covers({ x: 100, y: 100 }, card, region(500, 200, 100, 100))).toBe(true);
    expect(covers({ x: 100, y: 100 }, card, region(600, 200, 100, 100))).toBe(false);
  });

  test("where the user wants it, on every size of the page", () => {
    const place = (x: number, y: number) => chosen({ screen: 2, x, y }, view);
    expect(place(1, 0)).toEqual({ x: 826, y: 14 });
    expect(place(0, 1)).toEqual({ x: 14, y: 624 });
    expect(place(0.5, 0.5)).toEqual({ x: 420, y: 319 });
    expect(chosen({ screen: 0, x: 1, y: 1 }, { width: 300, height: 100 })).toEqual({ x: 14, y: 14 });
  });

  test("a step away from another card", () => {
    const point = { x: 100, y: 100 };
    expect(apart(point, [], card, view)).toEqual(point);
    expect(apart(point, [{ x: 500, y: 100 }], card, view)).toEqual(point);
    expect(apart(point, [{ x: 128, y: 128 }, point], card, view)).toEqual({ x: 156, y: 156 });
    expect(apart({ x: 826, y: 624 }, [{ x: 826, y: 624 }], card, view)).toEqual({ x: 798, y: 596 });
  });
});

describe("settings of the window on a page", () => {
  const places = { automatic: false, spots: [{ screen: 0, x: 1, y: 0 }] };
  function setup(load: () => Promise<unknown>, saved?: unknown) {
    const store = { saved };
    const loading = mock(load);
    const settings = createSettings({
      load: loading,
      read: async () => store.saved,
      write: async (value) => void (store.saved = value),
      clear: async () => void (store.saved = undefined),
      waitMs: 20,
    });
    return { settings, loading, store };
  }

  test("are only what the window needs and can read", async () => {
    const { settings, loading } = setup(async () => ({
      theme: "glacier",
      places,
      nextCapture: "sometimes",
      favorites: ["codex:x"],
      "from the future": 1,
    }));
    const values = { theme: "glacier", places } as WindowSettings;
    expect(await Promise.all([settings.read(), settings.read()])).toEqual([values, values]);
    expect(await settings.read()).toEqual(values);
    expect(loading).toHaveBeenCalledTimes(1);
  });

  test("a change in the dashboard counts at the next capture", async () => {
    const { settings } = setup(async () => ({ theme: "sakura" }), { values: { theme: "glacier" }, at: Date.now() - 6000 });
    expect(await settings.read()).toEqual({ theme: "sakura" });
  });

  test("the last known ones serve a slow or missing server", async () => {
    const saved = { values: { theme: "glacier", places }, at: 0 };
    const slow = setup(() => new Promise(() => {}), saved);
    expect(await slow.settings.read()).toEqual(saved.values as WindowSettings);
    const offline = setup(async () => {
      throw new Error("offline");
    }, saved);
    expect(await offline.settings.read()).toEqual(saved.values as WindowSettings);
    expect(offline.store.saved).toEqual(saved);
  });

  test("without an account there are none, and nothing is kept", async () => {
    const { settings, store } = setup(async () => {
      throw new Error("NOT_CONNECTED");
    });
    expect(await settings.read()).toEqual({});
    expect(store.saved).toBeUndefined();
  });

  test("a late answer does not bring back the settings of the previous account", async () => {
    let answer: (values: unknown) => void = () => {};
    const { settings, store } = setup(() => new Promise((resolve) => (answer = resolve)));
    const read = settings.read();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await settings.forget();
    answer({ theme: "glacier" });
    await read;
    expect(store.saved).toBeUndefined();
  });
});

describe("reply to a part of an answer", () => {
  test("the message brings the quote and shows it apart from the question", () => {
    const quote = "First line\n\n- a\n  - b";
    const message = withQuote(quote, "What is > b?\n> this");
    expect(message).toBe("> First line\n>\n> - a\n>   - b\n\nWhat is > b?\n> this");
    expect(splitQuote(message)).toEqual({ quote, text: "What is > b?\n> this" });
  });

  test("other messages stay as they are", () => {
    expect(withQuote("", "Why?")).toBe("Why?");
    for (const text of ["Why?", ">:( it broke", "a\n> b", "  indented"])
      expect(splitQuote(text)).toEqual({ quote: "", text });
  });
});
