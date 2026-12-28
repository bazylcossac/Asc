import { t } from "./i18n.js";
import { drawMath, mathReader, openMath } from "./math.js";
import highlighter from "./vendor/highlight.esm.js";

const { core } = window.__TAURI__;

// Replies are untrusted, so tokens become DOM nodes and raw HTML stays text.
function element(tag, children = [], className = "") {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}

const entity = document.createElement("textarea");
export function decode(text) {
  return text.replace(/&#?\w+;/g, (match) => {
    entity.innerHTML = match;
    return entity.value;
  });
}

const SECRET = /\[\[secret:([a-z0-9-]+)-[0-9a-f]{6}\]\]/;

/** Copies text with its private values filled in. Returns true if Asc no longer has one. */
async function copyText(text) {
  if (!SECRET.test(text)) {
    await navigator.clipboard.writeText(text);
    return false;
  }
  // WebKit allows a clipboard write only within the click, so it gets a promise.
  const filled = core.invoke("fill_secrets", { text });
  const blob = filled.then((value) => new Blob([value], { type: "text/plain" }));
  await navigator.clipboard.write([new ClipboardItem({ "text/plain": blob })]);
  return SECRET.test(await filled);
}

/** Splits text around private values and shows those as buttons that copy the value. */
function withSecrets(text) {
  return text.split(/(\[\[secret:[a-z0-9-]+-[0-9a-f]{6}\]\])/).filter(Boolean).map((part) => {
    const name = SECRET.exec(part)?.[1];
    if (!name) return part;
    const chip = element("button", [name], "secret-value");
    chip.type = "button";
    chip.title = t("Private value. Click to copy it.");
    chip.onclick = async () => {
      const missing = await copyText(part);
      chip.title = missing ? t("Asc no longer has this value. It is kept only until you quit.") : t("Copied");
      chip.classList.add(missing ? "missing" : "copied");
      if (!missing) setTimeout(() => chip.classList.remove("copied"), 1400);
    };
    return chip;
  });
}

/** Only `copyText` fills in private values. A copied reply keeps their placeholders. */
export function copyButton(read, label, copy = (text) => navigator.clipboard.writeText(text)) {
  const button = element("button", [], "icon-button copy");
  button.type = "button";
  button.title = label;
  button.setAttribute("aria-label", label);
  const show = (name) => {
    button.innerHTML = `<svg class="icon" aria-hidden="true"><use href="#i-${name}"/></svg>`;
  };
  show("copy");
  button.onclick = async () => {
    const missing = await copy(read());
    if (missing) button.title = t("Asc no longer has a private value used here. Copied with its placeholder.");
    show(missing ? "close" : "check");
    setTimeout(() => show("copy"), 1400);
  };
  return button;
}

function math(token) {
  const drawn = SECRET.test(token.source) ? null : drawMath(token);
  if (drawn) return drawn;
  const source = withSecrets(token.source);
  return token.block ? element("p", source) : source;
}

/** `live` is for the end of a reply that grows: only there can a formula still get its end. */
function inline(tokens = [], live = false) {
  const open = live ? tokens.findIndex(({ type }) => type === "openMath") : -1;
  if (open >= 0) return [...inline(tokens.slice(0, open)), openMath(tokens.slice(open))];
  return tokens.flatMap((token) => {
    switch (token.type) {
      case "math": return math(token);
      case "strong": return element("strong", inline(token.tokens));
      case "em": return element("em", inline(token.tokens));
      case "del": return element("del", inline(token.tokens));
      case "codespan": return element("code", withSecrets(token.text));
      case "br": return element("br");
      case "checkbox": return token.checked ? "☑ " : "☐ ";
      // Images would load remote content, so they stay links.
      case "image":
      case "link": {
        const link = element("a", token.type === "link" ? inline(token.tokens) : [token.text || token.href]);
        link.href = "#";
        link.title = token.href;
        link.onclick = (event) => {
          event.preventDefault();
          core.invoke("open_link", { url: token.href }).catch(() => {});
        };
        return link;
      }
      case "text": return token.tokens ? inline(token.tokens, live) : withSecrets(decode(token.text));
      default: return withSecrets(token.text ?? token.raw);
    }
  });
}

highlighter.registerAliases(["vue", "svelte"], { languageName: "xml" });
highlighter.registerAliases(["shell", "console"], { languageName: "bash" });

// A growing block is colored again for each new word, so very long code stays plain.
const COLORED_LENGTH = 20_000;

