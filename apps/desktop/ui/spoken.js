/** Turns a reply into text for a voice, and picks the voice. reading.js does the speaking. */
import { decode, read } from "./markdown.js";

/** Also one that a stopped reply cut off. A voice only makes a pause there. */
const SECRET = /\[\[secret:[^\]\s]*(?:\]\])?/gi;
const ADDRESS = /(?:\b[a-z][a-z\d+.-]{0,20}:\/\/|\bwww\.)[!-~]*[\w/~#=&%-]/gi;
const EMOJI = /[\p{Extended_Pictographic}\u200d\u20e3\ufe0f]/gu;
/** A formula that takes longer to hear is better read on the screen. */
const LONGEST_FORMULA = 40;
const SIGNS = { cdot: "·", times: "×", div: "÷", pm: "±", le: "≤", leq: "≤", ge: "≥", geq: "≥", ne: "≠", neq: "≠", approx: "≈", infty: "∞", to: "→", rightarrow: "→" };

function formula({ tex, display }) {
  if (display || /\\begin(?![a-z])/i.test(tex)) return "…";
  const text = tex
    .replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, "$1 / $2")
    .replace(/\\(?:text|math|operatorname|left|right|q?quad|displaystyle)[a-z]*/g, " ")
    // The name of a Greek letter or a function is also how it is read.
    .replace(/\\([a-z]+)/gi, (_, name) => ` ${SIGNS[name] ?? name} `)
    .replace(/\^\{?([23])(?!\d)\}?/g, (_, power) => power === "2" ? "²" : "³")
    .replace(/\\[^a-z]|[{}_]/gi, " ")
    .replace(/\s+/g, " ").trim();
  return text.length > LONGEST_FORMULA ? "…" : text;
}

function inline(tokens = []) {
  return tokens.map((token) => {
    switch (token.type) {
      case "math": return formula(token);
      case "br": return "\n";
      case "checkbox": return "";
      case "html": return token.raw.replace(/<[^>]*>/g, " ");
      case "image":
      case "codespan": return token.text;
      default: return token.tokens ? inline(token.tokens) : decode(token.text ?? token.raw);
    }
  }).join("");
}

/** Each block becomes a line. Code and formulas with a line of their own are left out. */
function lines(tokens = []) {
  return tokens.flatMap((token) => {
    switch (token.type) {
      case "space":
      case "def":
      case "hr":
      case "math":
      case "code": return [];
      case "blockquote": return lines(token.tokens);
      case "list": return token.items.flatMap((item, index) => {
        const [first, ...rest] = lines(item.tokens);
        if (!first) return [];
        return [token.ordered ? `${(token.start || 1) + index}. ${first}` : first, ...rest];
      });
      case "table": return [token.header, ...token.rows].map((cells) => cells.map((cell) => inline(cell.tokens)).filter(Boolean).join(", "));
      default: return inline([token]);
    }
  }).map((line) => {
    const text = line.replace(ADDRESS, "").replace(EMOJI, "").replace(/\(\s*\)/g, "").replace(/[ \t]+/g, " ").trim();
    if (!/[\p{L}\p{N}]/u.test(text)) return "";
    // A heading or an item of a list has no period, and the voice would run on.
    return /[.!?…:;,。！？：；，、]["'”’»)\]]*$/.test(text) ? text : text + ".";
  }).filter(Boolean);
}

/** What a voice reads of a reply. It is empty when the reply is only code, for example. */
export const spoken = (text) => lines(read(text.replace(SECRET, "…"))).join("\n");

/** Writing systems, with the share of the letters that tells the language. */
const SCRIPTS = [
  ["ja", /[\p{Script=Hiragana}\p{Script=Katakana}]/gu, .2],
  ["zh", /\p{Script=Han}/gu, .2],
  ["ko", /\p{Script=Hangul}/gu, .2],
  ["uk", /[іїєґ]/gi, .03],
  ["ru", /\p{Script=Cyrillic}/gu, .2],
];
const COMMON = {
  en: "the and is of to in that it for with you are this not can",
  pl: "i w z na nie się jest to że do jak oraz dla lub tak",
  de: "der die das und ist nicht ein eine zu mit auf für den sie ich",
  es: "el la los las de que y en un una es por para con no",
  fr: "le la les et est des un une dans pour que pas vous de du",
};
const MARKS = { pl: /[ąćęłńśźż]/, de: /[äöüß]/, es: /ñ/, fr: /[àâçèêëîïôûœ]/ };

/** Guesses the language of a text from its letters and most common words. */
export function languageOf(text, fallback) {
  const letters = text.match(/\p{L}/gu)?.length || 1;
  for (const [code, script, share] of SCRIPTS) if ((text.match(script)?.length || 0) / letters > share) return code;
  const words = text.toLowerCase().match(/\p{L}+/gu) || [];
  let best = fallback;
  let most = 0;
  // The language of the page goes first, so it wins a draw.
  for (const code of new Set([fallback, ...Object.keys(COMMON)])) {
    const common = new Set(COMMON[code]?.split(" "));
    const count = words.filter((word) => common.has(word) || MARKS[code]?.test(word)).length;
    if (count > most) [best, most] = [code, count];
  }
  return best;
}

const tag = (lang) => lang.replaceAll("_", "-").toLowerCase();

/** The voice for a language, or else the default one. `tags` are the languages of the system. */
export function pickVoice(voices, code, tags = []) {
  // Any other voice sends the text to a server.
  const local = voices.filter(({ localService }) => localService === true);
  const fitting = local.filter(({ lang }) => tag(lang).split("-")[0] === code);
  const pool = fitting.length ? fitting : local;
  const preferred = pool.filter((voice) => voice.default);
  const choice = preferred.length ? preferred : pool;
  const usual = `${code}-${new Intl.Locale(code).maximize().region}`;
  return [...tags, usual].map((wanted) => choice.find(({ lang }) => tag(lang) === tag(wanted))).find(Boolean) ?? choice[0];
}

/** Some voices stop in the middle of a longer text. */
const LONGEST = 160;
const PIECES = new RegExp(`[^]{1,${LONGEST - 1}}(?:[\\s,，、]|$)|[^]{1,${LONGEST}}`, "gu");

/** Splits a text into pieces of whole sentences where they fit. */
export function split(text, code) {
  const parts = [];
  for (const { segment } of new Intl.Segmenter(code, { granularity: "sentence" }).segment(text)) {
    for (const piece of segment.match(PIECES)) {
      if (parts.length && (parts.at(-1) + piece).length <= LONGEST) parts[parts.length - 1] += piece;
      else parts.push(piece);
    }
  }
  return parts.map((part) => part.trim()).filter(Boolean);
}
