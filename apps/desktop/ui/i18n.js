/**
 * Texts in the language of the user. The English text is the key, so the code stays readable
 * and a missing translation shows in English. The translations are in lang/, and language.js
 * loads the one that is used. Without it, as in the browser extension, everything is English.
 */

/** Every language names itself. */
export const languages = { en: "English", de: "Deutsch", es: "Español", fr: "Français", pl: "Polski", ja: "日本語", zh: "简体中文" };

/** The keys have the plural, so English needs only the singular. */
const english = {
  "{count} actions": { one: "{count} action" },
  "{count} days": { one: "{count} day" },
  "{count} hours": { one: "{count} hour" },
  "{count} minutes": { one: "{count} minute" },
  "{count} pages": { one: "{count} page" },
  "{count} places": { one: "{count} place" },
  "{count} replies": { one: "{count} reply" },
  "The {count} messages after this question will be removed.": { one: "The message after this question will be removed." },
  "“{title}” and its {count} screenshots will be removed from this computer. You cannot undo this.":
    { one: "“{title}” and its screenshot will be removed from this computer. You cannot undo this." },
};

/** The first of these languages that Asc knows. A tag can name a region too, as in "pl-PL". */
export const pickLanguage = (tags) =>
  tags.map((tag) => String(tag).toLowerCase().split("-")[0]).find((code) => Object.hasOwn(languages, code)) || "en";

const own = (map, key) => map && Object.hasOwn(map, key) ? map[key] : undefined;

/** Makes a `t` for a language. `{name}` in a text stands for a value, and `count` picks the plural. */
export function translator(words, code) {
  return (text, values = {}) => {
    let found = own(words, text) ?? own(english, text) ?? text;
    if (typeof found === "object") found = found[new Intl.PluralRules(code).select(values.count)] ?? found.other ?? text;
    return found.replace(/\{(\w+)\}/g, (match, name) => String(own(values, name) ?? match));
  };
}

/** The language of the page, which language.js has set. */
export const language = () => pickLanguage([globalThis.document?.documentElement.lang]);
const words = () => own(globalThis.ascWords, language());
export const t = (text, values) => translator(words(), language())(text, values);

/** For dates and numbers. The system can name a region of the same language. */
export const locale = () => navigator.languages.find((tag) => pickLanguage([tag]) === language()) || document.documentElement.lang;

/** A text with elements in it: gives its pieces, with a node in the place of each `{name}`. */
export const pieces = (text, nodes) => t(text).split(/(\{\w+\})/).filter(Boolean)
  .flatMap((part) => own(nodes, part.slice(1, -1)) ?? part);

/** The texts with values, as patterns. The most specific one is first. */
const patterns = new Map();
function patternsOf(code, all) {
  if (!patterns.has(code)) {
    const plain = (key) => key.replace(/\{\w+\}/g, "").length;
    patterns.set(code, Object.keys(all).filter((key) => key.includes("{")).sort((a, b) => plain(b) - plain(a)).map((key) => {
      const names = [...key.matchAll(/\{(\w+)\}/g)].map(([, name]) => name);
      const source = key.split(/\{\w+\}/).map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
      const values = names.map((name) => name === "count" ? "(\\d+)" : "([^]+)");
      return { key, names, form: new RegExp(`^${source.map((part, index) => part + (values[index] ?? "")).join("")}$`) };
    }));
  }
  return patterns.get(code);
}

/**
 * Translates a message that arrives in English, such as an error of the Rust code, the connector
 * or the server. Its values are already filled in, so the texts work as patterns.
 */
export function told(message) {
  const text = String(message);
  const all = words();
  if (!all || !text) return text;
  if (own(all, text) !== undefined) return t(text);
  for (const { key, names, form } of patternsOf(language(), all)) {
    const found = form.exec(text);
    if (!found) continue;
    return t(key, Object.fromEntries(names.map((name, index) =>
      [name, name === "count" ? Number(found[index + 1]) : told(found[index + 1])])));
  }
  return text;
}

/** Translates the texts of the HTML. Spaces around a text stay, because elements stand next to it. */
export function translatePage(root = document.documentElement) {
  const all = words();
  if (all) {
    const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    while (texts.nextNode()) {
      const { data } = texts.currentNode;
      const text = data.trim().replace(/\s+/g, " ");
      if (text && own(all, text) !== undefined) texts.currentNode.data = data.replace(/\S(?:[^]*\S)?/, () => t(text));
    }
    for (const name of ["title", "aria-label", "placeholder"]) {
      for (const item of root.querySelectorAll(`[${name}]`)) item.setAttribute(name, t(item.getAttribute(name)));
    }
  }
  delete document.documentElement.dataset.translating;
}
