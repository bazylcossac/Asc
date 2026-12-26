import { t } from "./i18n.js";
import { overlay } from "./overlay.js";
import { node, providerName } from "./providers.js";

const { core } = window.__TAURI__;
const find = (selector) => document.querySelector(selector);
const card = find("#peek");
const MAX_SHOTS = 5;
/** Twice the width of the card, for sharp pictures on a dense screen. */
const THUMB = 520;
const thumbs = new Map();
let timer;

/** Screenshots can be several megabytes, so only small copies stay in memory. */
function thumb(id) {
  if (!thumbs.has(id)) {
    const small = core.invoke("read_image", { id }).then(async (source) => {
      const image = new Image();
      image.src = source;
      await image.decode();
      const scale = Math.min(1, THUMB / Math.max(image.naturalWidth, image.naturalHeight));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
      canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL("image/png");
    });
    small.catch(() => thumbs.delete(id));
    thumbs.set(id, small);
  }
  return thumbs.get(id);
}

function tile(id, more) {
  const image = node("img");
  image.alt = "";
  const box = node("div", "peek-shot", image);
  if (more) box.append(node("span", "", `+${more}`));
  thumb(id).then((source) => { image.src = source; }, () => box.classList.add("missing"));
  return box;
}

function show(row, thread) {
  if (!row.isConnected || find(".popup:popover-open")) return;
  const { first, images, imageCount } = thread;
  const more = imageCount - MAX_SHOTS;
  const tiles = images.slice(0, MAX_SHOTS).map((id, index) => tile(id, index === MAX_SHOTS - 1 && more > 0 ? more : 0));
  const grid = node("div", "peek-shots", ...tiles);
  grid.dataset.count = tiles.length;
  card.replaceChildren(node("p", first ? "" : "muted", first || t("Screenshot without a question")), ...(tiles.length ? [grid] : []), node("small", "muted", providerName(thread.provider)));
  card.hidden = false;
  const box = row.getBoundingClientRect();
  card.style.left = find("#sidebar").getBoundingClientRect().right + 8 + "px";
  card.style.top = Math.max(8, Math.min(box.top, innerHeight - card.offsetHeight - 8)) + "px";
}

export function hidePeek() {
  clearTimeout(timer);
  card.hidden = true;
}

/** Shows how a thread began next to the list. The overlay has no room beside its list. */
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
