import { Marked } from "./vendor/marked.esm.js";
import { __renderToDomTree as typeset } from "./vendor/katex.esm.js";

const CLOSE = { "$$": "$$", "$": "$", "\\(": "\\)", "\\[": "\\]" };
/** A longer formula stays text. It also bounds the search for the end of each one. */
const LONGEST = 5000;

/** Finds where a formula ends. -1 means that it is none, and undefined that its end is missing. */
function endOf(src, from, close) {
  // An escaped character is one step, so `\$` and the `\\` of a matrix end nothing.
  const stops = /\\[^]|[$`]|\n[ \t]*(?=\n)/g;
  stops.lastIndex = from;
  for (let stop; (stop = stops.exec(src)) && stop.index - from <= LONGEST;) {
    const [found] = stop;
    if (found === close || (found === "$" && close === "$$" && src[stop.index + 1] === "$")) return stop.index;
    // Code or a blank line ends the paragraph of the formula.
    if (found === "`" || found[0] === "\n") return -1;
  }
  return src.length - from > LONGEST ? -1 : undefined;
}

/** Tells `$x$` from prices, as in "$5 and $10", and from names, as in "$HOME/bin:$PATH". */
function isDollarMath(tex, after) {
  if (/^\s|\s$/.test(tex) || /^\d/.test(after)) return false;
  if (/^[\d.,]+\s+[a-z]{2}/i.test(tex)) return false;
  return !/^[a-z]/i.test(after) || (/[\w)\]}!']$/.test(tex) && !/^[a-z_]{2}/i.test(tex));
}

