import { icon, node } from "./providers.js";

const find = (selector) => document.querySelector(selector);
const root = document.documentElement;
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
/** Every scene has an app icon, a picture and a theme. */
export const scenes = ["meadow", "fireflies", "sunset", "aurora", "canyon", "glacier", "sakura", "coast"];
export const titled = (name) => name[0].toUpperCase() + name.slice(1);

// A keyboard shortcut answers at once, so only the pointer starts movement.
document.addEventListener("keydown", () => { root.dataset.input = "keys"; }, true);
document.addEventListener("pointerdown", () => { root.dataset.input = "pointer"; }, true);
export const canMove = () => !reduced.matches && root.dataset.input !== "keys";

/** Changes the layout at once, then slides each part from where it was. */
export function slide(parts, change) {
  const running = slide.running ||= new Map();
  const place = (part) => {
    const box = part.getBoundingClientRect();
    return box.width && (part.closest(".titlebar") ? box.left : box.left + box.width / 2);
  };
  const before = parts.map(place);
  for (const part of parts) running.get(part)?.cancel();
  change();
  if (!canMove()) return;
  for (const [index, shift] of parts.map(place).entries()) {
    if (!shift || !before[index] || shift === before[index]) continue;
    running.set(parts[index], parts[index].animate(
      [{ transform: `translateX(${before[index] - shift}px)` }, { transform: "none" }],
      { duration: 260, easing: "cubic-bezier(.32, .72, 0, 1)" },
    ));
  }
}

const options = find("#theme-options");
let appIcon = scenes[0];

/** The empty view shows the scene of the theme, or of the app icon in the plain themes. */
export function showScene(next = appIcon) {
  appIcon = next;
  find(".scene img").src = `scenes/${scenes.includes(root.dataset.theme) ? root.dataset.theme : appIcon}.webp`;
}

function showTheme() {
  for (const button of options.children) button.setAttribute("aria-pressed", String(button.value === root.dataset.theme));
  showScene();
}

function setTheme(theme) {
  if (theme === root.dataset.theme) return;
  localStorage.setItem("theme", theme);
  const apply = () => {
    root.dataset.theme = theme;
    showTheme();
  };
  if (document.startViewTransition && !reduced.matches) document.startViewTransition(apply);
  else apply();
}

for (const theme of ["dark", "light", ...scenes]) {
  let picture = node("span", "theme-lines", node("i"), node("i"));
  if (scenes.includes(theme)) {
    picture = node("img");
    picture.src = `scenes/${theme}.webp`;
    picture.alt = "";
    picture.loading = "lazy";
  }
  const preview = node("span", "theme-preview",
    node("span", "theme-side", node("i"), node("i"), node("i")),
    node("span", "theme-chat", picture, node("span", "theme-write", node("i"))));
  preview.dataset.theme = theme;
  const button = node("button", "theme-option", preview, titled(theme));
  button.type = "button";
  button.value = theme;
  button.onclick = () => setTheme(theme);
  options.append(button);
}
showTheme();

const levels = [.5, .67, .75, .8, .9, 1, 1.1, 1.25, 1.5, 1.75, 2];
const bar = find("#zoom-bar");
let zoom = Number(localStorage.getItem("zoom")) || 1;
let hiding;

function showZoom() {
  root.style.setProperty("--zoom", zoom);
  // The bar stays put under the pointer while the view around it changes size.
  bar.style.zoom = 1 / zoom;
  for (const output of document.querySelectorAll("[data-zoom=value]")) output.textContent = Math.round(zoom * 100) + "%";
  for (const button of document.querySelectorAll("[data-zoom=out]")) button.disabled = zoom <= levels[0];
  for (const button of document.querySelectorAll("[data-zoom=in]")) button.disabled = zoom >= levels.at(-1);
}

/** 1 zooms in, -1 zooms out and 0 resets, like in a browser. */
function changeZoom(direction) {
  const next = direction > 0 ? levels.find((level) => level > zoom)
    : direction < 0 ? levels.findLast((level) => level < zoom) : 1;
  if (next && next !== zoom) {
    zoom = next;
    localStorage.setItem("zoom", zoom);
    window.__TAURI__.webview.getCurrentWebview().setZoom(zoom).catch(() => {});
  }
  showZoom();
}

function showBar() {
  bar.hidden = false;
  clearTimeout(hiding);
  hiding = setTimeout(() => { bar.hidden = true; }, 1600);
}
bar.onpointerenter = () => clearTimeout(hiding);
bar.onpointerleave = showBar;

for (const [name, label, direction] of [["out", "Zoom out", -1], ["in", "Zoom in", 1], ["reset", "Reset zoom", 0]]) {
  for (const button of document.querySelectorAll(`[data-zoom=${name}]`)) {
    if (direction) button.append(icon(direction > 0 ? "plus" : "min"));
    button.title = label;
    button.setAttribute("aria-label", label);
    button.onclick = () => changeZoom(direction);
  }
}
showZoom();

const apple = navigator.platform.startsWith("Mac");
document.addEventListener("keydown", (event) => {
  // AltGr reports Ctrl and Alt together. The shortcut field handles its own keys.
  if (event.defaultPrevented || !(apple ? event.metaKey : event.ctrlKey) || event.altKey) return;
  const direction = ["+", "="].includes(event.key) ? 1 : ["-", "_"].includes(event.key) ? -1
    : event.key === "0" ? 0 : null;
  if (direction === null) return;
  event.preventDefault();
  changeZoom(direction);
  showBar();
});

let turned = 0;
document.addEventListener("wheel", (event) => {
  if (!event.ctrlKey) return;
  event.preventDefault();
  // A touchpad pinch sends many small steps, a mouse wheel sends one of about 100.
  if (Math.sign(event.deltaY) !== Math.sign(turned)) turned = 0;
  turned += event.deltaY;
  if (Math.abs(turned) < 50) return;
  changeZoom(-Math.sign(turned));
  turned = 0;
  showBar();
}, { passive: false });
