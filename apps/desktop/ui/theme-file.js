/** Reads and checks theme files: those of Asc and those of T3 Code. The format is in docs/themes.md. */
import { t } from "./i18n.js";
import { sceneNames } from "./scenery.js";

const { TOKENS, FILLS, CSS_LIMIT, color, over, faint, loads } = globalThis.ascThemes;
export const NAME_LIMIT = 48;
/** A picture inside the CSS makes a file large. */
export const FILE_LIMIT = 256 * 1024;

/** The colors of T3 Code that mean the same as one of Asc. */
const T3_COLORS = {
  surface: "panel", sidebar: "sidebar", messageSurface: "message", text: "foreground", textMuted: "muted",
  border: "border", input: "edge", muted: "soft", sidebarRowHover: "hover", sidebarRowActive: "active",
  accentForeground: "primary-text", focus: "focus",
  errorForeground: "error", error: "error-bar", warningForeground: "warn", warning: "warn-bar",
};
/** Its colors of code, by the name of the token. */
const T3_CODE = { keyword: "code-keyword", string: "code-string", number: "code-number", function: "code-title", type: "code-type" };

const isObject = (value) => !!value && typeof value === "object" && !Array.isArray(value);

/** Asc has no color or feature for these, so the user learns that they are missing. */
const leftOut = (names) => names.length ? [t("Left out: {list}.", { list: names.join(", ") })] : [];

/** The parts of a style sheet at its top level, as [selector, declarations]. A picture in a string can have braces too. */
function* rules(css) {
  let [depth, start, quote, selector] = [0, 0, "", ""];
  for (let at = 0; at < css.length; at++) {
    const char = css[at];
    if (char === "\\") at++;
    else if (quote) quote = char === quote ? "" : quote;
    else if (char === '"' || char === "'") quote = char;
    else if (char === "{" && !depth++) [selector, start] = [css.slice(start, at).trim(), at + 1];
    else if (char === "}" && depth && !--depth) {
      yield [selector, css.slice(start, at).trim()];
      start = at + 1;
    }
  }
}

