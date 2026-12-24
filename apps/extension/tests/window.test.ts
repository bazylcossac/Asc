import { describe, expect, mock, test } from "bun:test";
import { createTheme } from "../src/background/theme";
import { beside, covers, inside, WIDTH } from "../src/lib/placement";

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
});

describe("theme of the account", () => {
  function setup(load: () => Promise<string | undefined>, saved?: unknown) {
    const store = { saved };
    const loading = mock(load);
    const theme = createTheme({
      load: loading,
      read: async () => store.saved,
      write: async (value) => void (store.saved = value),
      clear: async () => void (store.saved = undefined),
    });
    return { theme, loading, store };
  }

  test("is loaded once and then kept", async () => {
    const { theme, loading } = setup(async () => "glacier");
    expect(await Promise.all([theme.read(), theme.read()])).toEqual(["glacier", "glacier"]);
    expect(await theme.read()).toBe("glacier");
    expect(loading).toHaveBeenCalledTimes(1);
  });

  test("an old one shows at once while a new one loads", async () => {
    const { theme, store } = setup(async () => "sakura", { name: "glacier", at: 0 });
    expect(await theme.read()).toBe("glacier");
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(store.saved).toMatchObject({ name: "sakura" });
  });

  test("without an account there is none, and nothing is kept", async () => {
    const { theme, store } = setup(async () => {
      throw new Error("NOT_CONNECTED");
    });
    expect(await theme.read()).toBeNull();
    expect(store.saved).toBeUndefined();
  });

  test("a late answer does not bring back the theme of the previous account", async () => {
    let answer: (theme: string) => void = () => {};
    const { theme, store } = setup(() => new Promise((resolve) => (answer = resolve)));
    const read = theme.read();
    await new Promise((resolve) => setTimeout(resolve, 0));
    await theme.forget();
    answer("glacier");
    await read;
    expect(store.saved).toBeUndefined();
  });
});
