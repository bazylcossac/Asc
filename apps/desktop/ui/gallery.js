import { locale, t, told } from "./i18n.js";
import { thumb } from "./peek.js";
import { node } from "./providers.js";
import { openSettings } from "./settings.js";
import { view } from "./timeline.js";

const { core, event } = window.__TAURI__;
const find = (selector) => document.querySelector(selector);
const panel = find("[data-panel=screenshots]");
const search = find("#gallery-search");
const gallery = find("#gallery");
const note = find("#gallery-note");
let drawn = "";

/** A picture is read from the disk only when it is about to come into view. */
const nearby = new IntersectionObserver((entries) => {
  for (const { isIntersecting, target } of entries) {
    if (!isIntersecting) continue;
    nearby.unobserve(target);
    thumb(target.dataset.id).then(
      (source) => { target.src = source; },
      () => target.replaceWith(node("span", "muted small", t("Image unavailable"))),
    );
  }
}, { root: find("#settings-view"), rootMargin: "400px" });

const normalize = (text) => text.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replaceAll("ł", "l");

function item({ id, thread, title: name, index, savedAt }, dates) {
  // Asc gives this title to a thread that began without a question.
  const title = name === "Screenshot" ? t(name) : name;
  const image = node("img");
  image.alt = "";
  image.dataset.id = id;
  nearby.observe(image);
  const date = dates.format(savedAt * 1000);
  const zoom = node("button", "gallery-picture", image);
  zoom.type = "button";
  zoom.title = t("View full size");
  zoom.setAttribute("aria-label", `${zoom.title}: ${title}, ${date}`);
  zoom.onclick = () => view(id);
  const open = node("button", "gallery-thread", node("span", "", title), node("small", "muted", date));
  open.type = "button";
  open.title = t("Show in the conversation");
  open.onclick = () => document.dispatchEvent(new CustomEvent("open-thread", { detail: { id: thread, index } }));
  const card = node("div", "gallery-item", zoom, open);
  card.dataset.search = normalize(`${title} ${date}`);
  return card;
}

function filter() {
  if (!gallery.childElementCount) return;
  const terms = normalize(search.value).trim().split(/\s+/);
  let matches = 0;
  for (const card of gallery.children) {
    card.hidden = !terms.every((term) => card.dataset.search.includes(term));
    if (!card.hidden) matches++;
  }
  note.textContent = matches ? "" : t("No matching screenshots.");
}

async function show() {
  try {
    const shots = await core.invoke("list_screenshots");
    const key = JSON.stringify(shots);
    if (key !== drawn) {
      nearby.disconnect();
      const dates = new Intl.DateTimeFormat(locale(), { dateStyle: "medium", timeStyle: "short" });
      gallery.replaceChildren(...shots.map((shot) => item(shot, dates)));
      drawn = key;
    }
    if (shots.length) filter();
    else note.textContent = t("Your screenshots will appear here after you send them.");
  } catch (error) {
    note.textContent = told(error);
  }
}

search.addEventListener("input", filter);
search.addEventListener("keydown", (event) => {
  if (event.key !== "Escape" || event.isComposing || !search.value) return;
  event.preventDefault();
  event.stopPropagation();
  search.value = "";
  filter();
});
find("#browse-screenshots").onclick = () => {
  openSettings("screenshots");
  search.focus();
  search.select();
};
find("#leave-screenshots").onclick = () => {
  openSettings("account");
  find("#browse-screenshots").focus();
};
find("#open-screenshots").onclick = async () => {
  try {
    await core.invoke("open_screenshots");
  } catch (error) {
    note.textContent = told(error);
  }
};
document.addEventListener("settings-opened", ({ detail }) => { if (detail === "screenshots") void show(); });
// A screenshot can be sent from the overlay while this page is open.
void event.listen("asc:conversations-changed", () => { if (panel.offsetParent) void show(); });
