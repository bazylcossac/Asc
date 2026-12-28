import { language, locale, t } from "./i18n.js";
import { icon, node } from "./providers.js";
import { takeSound } from "./reading.js";

const { core, event } = window.__TAURI__;
const ask = (name, args) => core.invoke(name, args);
const find = (selector) => document.querySelector(selector);
const composer = find("#composer");
const prompt = find("#prompt");
const button = find("#dictate");
const wave = find("#wave");
const apple = navigator.platform.startsWith("Mac");
const BARS = 48;
/** The microphone reports about ten times a second, so this much silence means that it is gone. */
const LOST = 4000;
let current;
let fail = console.error;

wave.append(...Array.from({ length: BARS }, () => node("i")));
export const dictating = () => !!current;

function draw() {
  const { phase } = current || {};
  composer.classList.toggle("dictating", !!current);
  prompt.readOnly = !!current;
  button.disabled = phase === "starting" || phase === "finishing";
  button.replaceChildren(icon(current ? "stop" : "mic"));
  const label = { starting: t("Starting the microphone"), listening: t("Stop dictation"), finishing: t("Writing the last words") }[phase]
    || `${t("Dictate")} (${apple ? "⌘" : "Ctrl "}D)`;
  button.title = label;
  button.setAttribute("aria-label", label);
}

/** Puts the text where the cursor was when the dictation started. */
function write(text) {
  const { before, after } = current;
  const gap = (left, right) => left && right && !/\s$/.test(left) && !/^\s/.test(right) ? " " : "";
  const start = before + gap(before, text) + text;
  prompt.value = text ? start + gap(start, after) + after : current.original;
  prompt.setSelectionRange(start.length, start.length);
  // The message field saves its text and grows as if the user typed.
  prompt.dispatchEvent(new Event("input"));
}

function level(value) {
  // Speech is quiet in absolute terms, so the lower part of the range is stretched.
  const height = Math.max(.12, Math.min(1, value * 5) ** .7);
  wave.append(wave.firstChild);
  wave.lastChild.style.transform = `scaleY(${height.toFixed(2)})`;
}

function watch() {
  clearTimeout(current.timer);
  current.timer = setTimeout(() => finishDictation(), LOST);
}

function close() {
  const ended = current;
  if (!ended) return;
  clearTimeout(ended.timer);
  current = undefined;
  draw();
  for (const resolve of ended.waiting) resolve();
}

/** Turns the microphone off and keeps the text written so far. */
export function leaveDictation() {
  if (!current) return;
  ask("stop_dictation", { id: current.id, discard: true }).catch(console.error);
  close();
}

/** Waits for the last words. */
export function finishDictation() {
  if (!current) return Promise.resolve();
  const session = current;
  const done = new Promise((resolve) => session.waiting.push(resolve));
  if (session.phase === "listening") {
    session.phase = "finishing";
    clearTimeout(session.timer);
    draw();
    ask("stop_dictation", { id: session.id, discard: false }).catch((error) => {
      if (current !== session) return;
      close();
      fail(error);
    });
  }
  return done;
}

async function start() {
  const { value, selectionStart, selectionEnd } = prompt;
  const session = {
    id: crypto.randomUUID(),
    phase: "starting",
    original: value,
    before: value.slice(0, selectionStart),
    after: value.slice(selectionEnd),
    waiting: [],
  };
  // The microphone must not hear a reply.
  takeSound();
  current = session;
  fail("");
  draw();
  prompt.focus();
  try {
    await ask("start_dictation", { id: session.id, language: localStorage.getItem("dictationLanguage") || null });
  } catch (error) {
    if (current !== session) return;
    close();
    return fail(error);
  }
  // The user left while macOS asked for permission.
  if (current !== session) return void ask("stop_dictation", { id: session.id, discard: true }).catch(console.error);
  session.phase = "listening";
  draw();
  watch();
  if (session.waiting.length) void finishDictation();
}

export const toggleDictation = () => {
  if (!current) void start();
  else if (current.phase === "listening") void finishDictation();
};

function discard() {
  write("");
  leaveDictation();
}

export async function setupDictation(showError) {
  fail = showError;
  draw();
  button.onclick = toggleDictation;
  find("#discard-dictation").onclick = () => {
    discard();
    prompt.focus();
  };
  // Escape belongs to the dictation before it closes the card or a page.
  document.addEventListener("keydown", (event) => {
    if (!current || event.key !== "Escape" || document.querySelector("[popover]:popover-open, dialog[open]")) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    discard();
  }, true);
  await event.listen("asc:dictation", ({ payload }) => {
    if (current?.id !== payload.id) return;
    // A question, the settings or a folded card can cover the field. Asc listens only in sight of it.
    if (!prompt.offsetParent) return leaveDictation();
    if (payload.kind === "level") {
      if (current.phase === "listening") watch();
      return level(payload.value);
    }
    if (payload.text) write(payload.text);
    if (payload.kind === "text") return;
    const nothing = current.phase === "finishing" && !payload.text;
    close();
    if (payload.error || nothing) fail(payload.error || "No speech heard.");
  });
}

/** The languages come from the system, so they load with the first settings. */
export async function setupLanguages(select) {
  if (select.options.length > 1) return;
  const names = new Intl.DisplayNames(locale(), { type: "language", languageDisplay: "standard" });
  const languages = (await ask("dictation_languages")).map((code) => [names.of(code), code]);
  languages.sort(([a], [b]) => a.localeCompare(b, language()));
  select.replaceChildren(new Option(t("System language"), ""), ...languages.map(([name, code]) => new Option(name, code)));
  select.value = localStorage.getItem("dictationLanguage") || "";
  select.onchange = () => localStorage.setItem("dictationLanguage", select.value);
}
