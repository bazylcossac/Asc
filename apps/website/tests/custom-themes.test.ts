import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import "../../desktop/ui/theme-engine.js";

const desktop = join(import.meta.dir, "../../desktop");
/** `custom_themes.rs` is tested with the same list. */
const cases = JSON.parse(
  readFileSync(join(desktop, "src-tauri/tests/themes.json"), "utf8"),
);
const themes = (globalThis as unknown as { ascThemes: Engine }).ascThemes;
// It takes its checks from theme-engine.js, so it has to load after it.
const { readTheme } = (await import(
  join(desktop, "ui/theme-file.js")
)) as { readTheme: (text: string, name?: string) => Read };

type Theme = {
  name: string;
  appearance: "dark" | "light";
  canvas: string;
  accent: string;
  colors: Record<string, string>;
  scene?: string;
  css?: string;
};
type Read = { theme: Theme; notes: string[] };
type Engine = {
  TOKENS: string[];
  FILLS: string[];
  color: (value: unknown) => string | null;
  colors: (theme: Partial<Theme>) => Record<string, string>;
  contrast: (one: string, other: string) => number;
  faint: (theme: Partial<Theme>) => [string, string, number][];
  loads: (css: string) => string[];
};

const nightfall = {
  name: "Nightfall",
  appearance: "dark",
  canvas: "#1a1b26",
  accent: "#7aa2f7",
};
const read = (change: object, name?: string) =>
  readTheme(JSON.stringify({ ...nightfall, ...change }), name);
const refused = (change: object) => {
  try {
    read(change);
  } catch (error) {
    return String(error);
  }
  throw new Error("Asc took the theme.");
};

describe("colors of a theme", () => {
  test("the page and the app know the same ones", () => {
    expect([...themes.TOKENS].sort()).toEqual(
      [...cases.tokens, ...cases.fills].sort(),
    );
    expect(themes.FILLS).toEqual(cases.fills);
  });

  test("reads the usual ways to write a color", () => {
    for (const [text, found] of [
      ["#FFF", "#ffffff"],
      ["#1a1b26", "#1a1b26"],
      ["#1a1b26FF", "#1a1b26"],
      ["#0008", "#00000088"],
      ["rgb(26, 27, 38)", "#1a1b26"],
      ["rgb(26 27 38 / 50%)", "#1a1b2680"],
      ["rgba(26, 27, 38, .5)", "#1a1b2680"],
      ["hsl(120 100% 25%)", "#008000"],
      ["hsl(-120deg, 100%, 50%)", "#0000ff"],
      ["oklch(0.627955 0.257683 29.234)", "#ff0000"],
      ["oklch(100% 0 none)", "#ffffff"],
    ]) {
      expect(themes.color(text)).toBe(found);
    }
  });

  test("refuses everything else", () => {
    for (const text of [...cases.badColors, null, 5, {}, "#fff".repeat(40)]) {
      expect(themes.color(text)).toBeNull();
      if (typeof text === "string") {
        expect(refused({ canvas: text })).toContain("not a color");
        expect(refused({ colors: { panel: text } })).toContain("not a color");
      }
    }
  });

  test("two colors make a theme that can be read", () => {
    for (const [appearance, canvas, accent] of [
      ["dark", "#1a1b26", "#7aa2f7"],
      ["dark", "#000000", "#0000ff"],
      ["dark", "#2b0a3d", "#ffee00"],
      ["light", "#ffffff", "#ffee00"],
      ["light", "#fdf6e3", "#268bd2"],
      ["light", "#e8f5e9", "#003300"],
    ] as const) {
      const theme = { appearance, canvas, accent, colors: {} };
      expect(themes.faint(theme)).toEqual([]);
      const colors = themes.colors(theme);
      expect(Object.keys(colors).sort()).toEqual(
        ["background", ...themes.TOKENS].sort(),
      );
      for (const color of Object.values(colors)) {
        expect(themes.color(color)).toBe(color);
      }
    }
  });

  test("own colors stay, and the weak ones are named", () => {
    const theme = read({
      colors: { foreground: "#33343f", border: "#ffffff20" },
    }).theme;
    expect(themes.colors(theme).foreground).toBe("#33343f");
    expect(themes.colors(theme).border).toBe("#ffffff20");
    expect(themes.faint(theme)[0].slice(0, 2)).toContain("foreground");
    expect(themes.contrast("#000000", "#ffffff")).toBe(21);
  });
});

