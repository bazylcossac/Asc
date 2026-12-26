import { locale, t } from "./i18n.js";
import { canSend, info, node, outOfUsage } from "./providers.js";
import { saveSetting } from "./synced.js";

const { core } = window.__TAURI__;
const fold = document.querySelector("#suggestions");
const list = fold.querySelector(".suggestions");
/** Used when the model gives nothing. A prompt with a space at the end waits for the rest. */
const general = [
  [t("Explain"), t("Explain what’s on this screen.")],
  [t("Extract text"), t("Extract the text from this screenshot.")],
  [t("Translate"), t("Translate the text in this screenshot into") + " "],
];
/** The first screenshot of a message and its questions, which are missing while the model works. */
let shot = {};
let shown;
let current;

export const suggesting = () => localStorage.getItem("suggestions") !== "off";
export const setSuggesting = (on) => saveSetting("suggestions", on);

async function request(provider) {
  const asked = shot;
  asked.requested = true;
  try {
    const { image } = asked;
    const found = await core.invoke("suggest_questions", { provider, image, language: localStorage.getItem("language") ? locale() : navigator.language });
    asked.questions = found.map((question) => [question, question]);
  } catch (error) {
    console.warn("No suggestions:", error);
    asked.questions = general;
  }
  if (asked === shot && current) draw();
}

function draw() {
  const usable = canSend(current.provider) && !outOfUsage(current.provider);
  const waits = shot.requested || (suggesting() && (usable || info(current.provider).state === "checking"));
  const questions = shot.questions || (waits ? null : general);
  // A redraw would take the focus away from a button.
  if (questions === shown) return;
  shown = questions;
  list.setAttribute("aria-busy", String(!questions));
  list.replaceChildren(...(questions || [0, 0, 0]).map((question) => {
    if (!question) return node("i");
    const [label, text] = question;
    const button = node("button", "button secondary", label);
    button.type = "button";
    button.title = text;
    button.onclick = () => current?.pick(text);
    return button;
  }));
}

/** Shows what to ask about unsent screenshots. Without any the list folds away. */
export function showSuggestions(images, provider, pick) {
  // The buttons stay in the page, so the list can fold and unfold smoothly.
  const empty = !images.length;
  fold.classList.toggle("closed", empty);
  fold.inert = empty;
  current = empty ? null : { provider, pick };
  if (empty) return;
  // Each request costs tokens, so only the first screenshot of a message gets one.
  if (!images.includes(shot.image)) {
    const left = shot.images?.includes(images[0]);
    shot = left ? { image: images[0], requested: true, questions: general } : { image: images[0] };
  }
  shot.images = images;
  if (!shot.requested && suggesting() && canSend(provider) && !outOfUsage(provider)) void request(provider);
  draw();
}
