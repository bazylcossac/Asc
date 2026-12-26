import { locale, t, told } from "./i18n.js";
import { thumb } from "./peek.js";
import { node } from "./providers.js";
import { openSettings } from "./settings.js";
import { view } from "./timeline.js";

const { core, event } = window.__TAURI__;
const find = (selector) => document.querySelector(selector);
const panel = find("[data-panel=screenshots]");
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
  return node("div", "gallery-item", zoom, open);
}

async function show() {
  try {
    const shots = await core.invoke("list_screenshots");
    note.textContent = shots.length ? "" : t("Your screenshots will appear here after you send them.");
    const key = JSON.stringify(shots);
    if (key === drawn) return;
    drawn = key;
    nearby.disconnect();
    const dates = new Intl.DateTimeFormat(locale(), { dateStyle: "medium", timeStyle: "short" });
    gallery.replaceChildren(...shots.map((shot) => item(shot, dates)));
  } catch (error) {
    note.textContent = told(error);
  }
}

find("#browse-screenshots").onclick = () => {
  openSettings("screenshots");
  find("#leave-screenshots").focus();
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