describe("custom CSS", () => {
  test("keeps what stays inside the theme", () => {
    for (const css of cases.safeCss) {
      expect([css, themes.loads(css)]).toEqual([css, []]);
      expect(read({ css }).notes).toEqual([]);
    }
  });

  test("leaves out what loads something, also with escapes", () => {
    for (const css of cases.unsafeCss) {
      expect([css, themes.loads(css).length > 0]).toEqual([css, true]);
      const { theme, notes } = read({ css });
      expect(theme.css).toBeUndefined();
      expect(notes).toHaveLength(1);
    }
    expect(read({ css: " ".repeat(100_000) + "a{}" }).notes).toHaveLength(1);
  });
});

describe("theme files", () => {
  test("reads the example of the documentation", () => {
    const text = readFileSync(join(desktop, "../../docs/themes.md"), "utf8");
    const [, example] = /```json\r?\n([^]*?)```/.exec(text)!;
    const { theme, notes } = readTheme(example, "nightfall.asc-theme.json");
    expect(notes).toEqual([]);
    expect(theme).toEqual({
      ...JSON.parse(example),
      version: undefined,
    });
    for (const token of [...cases.tokens, ...cases.fills]) {
      expect(text).toContain(`\`${token}\``);
    }
  });

  test("refuses files that are no theme", () => {
    for (const text of ["", "{", "[]", "null", '"dark"']) {
      expect(() => readTheme(text)).toThrow("not a theme");
    }
    expect(() => readTheme(" ".repeat(300_000))).toThrow("too large");
    expect(refused({ version: 2 })).toContain("newer version");
    expect(refused({ appearance: "blue" })).toContain("appearance");
    expect(refused({ name: " " })).toContain("name");
    expect(refused({ name: "a".repeat(49) })).toContain("name");
    expect(refused({ accent: undefined })).toContain("not a color");
  });

  test("names the colors that Asc does not have", () => {
    const { theme, notes } = read({
      colors: { panel: "#fff8", shadow: "#000", __proto__: "#000" },
      scene: "moon",
    });
    // Only fills may be see-through, so this one lies on the canvas.
    expect(theme.colors).toEqual({ panel: "#94959a" });
    expect(theme.scene).toBeUndefined();
    expect(notes).toEqual(["Left out: shadow, scene."]);
  });
});

describe("themes of T3 Code", () => {
  const css = `.dark [data-workspace-area="conversation"]{background:url("data:image/svg+xml,%3Csvg style='a{b}'/%3E") center/cover,#0b0b0c !important}
.light-only{color:red}
:root:not(.dark) [data-workspace-area="conversation"]{background:white}
.dark [data-slot="composer-host"]{background:rgba(14,14,16,.92)}`;
  const file = {
    version: 1,
    name: "Kylo",
    appearance: "dark",
    canvas: "#0b0b0c",
    accent: "#e0322a",
    colors: {
      canvas: "oklch(0.15 0.002 286)",
      surface: "#111113",
      text: "#eeeeee",
      muted: "#141416",
      secondary: "#141416",
      accentForeground: "#ffffff80",
      terminalCursor: "#ff4a3d",
    },
    css,
    syntax: { dark: { keyword: { color: "#ff0000" }, other: {} } },
    variants: { light: { canvas: "#fff" } },
  };

  test("takes over what Asc has too and names the rest", () => {
    for (const name of ["kylo.t3-theme.json", "kylo.json"]) {
      const { theme, notes } = readTheme(JSON.stringify(file), name);
      expect(theme).toEqual({
        name: "Kylo",
        appearance: "dark",
        canvas: themes.color("oklch(0.15 0.002 286)")!,
        accent: "#e0322a",
        colors: {
          panel: "#111113",
          foreground: "#eeeeee",
          // T3 Code calls a surface "muted".
          soft: "#141416",
          "primary-text": expect.stringMatching(/^#[0-9a-f]{6}$/),
          "code-keyword": "#ff0000",
        },
        css: `.workspace {\n  background:url("data:image/svg+xml,%3Csvg style='a{b}'/%3E") center/cover,#0b0b0c !important\n}`,
      });
      expect(notes).toEqual([
        "Left out: secondary, terminalCursor, custom CSS except the background of the conversation, the version for the other appearance.",
      ]);
    }
  });

  test("the smallest file works for both apps", () => {
    const { theme, notes } = readTheme(JSON.stringify(nightfall), "a.t3-theme.json");
    expect(notes).toEqual([]);
    expect(theme).toEqual(read({}).theme);
  });

  test("its CSS cannot bring in an address either", () => {
    const { theme, notes } = readTheme(
      JSON.stringify({
        ...nightfall,
        css: '[data-workspace-area="conversation"]{background:\\75 rl(https://example.com/a.png)}',
      }),
      "a.t3-theme.json",
    );
    expect(theme.css).toBeUndefined();
    expect(notes).toHaveLength(1);
  });
});
