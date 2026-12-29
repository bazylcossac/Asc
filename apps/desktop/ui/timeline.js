import { canMove, slide } from "./appearance.js";
import { t } from "./i18n.js";
import { overlay } from "./overlay.js";
import { icon, node } from "./providers.js";
import { splitQuote } from "./quote.js";

const { core } = window.__TAURI__;
const find = (selector) => document.querySelector(selector);
const shell = find(".shell");
const messages = find("#messages");
const transcript = find("#transcript");
const rail = find("#rail");
const card = find("#rail-card");
const panel = find("#shots");
const toggle = find("#toggle-shots");
const viewer = find("#viewer");
/** In a narrow window the panel covers the chat, so it stays closed until asked for. */
const narrow = matchMedia("(max-width: 850px)");
let wanted = localStorage.getItem("shots") !== "closed";
let covering = false;
/** The open thread has a Git bar over its screenshots. */
let bar = { on: false };
let images = new Map();
let turns = [];
let drawn = "";

/** The thread's pictures are read once and shared by the chat, the rail and the panel. */
export function loadImage(id) {
  if (!images.has(id)) {
    const image = core.invoke("read_image", { id });
    // A failure must not stay, so the next look tries again.
    image.catch(() => images.delete(id));
    images.set(id, image);
  }
  return images.get(id);
}

function picture(id, alt = "") {
  const image = node("img");
  image.alt = alt;
  loadImage(id).then((source) => { image.src = source; }, () => image.replaceWith(node("span", "muted small", t("Image unavailable"))));
  return image;
}

export function view(id) {
  viewer.querySelector("img").replaceWith(picture(id, t("Screenshot at full size")));
  viewer.showModal();
}
viewer.onclick = () => viewer.close();

function jump(index) {
  const item = transcript.children[index];
  if (!item) return;
  item.scrollIntoView({ block: "start", behavior: canMove() ? "smooth" : "auto" });
  item.classList.remove("jumped");
  // Reading the size restarts the highlight when the same message is chosen again.
  void item.offsetWidth;
  item.classList.add("jumped");
}

/** Marks the question that belongs to the text in view. */
function mark() {
  if (!turns.length) return;
  const { top, height } = messages.getBoundingClientRect();
  const atEnd = messages.scrollHeight - messages.scrollTop - messages.clientHeight < 4;
  const passed = turns.filter(({ index }) => transcript.children[index]?.getBoundingClientRect().top < top + height / 3);
  const current = atEnd ? turns.at(-1) : passed.at(-1) || turns[0];
  for (const button of document.querySelectorAll("#rail button, #shots .shot")) {
    const active = Number(button.dataset.index) === current.index;
    if (active === (button.getAttribute("aria-current") === "true")) continue;
    if (!active) button.removeAttribute("aria-current");
    else {
      button.setAttribute("aria-current", "true");
      if (button.matches(".shot")) button.scrollIntoView({ block: "nearest" });
    }
  }
}

let marking = 0;
messages.addEventListener("scroll", () => {
  marking ||= requestAnimationFrame(() => {
    marking = 0;
    mark();
  });
}, { passive: true });

function showCard(button, { text, imageIds }) {
  const more = imageIds.length - 1;
  card.replaceChildren(...imageIds.slice(0, 1).map((id) => picture(id)), ...(more > 0 ? [node("small", "muted", t("+{count} more", { count: more }))] : []), node("p", text ? "" : "muted", text || t("Screenshot without a question")));
  card.hidden = false;
  const tick = button.getBoundingClientRect();
  const place = () => {
    const middle = tick.top + tick.height / 2 - card.offsetHeight / 2;
    card.style.left = tick.right + 6 + "px";
    card.style.top = Math.max(8, Math.min(middle, innerHeight - card.offsetHeight - 8)) + "px";
  };
  place();
  // The height is known once the picture has loaded.
  const image = card.querySelector("img");
  if (image) image.onload = place;
}
const hideCard = () => { card.hidden = true; };
rail.addEventListener("pointerleave", hideCard);
rail.addEventListener("focusout", hideCard);

