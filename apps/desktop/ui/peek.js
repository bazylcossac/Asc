import { t } from "./i18n.js";
import { overlay } from "./overlay.js";
import { node, providerName } from "./providers.js";

const { core } = window.__TAURI__;
const find = (selector) => document.querySelector(selector);
const card = find("#peek");
const MAX_SHOTS = 5;
/** Twice the width of the card, for sharp pictures on a dense screen. */
const THUMB = 520;
/** The same for the picture in a row of the list. */
const COVER = 240;
const thumbs = new Map();
let timer;

/** Screenshots can be several megabytes, so only small copies stay in memory. */
export function thumb(id, size = THUMB) {
  const key = id + size;
  if (!thumbs.has(key)) {
    const small = core.invoke("read_image", { id }).then(async (source) => {
      const image = new Image();
      image.src = source;
      await image.decode();
      const scale = Math.min(1, size / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      const context = canvas.getContext("2d");
      context.imageSmoothingQuality = "high";
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL("image/png");
    });
    small.catch(() => thumbs.delete(key));
    thumbs.set(key, small);
  }
  return thumbs.get(key);
}

/** The pictures of the list. A row that is drawn again takes over its loaded picture. */
const covers = new Map();
/** A picture is read from the disk only when its row is about to come into view. */
const nearby = new IntersectionObserver((entries) => {
  for (const { isIntersecting, target } of entries) {
    if (!isIntersecting) continue;
    nearby.unobserve(target);
    const { id } = target.dataset;
    thumb(id, COVER).then((source) => { target.src = source; }, () => {
      covers.delete(id);
      // The logo of the provider takes its place.
      target.remove();
    });
  }
}, { root: find("#threads"), rootMargin: "120px" });

export function coverOf(id) {
  if (!covers.has(id)) {
    const image = node("img");
    image.alt = "";
    image.dataset.id = id;
    covers.set(id, image);
    nearby.observe(image);
  }
  return covers.get(id);
}

function tile(id, more) {
  const image = node("img");
  image.alt = "";
  const box = node("div", "peek-shot", image);
  if (more) box.append(node("span", "", `+${more}`));
  thumb(id).then((source) => { image.src = source; }, () => box.classList.add("missing"));
  return box;
}

/** A thread starts out named after its question (`from_question` in titles.rs). Until it gets a
 * name of its own, the title would only repeat the text of the card. */
function named({ title, first }) {
  const words = first.split(/\s+/).filter(Boolean).join(" ");
  return title !== (words ? [...words].slice(0, 72).join("") : t("Screenshot"));
}

/** The name of the thread with its question below, or the one of them there is. */
function heading(thread) {
  const { title, first } = thread;
  if (!named(thread)) return [node("p", first ? "" : "muted", first || t("Screenshot without a question"))];
  return [node("p", "peek-title", title), ...(first ? [node("p", "muted", first)] : [])];
}

function show(row, thread) {
  if (!row.isConnected || find(".popup:popover-open")) return;
  const { images, imageCount } = thread;
  const more = imageCount - MAX_SHOTS;
  const tiles = images.slice(0, MAX_SHOTS).map((id, index) => tile(id, index === MAX_SHOTS - 1 && more > 0 ? more : 0));
  const grid = node("div", "peek-shots", ...tiles);
  grid.dataset.count = tiles.length;
  card.replaceChildren(...heading(thread), ...(tiles.length ? [grid] : []), node("small", "muted", providerName(thread.provider)));
  card.hidden = false;
  const box = row.getBoundingClientRect();
  card.style.left = find("#sidebar").getBoundingClientRect().right + 8 + "px";
  card.style.top = Math.max(8, Math.min(box.top, innerHeight - card.offsetHeight - 8)) + "px";
}

export function hidePeek() {
  clearTimeout(timer);
  card.hidden = true;
}

/** Shows the name of a thread and how it began next to the list. The overlay has no room beside its list. */
export function peekOn(row, thread) {
  if (overlay) return;
  const open = () => {
    clearTimeout(timer);
    // Passing over the list opens nothing. An open card follows the pointer at once.
    timer = setTimeout(() => show(row, thread), card.hidden ? 300 : 0);
  };
  const close = () => {
    clearTimeout(timer);
    timer = setTimeout(hidePeek, 80);
  };
  row.addEventListener("pointerenter", open);
  row.addEventListener("pointerleave", close);
  row.addEventListener("focusin", (event) => { if (event.target.matches(":focus-visible")) open(); });
  row.addEventListener("focusout", close);
}

find("#threads").addEventListener("scroll", hidePeek);
document.addEventListener("pointerdown", hidePeek);
