import { locale, t } from "./i18n.js";
import { canSend, info, node, outOfUsage } from "./providers.js";
import { saveSetting } from "./synced.js";

const { core, event } = window.__TAURI__;
const fold = document.querySelector("#suggestions");
const list = fold.querySelector(".suggestions");
/** Used when the model gives nothing. A prompt with a space at the end waits for the rest. */
const general = [
  [t("Explain"), t("Explain what’s on this screen.")],
  [t("Extract text"), t("Extract the text from this screenshot.")],
  [t("Translate"), t("Translate the text in this screenshot into") + " "],
];
/** The first screenshot of a message and its questions, which are missing while the model works. `found` has the ones it already wrote. */
let shot = {};
/** The text in every place of the list. An empty one waits for the model. */
const shown = [];
let current;

export const suggesting = () => localStorage.getItem("suggestions") !== "off";
export const setSuggesting = (on) => saveSetting("suggestions", on);

async function request(provider) {
  const asked = shot;
  asked.requested = true;
  asked.found = [];
  asked.id = crypto.randomUUID();
  try {
    const { id, image } = asked;
    const found = await core.invoke("suggest_questions", { id, provider, image, language: localStorage.getItem("language") ? locale() : navigator.language });
    asked.questions = found.map((question) => [question, question]);
  } catch (error) {
    console.warn("No suggestions:", error);
    // What the user already sees stays in its place.
    asked.questions = [...asked.found, ...general].slice(0, general.length);
  }
  if (asked === shot && current) draw();
}

void event.listen("asc:suggestions", ({ payload: { id, questions } }) => {
  if (id !== shot.id || shot.questions) return;
  shot.found = questions.map((question) => [question, question]);
  if (current) draw();
});

function draw() {
  const usable = canSend(current.provider) && !outOfUsage(current.provider);
  const waits = shot.requested || (suggesting() && (usable || info(current.provider).state === "checking"));
  const questions = shot.questions || (waits ? shot.found || [] : general);
  list.setAttribute("aria-busy", String(questions.length < general.length));
  for (const index of general.keys()) {
    const [label, text] = questions[index] || ["", ""];
    // A redraw would take the focus away from a button.
    if (text === shown[index]) continue;
    shown[index] = text;
    const item = text ? node("button", "button secondary", label) : node("i");
    if (text) {
      item.type = "button";
      item.title = text;
      item.onclick = () => current?.pick(text);
    }
    if (list.children[index]) list.children[index].replaceWith(item);
    else list.append(item);
  }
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