/** The background of the conversation is the only part of T3 Code's page that Asc has too. */
function conversationOf(css, appearance) {
  const other = appearance === "dark" ? ":root:not(.dark)" : ".dark";
  return [...rules(css)].filter(([selector]) => /^(?:\S+\s+)?\[data-workspace-area=["']?conversation["']?\]$/.test(selector) && !selector.startsWith(other + " "))
    .map(([, body]) => `.workspace {\n  ${body}\n}`).join("\n");
}

function fromT3(file) {
  const { colors = {}, css, variants, syntax } = file;
  const theme = { ...file, canvas: colors.canvas ?? file.canvas, accent: colors.accent ?? file.accent, colors: {}, scene: undefined, css: undefined };
  const missing = [];
  let extra = false;
  for (const [name, value] of Object.entries(colors)) {
    if (Object.hasOwn(T3_COLORS, name)) theme.colors[T3_COLORS[name]] = value;
    else if (name !== "canvas" && name !== "accent") extra = true;
  }
  // Their names say nothing to the user.
  if (extra) missing.push(t("colors that only T3 Code has"));
  // T3 Code has two names for quiet text.
  theme.colors.muted ??= colors.mutedForeground;
  if (theme.colors.muted === undefined) delete theme.colors.muted;
  for (const [name, style] of Object.entries(isObject(syntax?.[file.appearance]) ? syntax[file.appearance] : {})) {
    if (Object.hasOwn(T3_CODE, name) && isObject(style) && style.color) theme.colors[T3_CODE[name]] = style.color;
  }
  if (typeof css === "string" && css.trim()) {
    theme.css = conversationOf(css, file.appearance) || undefined;
    const whole = [...rules(css)].length === (theme.css?.match(/^\.workspace \{$/gm) ?? []).length;
    if (!whole) missing.push(theme.css ? t("custom CSS except the background of the conversation") : t("custom CSS"));
  }
  if (isObject(variants) && Object.keys(variants).length) missing.push(t("the version for the other appearance"));
  return { theme, missing };
}

/** The end of the name decides. Other files are from T3 Code when they have a color that only it knows. */
const isT3 = (file, fileName) => /\.t3-theme\.json$/i.test(fileName)
  || !/\.asc-theme\.json$/i.test(fileName) && Object.keys(isObject(file.colors) ? file.colors : {}).some((name) => !TOKENS.includes(name) && (Object.hasOwn(T3_COLORS, name) || name === "canvas" || name === "chrome"));

/**
 * Turns the text of a file into a theme that Asc can save. Throws a text for the user when the file
 * is no theme. `notes` say what is not in the result.
 */
export function readTheme(text, fileName = "") {
  if (text.length > FILE_LIMIT) throw t("This theme file is too large.");
  let file;
  try {
    file = JSON.parse(text);
  } catch {
    throw t("This file is not a theme.");
  }
  if (!isObject(file)) throw t("This file is not a theme.");
  if (file.version !== undefined && file.version !== 1) throw t("This theme is from a newer version of Asc.");
  if (!["dark", "light"].includes(file.appearance)) throw t("The theme needs “appearance”: “dark” or “light”.");
  const { theme: source, missing } = isT3(file, fileName) ? fromT3(file) : { theme: file, missing: [] };
  const name = typeof source.name === "string" ? source.name.replace(/\p{Cc}/gu, " ").trim() : "";
  if (!name || name.length > NAME_LIMIT) throw t("The theme needs a name of up to {count} characters.", { count: NAME_LIMIT });
  const seed = (key) => {
    const found = color(source[key]);
    if (!found) throw t("“{value}” is not a color that Asc can read.", { value: `${key}: ${String(source[key]).slice(0, 60)}` });
    return found.slice(0, 7);
  };
  const theme = { name, appearance: file.appearance, canvas: seed("canvas"), accent: seed("accent"), colors: {} };
  for (const [token, value] of Object.entries(isObject(source.colors) ? source.colors : {})) {
    if (!TOKENS.includes(token)) {
      missing.push(token.slice(0, 40));
      continue;
    }
    const found = color(value);
    if (!found) throw t("“{value}” is not a color that Asc can read.", { value: `${token}: ${String(value).slice(0, 60)}` });
    // Only fills may be see-through.
    theme.colors[token] = FILLS.includes(token) ? found : over(found, theme.canvas);
  }
  if (sceneNames.includes(source.scene)) theme.scene = source.scene;
  else if (source.scene != null) missing.push("scene");
  const notes = leftOut(missing);
  if (typeof source.css === "string" && source.css.trim()) {
    const blocked = loads(source.css);
    if (source.css.length > CSS_LIMIT) notes.push(t("The custom CSS is too long, so it is left out."));
    else if (blocked.length) notes.push(t("The custom CSS is left out, because it can load something from outside the theme: {list}.", { list: blocked.join(", ") }));
    else theme.css = source.css;
  }
  return { theme, notes };
}

/*
 * What a model writes. A picture would fill the whole request, so the model only sees and writes
 * names: "asc:picture-1" for the pictures of the user and "asc:kept-1" for those in the draft.
 */
const PICTURE = /url\(\s*(?:"data:image\/(?:\\[^]|[^"\\])*"|'data:image\/(?:\\[^]|[^'\\])*'|data:image\/[^\s"')]*)\s*\)/gi;
const NAMED = /url\(\s*["']?asc:((?:picture|kept)-\d+)["']?\s*\)/gi;
/** A short picture, such as a pattern, stays, so the model can change it. */
const SHORT = 2_000;

/** The draft as the model gets it, and the pictures that `readReply` puts back. */
export function packTheme({ id, ...theme }) {
  const kept = {};
  const css = theme.css?.replace(PICTURE, (picture) => {
    if (picture.length <= SHORT) return picture;
    const name = `kept-${Object.keys(kept).length + 1}`;
    kept[name] = picture;
    return `url("asc:${name}")`;
  });
  return { text: JSON.stringify(css ? { ...theme, css } : theme), kept };
}

/** The numbers of the user's pictures that a reply puts into the theme, from 1. */
export const usedPictures = (reply) => [...new Set([...reply.matchAll(/asc:picture-(\d+)/g)].map((found) => Number(found[1])))];

/**
 * Reads the theme that a model wrote. `pictures` has the `url(…)` of every name. The model can get
 * a detail wrong, so a color that Asc cannot use or read well is made by Asc instead.
 */
export function readReply(reply, pictures = {}) {
  const failed = () => t("The model did not write a theme. Try again or describe it in another way.");
  let file;
  try {
    file = JSON.parse(reply.slice(reply.indexOf("{"), reply.lastIndexOf("}") + 1));
  } catch {
    throw failed();
  }
  if (!isObject(file) || !color(file.canvas) || !color(file.accent)) throw failed();
  const colors = Object.entries(isObject(file.colors) ? file.colors : {}).filter(([token, value]) => TOKENS.includes(token) && color(value));
  const css = typeof file.css === "string" ? file.css.replace(NAMED, (_, name) => Object.hasOwn(pictures, name) ? pictures[name] : "none") : undefined;
  const { theme, notes } = readTheme(JSON.stringify({
    name: String(file.name ?? "").trim().slice(0, NAME_LIMIT).trim() || t("My theme"),
    appearance: file.appearance, canvas: file.canvas, accent: file.accent, colors: Object.fromEntries(colors), css,
    ...(sceneNames.includes(file.scene) ? { scene: file.scene } : {}),
  }), "reply.asc-theme.json");
  // First the text, then what it lies on.
  for (const part of [0, 1]) for (const pair of faint(theme)) delete theme.colors[pair[part]];
  return { theme, notes };
}