/** Colors code in a known language. Its own HTML output is not used: the token tree becomes DOM nodes. */
function colored(text, lang = "") {
  const language = lang.split(/[\s,:{]/, 1)[0];
  if (text.length > COLORED_LENGTH || SECRET.test(text) || !highlighter.getLanguage(language)) return withSecrets(text);
  const draw = ({ children }) => children.flatMap((child) => {
    if (typeof child === "string") return child;
    const { scope } = child;
    // A language inside another one, such as CSS in HTML, is only a group.
    if (!scope || scope.startsWith("language:")) return draw(child);
    return element("span", draw(child), "hl-" + (scope.startsWith("title.class") ? "type" : scope.split(".", 1)[0]));
  });
  const { errorRaised, _emitter } = highlighter.highlight(text, { language, ignoreIllegals: true });
  // After an error the tree holds only a part of the text.
  return errorRaised ? withSecrets(text) : draw(_emitter.rootNode);
}

function code(token, live) {
  if (token.lang === "math") {
    const fence = /^ *(`{3,}|~{3,})/.exec(token.raw)?.[1];
    const closed = token.raw.trimEnd().split("\n").slice(1).at(-1)?.trim().startsWith(fence);
    if (live && !closed) return element("p", [openMath([token])]);
    const source = token.raw.trimEnd();
    const drawn = SECRET.test(source) ? null : drawMath({ tex: token.text, display: true, source });
    if (drawn) return drawn;
  }
  const copy = copyButton(() => token.text, t("Copy code"), copyText);
  const head = element("div", [element("span", [token.lang || "text"]), copy], "code-head");
  return element("div", [head, element("pre", [element("code", colored(token.text, token.lang))])], "code-block");
}

function table(token, live) {
  // Cells that have not arrived are empty.
  const last = live && [...token.header, ...token.rows.flat()].findLast(({ text }) => text);
  const row = (cells, tag) => element("tr", cells.map((cell) => {
    const item = element(tag, inline(cell.tokens, cell === last));
    if (cell.align) item.style.textAlign = cell.align;
    return item;
  }));
  return element("div", [element("table", [
    element("thead", [row(token.header, "th")]),
    element("tbody", token.rows.map((cells) => row(cells, "td"))),
  ])], "table-wrap");
}

function blocks(tokens = [], growing = false) {
  const last = growing && tokens.findLast(({ type }) => type !== "space");
  return tokens.flatMap((token) => {
    const live = token === last;
    switch (token.type) {
      case "math": return math(token);
      case "openMath": return live ? element("p", [openMath([token])]) : blocks(read(token.raw));
      case "space":
      case "def": return [];
      case "heading": return element("h" + Math.min(6, token.depth + 2), inline(token.tokens, live));
      case "paragraph": return element("p", inline(token.tokens, live));
      case "blockquote": return element("blockquote", blocks(token.tokens, live));
      case "hr": return element("hr");
      case "code": return code(token, live);
      case "table": return table(token, live);
      case "list": {
        const list = element(token.ordered ? "ol" : "ul", token.items.map((item) => element("li", blocks(item.tokens, live && item === token.items.at(-1)))));
        if (token.ordered && token.start > 1) list.start = token.start;
        return list;
      }
      case "text":
      case "checkbox": return inline([token], live);
      default: return element("p", [token.raw]);
    }
  });
}

export const read = mathReader(false);
const readGrowing = mathReader(true);
export const markdown = (text) => blocks(read(text));

/**
 * Draws a reply that grows. Reading all of it for each new word gets slow in a long reply,
 * so finished blocks stay as they are. The last two can still change: a lone "-" at the end
 * looks like a paragraph until the next letter makes it a part of the list above.
 */
export function growingMarkdown(target) {
  let position = 0;
  let kept = 0;
  return (text) => {
    const rest = text.slice(position);
    const tokens = readGrowing(rest);
    const solid = tokens.flatMap(({ type }, index) => type === "space" ? [] : index);
    const done = tokens.slice(0, solid.at(-2) ?? 0);
    const first = element("div", blocks(done));
    const settled = first.childNodes.length;
    first.append(...blocks(tokens.slice(done.length), true));
    const next = [...first.childNodes];
    // Equal blocks stay, so their text can be selected while the reply grows.
    let same = 0;
    while (same < next.length && target.childNodes[kept + same]?.isEqualNode(next[same])) same++;
    while (target.childNodes.length > kept + same) target.lastChild.remove();
    target.append(...next.slice(same));
    const source = done.map(({ raw }) => raw).join("");
    // The reader can normalize the text. Then its length says nothing about the original.
    if (!rest.startsWith(source)) return;
    position += source.length;
    kept += settled;
  };
}