/** Reads the formula at the start of `src`. Without `end` it can still grow into one. */
function take(src, before = "") {
  const open = /^(?:\$\$?|\\[([])/.exec(src)?.[0];
  // "US$5" is a price, but the dollar of `\$` is only a sign before the formula.
  if (!open || (open[0] === "$" && /[a-z\d]$|(?:^|[^\\])\$$/i.test(before))) return;
  const end = endOf(src, open.length, CLOSE[open]);
  if (end === -1) return;
  const tex = src.slice(open.length, end);
  if (end === undefined) {
    // Text that only begins with a dollar must not lose its Markdown while it grows.
    const text = open === "$" && /^(?:[\s\d]|$)|\n|[a-z]{2,} [a-z]{2,}/i.test(tex);
    return text ? undefined : { open };
  }
  const raw = src.slice(0, end + open.length);
  const after = src.slice(raw.length, raw.length + 1);
  if (!tex.trim() || (open === "$" && !isDollarMath(tex, after))) return;
  // `\[1\]` and `\[text\](address)` are brackets that only look like a formula.
  if (open === "\\[" && (/^\s*\d+\s*$/.test(tex) || after === "(")) return;
  return { open, end, raw, tex, display: open === "$$" || open === "\\[" };
}

/** Changes the formulas in a text and leaves code and escaped characters alone. */
function changeMath(src, change) {
  if (!/\$|\\[([]/.test(src)) return src;
  const marks = /`+|\\[^]|\$/g;
  let changed = "";
  let copied = 0;
  for (let mark; (mark = marks.exec(src));) {
    const { index } = mark;
    if (mark[0][0] === "`") {
      const closing = new RegExp("(?<!`)" + mark[0] + "(?!`)", "g");
      closing.lastIndex = marks.lastIndex;
      if (closing.exec(src)) marks.lastIndex = closing.lastIndex;
      continue;
    }
    const raw = take(src.slice(index, index + LONGEST + 8), src.slice(Math.max(0, index - 2), index))?.raw;
    if (!raw) continue;
    changed += src.slice(copied, index) + change(raw);
    copied = marks.lastIndex = index + raw.length;
  }
  return changed + src.slice(copied);
}

/** Stands for a `|` of a formula in a table, where it would start the next cell. */
const PIPE = "\uE07C";
const withPipes = (text) => text.replaceAll(PIPE, "|");
const cells = (row) => row.trim().replace(/^\||(?<!\\)\|$/g, "").split(/(?<!\\)\|/).length;

const table = {
  name: "table",
  level: "block",
  tokenizer(src) {
    const [head, line, ...rows] = src.split(/\n[ \t]*(?:\n|$)/, 1)[0].split("\n");
    if (!line || !/^[ \t]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/.test(line)) return;
    const columns = cells(line);
    // "$a | b$" can also be two cells, so only a row with too many of them changes.
    const fit = (row) => cells(row) > columns ? changeMath(row, (raw) => raw.replace(/(?<!\\)\|/g, PIPE)) : row;
    const changed = [fit(head), line, ...rows.map(fit)].join("\n");
    if (!changed.includes(PIPE)) return;
    const token = this.lexer.tokenizer.table(changed + src.slice(changed.length));
    return token && { ...token, raw: src.slice(0, token.raw.length) };
  },
};

/** Reads a formula that begins a line and has the line to itself, or that has several lines. */
function takeLines(src, growing) {
  const indent = /^ {0,3}(?=\$\$|\\\[)/.exec(src)?.[0].length;
  const math = indent === undefined ? undefined : take(src.slice(indent));
  if (!math?.raw) return math && growing && growing(src) ? { raw: src } : undefined;
  const rest = /^[^\n]*(?:\n|$)/.exec(src.slice(indent + math.raw.length))[0];
  const alone = !rest.trim();
  if (alone || math.raw.includes("\n")) return { math, alone, raw: src.slice(0, indent + math.raw.length + rest.length) };
}

/** A line with only "=" or "- b" in a formula would otherwise make a heading or a list. */
const blockMath = (growing) => {
  const start = (src) => {
    const end = src.search(/\n[ \t]*\n/);
    const lines = end < 0 ? src : src.slice(0, end);
    for (const { index } of lines.matchAll(/\n(?= {0,3}(?:\$\$|\\\[))/g)) {
      if (takeLines(src.slice(index + 1), growing)) return index + 1;
    }
  };
  return {
    name: "math",
    level: "block",
    start,
    tokenizer(src) {
      const { lexer } = this;
      const paragraph = (raw) => {
        const text = raw.replace(/\n$/, "");
        return { type: lexer.state.top ? "paragraph" : "text", raw, text, tokens: lexer.inline(text) };
      };
      const found = takeLines(src, growing);
      if (found) {
        const { math, alone, raw } = found;
        if (!math) return { type: "openMath", block: true, raw };
        return alone ? { ...math, type: "math", block: true, raw, source: math.raw } : paragraph(raw);
      }
      // The text right above a formula with a line of "=" would become the heading.
      if (!/^ {0,3}(?![\s\-+*>#|`~<]|\d+[.)])/.test(src)) return;
      const index = start(src);
      if (!index || !/\n[ \t]*(?:=+|-+)[ \t]*(?:\n|$)/.test(takeLines(src.slice(index), growing).raw)) return;
      const text = src.slice(0, index);
      return /\n[ \t]*(?:[-+*>#|`~<=]|\d+[.)])/.test(text) ? undefined : paragraph(text);
    },
  };
};

const inlineMath = (growing) => ({
  name: "inlineMath",
  level: "inline",
  start: (src) => {
    const index = src.search(/\$|\\[([]/);
    return index < 0 ? undefined : index;
  },
  tokenizer(src, tokens) {
    const math = take(src, tokens.at(-1)?.raw);
    if (!math) return;
    const { open, raw } = math;
    if (!raw) return growing ? { type: "openMath", raw: open, text: open.replace("\\", "") } : undefined;
    return { ...math, type: "math", tex: withPipes(math.tex), source: withPipes(raw) };
  },
});

/**
 * A reader of Markdown that takes formulas out before `\(` or `_` can mean anything else in them.
 * While a reply is growing, `openMath` marks a formula whose end has not arrived.
 */
export function mathReader(grows) {
  let end = "";
  // An item of a list is read on its own, and only the last one can still grow.
  const growing = grows && ((src) => end.endsWith(src.trimEnd().split("\n").at(-1)));
  const marked = new Marked({
    breaks: true,
    gfm: true,
    extensions: [table, blockMath(growing), inlineMath(growing)],
    // A `*` in a formula closes no bold text around it.
    hooks: { emStrongMask: (src) => changeMath(src, (raw) => "a".repeat(raw.length)) },
  });
  return (text) => {
    end = text.trimEnd();
    return marked.lexer(text);
  };
}

/** A formula whose end has not arrived is shown as it was written, without Markdown in it. */
export function openMath(tokens) {
  const node = document.createElement("span");
  node.className = "math-open";
  node.textContent = withPipes(tokens.map(({ raw }) => raw).join("")).trimEnd();
  return node;
}

// A short definition can grow into millions of characters before KaTeX counts to its limit.
const DEFINES = /\\(?:[egx]?def|(?:future)?let|(?:re)?newcommand|providecommand)(?![a-z])/i;
/** A browser can crash on very deep elements. Ten nested fractions have about 80 levels. */
const DEEPEST = 400;

function tooDeep(node) {
  let level = 0;
  for (let at = node; ;) {
    if (at.firstChild) {
      at = at.firstChild;
      if (++level > DEEPEST) return true;
      continue;
    }
    while (at !== node && !at.nextSibling) {
      at = at.parentNode;
      level--;
    }
    if (at === node) return false;
    at = at.nextSibling;
  }
}

function build({ tex, display, source }) {
  if (tex.length > LONGEST || DEFINES.test(tex)) return null;
  // TeX drops the rest of a line after "%". In a reply it is a forgotten "\%".
  const written = tex.replace(/(\\[^])|%(?=[^\n]*$)/g, (_, escaped) => escaped ?? "\\%");
  try {
    // `katex.render` does the same, but refuses to run on old web pages, where the extension runs too.
    const formula = typeset(written, {
      displayMode: display,
      throwOnError: true,
      strict: "ignore",
      maxExpand: 1000,
      maxSize: 10,
      // Links, images and HTML are off. An error here shows the source instead of a part of it.
      trust: ({ command }) => { throw new Error(`${command} is not allowed`); },
    }).toNode();
    if (tooDeep(formula)) return null;
    const node = document.createElement("span");
    node.className = display ? "math math-block" : "math";
    node.dataset.source = source;
    node.append(formula);
    return node;
  } catch {
    return null;
  }
}

// A growing block is drawn again for each new word, so its formulas are kept.
const drawn = new Map();

/** Draws a formula as DOM nodes. Returns null if it is not valid, and then its source is shown. */
export function drawMath(token) {
  const key = `${token.display}${token.source}`;
  if (!drawn.has(key)) {
    if (drawn.size >= 300) drawn.clear();
    drawn.set(key, build(token));
  }
  return drawn.get(key)?.cloneNode(true) ?? null;
}
