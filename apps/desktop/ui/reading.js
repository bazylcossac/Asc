import { language, t } from "./i18n.js";
import { languageOf, pickVoice, split, spoken } from "./spoken.js";

const { event, window: native } = window.__TAURI__;
// WebKitGTK usually has no voices, or not even this object. Then there is no button.
const speech = window.speechSynthesis;
const voices = () => speech?.getVoices() ?? [];
let current;
let leaveMicrophone = () => {};
let fail = console.error;

function show(button) {
  const reading = button.dataset.reply === current?.reply;
  const label = reading ? t("Stop reading") : t("Read aloud");
  button.hidden = !pickVoice(voices(), language());
  button.title = label;
  button.setAttribute("aria-label", label);
  button.innerHTML = `<svg class="icon" aria-hidden="true"><use href="#i-${reading ? "stop" : "speak"}"/></svg>`;
}
const draw = () => document.querySelectorAll(".read-aloud").forEach(show);

/** Without a thread it stops any reply, and with an index only one from there on. */
export function stopReading(thread = current?.thread, from = 0) {
  if (!current || current.thread !== thread || current.index < from) return;
  current = undefined;
  speech.cancel();
  draw();
}

/** One window reads or listens at a time. The others notice the change and stop. */
export function takeSound() {
  stopReading();
  localStorage.setItem("sound", crypto.randomUUID());
}

function next(session) {
  if (current !== session) return;
  const part = session.parts.shift();
  if (!part) {
    current = undefined;
    return draw();
  }
  const { voice } = session;
  // The session holds it, because a browser can lose the events of one that nothing holds.
  const words = session.words = new SpeechSynthesisUtterance(part);
  words.lang = voice.lang;
  // WebKit has only local voices and calls all of them default. The language alone gives the
  // one from the system settings there. Elsewhere it could give an online voice.
  if (!session.anyDefault) words.voice = voice;
  words.onend = () => next(session);
  words.onerror = () => {
    if (current !== session) return;
    stopReading();
    fail(t("The system voice could not read this reply."));
  };
  speech.speak(words);
}

function start(reply, thread, index, text) {
  const stopped = !!current;
  leaveMicrophone();
  takeSound();
  const all = voices();
  const code = languageOf(text, language());
  const voice = pickVoice(all, code, navigator.languages);
  if (!voice) return draw();
  const anyDefault = all.length > 1 && all.every((one) => one.default && one.localService === true);
  const session = current = { reply, thread, index, voice, anyDefault, parts: split(text, code) };
  draw();
  // Older WebKit reports the end of a stopped text a moment later, and would end this one.
  if (stopped) setTimeout(() => next(session), 150);
  else next(session);
}

/** Returns nothing for a reply without text to read, such as one with only code. */
export function readButton(thread, index, reply) {
  const text = speech && spoken(reply);
  if (!text) return [];
  const button = document.createElement("button");
  button.className = "icon-button read-aloud";
  button.type = "button";
  button.dataset.reply = `${thread} ${index}`;
  button.onclick = () => button.dataset.reply === current?.reply ? stopReading() : start(button.dataset.reply, thread, index, text);
  show(button);
  return [button];
}

export async function setupReading(leaveDictation, showError) {
  if (!speech) return;
  leaveMicrophone = leaveDictation;
  fail = showError;
  // The voices can arrive after the page.
  speech.onvoiceschanged = draw;
  window.addEventListener("pagehide", () => stopReading());
  window.addEventListener("storage", ({ key }) => {
    if (key !== "sound") return;
    stopReading();
    leaveDictation();
  });
  // A closed card only hides, and its page would read on.
  const { label } = native.getCurrentWindow();
  await event.listen("asc:hidden", ({ payload }) => { if (payload === label) stopReading(); });
}
