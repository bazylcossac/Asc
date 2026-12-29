import { t } from "./i18n.js";

/** A message that replies to a part of an answer begins with that part as a Markdown quote. */
export function withQuote(quote, text) {
  if (!quote) return text;
  const lines = quote.split("\n").map((line) => line ? "> " + line : ">");
  return lines.join("\n") + "\n\n" + text;
}

export function splitQuote(message) {
  const [start = ""] = /^(?:>(?: .*)?(?:\n|$))+/.exec(message) || [];
  return { quote: start.replace(/^> ?/gm, "").trim(), text: start ? message.slice(start.length).trimStart() : message };
}

/** Puts two messages into one, so a message that comes back does not replace the one being written. */
export function joinMessages(first, second) {
  const quote = first.quote || (first.text.trim() ? "" : second.quote) || "";
  // One message has one quote. A second one stays in the text, next to what it is about.
  const rest = second.quote && second.quote !== quote ? withQuote(second.quote, second.text) : second.text;
  return { quote, text: [first.text, rest].filter((text) => text.trim()).join("\n\n"), images: [...first.images, ...second.images], files: [...(first.files || []), ...(second.files || [])] };
}

/** The selection as text. The browser's own version joins lines or adds the head of a code block. */
function plain(part) {
  if (part.nodeType === Node.TEXT_NODE) return part.data;
  if (part.nodeName === "BR") return "\n";
  if (part.nodeType === Node.ELEMENT_NODE && part.matches(".code-head, .waiting")) return "";
  // A formula is many small pieces, so its TeX is taken instead.
  if (part.dataset?.source) return part.matches(".math-block") ? `\n\n${part.dataset.source}\n\n` : part.dataset.source;
  const parts = [...part.childNodes].map(plain);
  if (part.nodeName === "TR") return parts.join(" | ") + "\n";
  const text = parts.join("");
  if (part.nodeName === "LI") return `- ${text.trim().replace(/\n+/g, "\n  ")}\n`;
  return /^(P|H\d|PRE|BLOCKQUOTE|UL|OL|TABLE)$/.test(part.nodeName) ? `\n\n${text}\n\n` : text;
}

/** The part of the selection that lies in this answer. */
function within(answer, selected) {
  const range = document.createRange();
  range.selectNodeContents(answer);
  if (!selected.intersectsNode(answer)) return { text: "" };
  if (selected.compareBoundaryPoints(Range.START_TO_START, range) > 0) range.setStart(selected.startContainer, selected.startOffset);
  if (selected.compareBoundaryPoints(Range.END_TO_END, range) < 0) range.setEnd(selected.endContainer, selected.endOffset);
  // Half of a formula has no TeX.
  const formula = (node) => (node.closest ? node : node.parentElement)?.closest(".math");
  const [first, last] = [formula(range.startContainer), formula(range.endContainer)];
  if (first) range.setStartBefore(first);
  if (last) range.setEndAfter(last);
  return { range, text: plain(range.cloneContents()).replace(/\n{3,}/g, "\n\n").trim() };
}

/**
 * Shows buttons at the text selected in an answer. A click passes the text to `reply`, or to
 * `aside` where there are side questions. Returns a function that takes the buttons away.
 */
export function setupReply(messages, reply, aside) {
  const bar = document.createElement("div");
  bar.className = "reply-bar";
  bar.hidden = true;
  messages.append(bar);
  let quote = "";
  let selecting = false;

  function add(icon, label, use) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "button secondary reply-button";
    button.innerHTML = `<svg class="icon" aria-hidden="true"><use href="#i-${icon}"/></svg>`;
    button.append(" " + label);
    button.onclick = (event) => {
      if (!event.isTrusted) return;
      document.getSelection().removeAllRanges();
      bar.hidden = true;
      use(quote);
    };
    bar.append(button);
  }
  add("reply", t("Reply"), reply);
  if (aside) add("side", t("Ask on the side"), aside);

  function update() {
    const selection = document.getSelection();
    const selected = !selecting && selection?.rangeCount ? selection.getRangeAt(0) : null;
    const parts = !selected || selected.collapsed ? [] : [...messages.querySelectorAll(".message.assistant > .message-text")]
      .map((answer) => within(answer, selected)).filter(({ text }) => text);
    const lines = parts.length === 1 ? [...parts[0].range.getClientRects()].filter(({ width }) => width) : [];
    // A quote of two answers would not say which one the question is about.
    bar.hidden = !lines.length;
    if (!lines.length) return;
    quote = parts[0].text;
    const view = messages.getBoundingClientRect();
    const [first, last] = [lines[0], lines.at(-1)];
    const above = first.top - bar.offsetHeight - 6;
    const fits = above >= view.top + 4;
    const line = fits ? first : last;
    const left = Math.max(8, Math.min(line.left + line.width / 2 - view.left - bar.offsetWidth / 2, messages.clientWidth - bar.offsetWidth - 8));
    const top = Math.min(fits ? above : last.bottom + 6, view.bottom - bar.offsetHeight - 8) - view.top;
    bar.style.left = left + messages.scrollLeft + "px";
    bar.style.top = top + messages.scrollTop + "px";
  }

  // The click must not clear the selection first.
  bar.onmousedown = (event) => event.preventDefault();

  const listeners = new AbortController();
  const options = { capture: true, signal: listeners.signal };
  window.addEventListener("pointerdown", (event) => {
    if (event.composedPath().includes(bar)) return;
    selecting = true;
    bar.hidden = true;
  }, options);
  for (const type of ["pointerup", "pointercancel"]) window.addEventListener(type, () => {
    if (!selecting) return;
    selecting = false;
    // A click on selected text clears the selection only after this event.
    setTimeout(update);
  }, options);
  document.addEventListener("selectionchange", update, options);
  // A selection with formulas is copied with their TeX. Without them the browser copies it as usual.
  messages.addEventListener("copy", (event) => {
    const selection = document.getSelection();
    if (!selection?.rangeCount || selection.isCollapsed) return;
    const selected = selection.getRangeAt(0);
    if (![...messages.querySelectorAll(".math")].some((formula) => selected.intersectsNode(formula))) return;
    const texts = [...messages.querySelectorAll(".message-text")].map((message) => within(message, selected).text);
    event.clipboardData.setData("text/plain", texts.filter(Boolean).join("\n\n"));
    event.preventDefault();
  }, options);
  const observer = new ResizeObserver(update);
  observer.observe(messages);
  return () => {
    listeners.abort();
    observer.disconnect();
    bar.remove();
  };
}