function layout(animate = false) {
  const shots = turns.some(({ imageIds }) => imageIds.length);
  const open = (shots || bar.on) && (narrow.matches ? covering : wanted);
  const change = () => {
    shell.classList.toggle("with-shots", open);
    panel.hidden = !open;
    find("#git-bar").hidden = !bar.on;
    for (const part of panel.querySelectorAll(".section-title, #shots-list")) part.hidden = !shots;
  };
  toggle.hidden = !shots && !bar.on;
  toggle.title = !bar.on ? t("Screenshots in this thread") : shots ? t("Git and screenshots in this thread") : t("Git in this thread");
  for (const part of [toggle, panel]) part.setAttribute("aria-label", toggle.title);
  toggle.querySelector("use").setAttribute("href", shots ? "#i-picture" : "#i-branch");
  toggle.setAttribute("aria-pressed", String(open));
  if (open === shell.classList.contains("with-shots")) return change();
  if (animate) slide(["#transcript", ".compose-area"].map(find), change);
  else change();
  // The sidebar's largest width depends on the room that is left.
  window.dispatchEvent(new Event("resize"));
}
toggle.onclick = () => {
  if (narrow.matches) covering = !covering;
  else {
    wanted = !wanted;
    localStorage.setItem("shots", wanted ? "open" : "closed");
  }
  layout(true);
};
narrow.addEventListener("change", () => {
  covering = false;
  layout();
});

/** Shows or hides the Git bar. Its column opens once when the open thread gets a repository. */
export function showBar(id, on) {
  if (bar.id === id && bar.on === on) return;
  if (bar.id === id && on) wanted = true;
  bar = { id, on };
  layout();
}

/** Draws the rail and the screenshots of the open thread. */
export function renderTimeline(id, saved) {
  const used = new Set(saved.flatMap(({ imageIds }) => imageIds));
  images = new Map([...images].filter(([image]) => used.has(image)));
  if (overlay) return;
  turns = saved.flatMap(({ role, text, imageIds, files = [] }, index) => {
    if (role !== "user") return [];
    const { quote, text: question } = splitQuote(text);
    return [{ index, text: (question.trim() || quote || files.map(({ name }) => name).join(", ")).slice(0, 240), imageIds }];
  });
  const key = JSON.stringify([id, turns]);
  if (key === drawn) return mark();
  if (!drawn.startsWith(`["${id}"`)) covering = false;
  drawn = key;
  hideCard();

  rail.hidden = turns.length < 2;
  rail.replaceChildren(...turns.map((turn) => {
    const button = node("button");
    button.type = "button";
    button.dataset.index = turn.index;
    button.setAttribute("aria-label", turn.text.slice(0, 80) || t("Screenshot"));
    button.onclick = () => jump(turn.index);
    button.onpointerenter = button.onfocus = () => showCard(button, turn);
    return button;
  }));

  const shots = turns.flatMap(({ index, text, imageIds }) => imageIds.map((imageId) => ({ index, text, imageId })));
  find("#shots-count").textContent = shots.length;
  find("#shots-list").replaceChildren(...shots.map(({ index, text, imageId }) => {
    const open = node("button", "shot", picture(imageId), node("span", text ? "" : "muted", text || t("Without a question")));
    open.type = "button";
    open.dataset.index = index;
    open.title = t("Show in the conversation");
    open.onclick = () => {
      jump(index);
      if (narrow.matches) toggle.click();
    };
    const zoom = node("button", "icon-button", icon("zoom"));
    zoom.type = "button";
    zoom.title = t("View full size");
    zoom.setAttribute("aria-label", zoom.title);
    zoom.onclick = () => view(imageId);
    return node("div", "shot-item", open, zoom);
  }));
  layout();
  mark();
}
