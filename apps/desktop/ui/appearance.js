import { t } from "./i18n.js";
import { icon, node } from "./providers.js";
import { onSynced, saveSetting } from "./synced.js";

const find = (selector) => document.querySelector(selector);
const root = document.documentElement;
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
/** Every scene has an app icon, a picture and a theme. */
export const scenes = ["dark", "light", "meadow", "fireflies", "sunset", "aurora", "canyon", "glacier", "sakura", "coast"];
/** The dashboard of the website. It has no app icon, so the user picks only the picture. */
export const inBrowser = root.classList.contains("web");
export const titled = (name) => t(name[0].toUpperCase() + name.slice(1));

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
/** What the last visit showed, until the settings arrive. */
export const lastIcon = () => localStorage.getItem("lastIcon") || localStorage.getItem("appIcon") || "meadow";
let appIcon = lastIcon();
let shown = appIcon;
export const currentScene = () => shown;

/** Only an explicit picture override replaces the theme's landscape. */
export function showScene(next = appIcon) {
  appIcon = next;
  const theme = root.dataset.theme;
  shown = ascThemes.scene || (scenes.includes(theme) && localStorage.getItem("iconSceneTheme") !== theme ? theme : appIcon);
  root.dataset.scene = shown;
  root.style.setProperty("--scene", `url("scenes/${shown}.webp")`);
  document.dispatchEvent(new Event("scene-changed"));
}

export function showTheme() {
  const chosen = root.dataset.custom || root.dataset.theme;
  for (const button of options.children) button.setAttribute("aria-pressed", String(button.value === chosen));
  showScene();
}

/** Changes the look with a short fade. */
export function fade(apply) {
  // A new fade ends the one before it, which is no error.
  if (document.startViewTransition && !reduced.matches) document.startViewTransition(apply).ready.catch(() => {});
  else apply();
}

export function setTheme(theme) {
  const custom = ascThemes.current;
  if (theme === root.dataset.theme && !custom && !localStorage.getItem("iconSceneTheme")) return;
  localStorage.removeItem("iconSceneTheme");
  saveSetting("theme", theme);
  if (custom) document.dispatchEvent(new Event("custom-theme-off"));
  fade(() => {
    ascThemes.wear(null);
    showTheme();
  });
}

/** A small picture of the window in this theme. */
export function themeTile(theme, name, scene = theme) {
  const picture = node("img");
  picture.src = `scenes/${scene}.webp`;
  picture.alt = "";
  picture.loading = "lazy";
  const preview = node("span", "theme-preview",
    node("span", "theme-side", node("i"), node("i"), node("i")),
    node("span", "theme-chat", picture, node("span", "theme-write", node("i"))));
  preview.dataset.theme = theme;
  const button = node("button", "theme-option", preview, name);
  button.type = "button";
  button.value = theme;
  return button;
}
for (const theme of scenes) {
  const button = themeTile(theme, titled(theme));
  if (!inBrowser) button.title = t("Right-click to use the icon only");
  button.onclick = () => setTheme(theme);
  options.append(button);
}
showTheme();

/** Takes over a theme or zoom chosen in the other window. */
export function syncLook() {
  ascThemes.start();
  syncZoom();
}

onSynced(["theme"], () => {
  // A custom theme stays over the one of the account.
  ascThemes.wear(ascThemes.current);
  showTheme();
});

const levels = [.5, .67, .75, .8, .9, 1, 1.1, 1.25, 1.5, 1.75, 2];
const bar = find("#zoom-bar");
/** The desktop window and the chat over other apps have their own zoom. */
const ownZoom = root.classList.contains("overlay") ? "overlayZoom" : "zoom";
const zoomOf = (name) => Number(localStorage.getItem(name)) || 1;
/** The settings change the zoom of both. Every other control belongs to its window. */
const zoomFor = (control) => control.closest("[data-zoom-of]")?.dataset.zoomOf || ownZoom;
let zoom = zoomOf(ownZoom);
let hiding;

function showZoom() {
  root.style.setProperty("--zoom", zoom);
  // The bar stays put under the pointer while the view around it changes size.
  bar.style.zoom = 1 / zoom;
  for (const output of document.querySelectorAll("[data-zoom=value]")) output.textContent = Math.round(zoomOf(zoomFor(output)) * 100) + "%";
  for (const button of document.querySelectorAll("[data-zoom=out]")) button.disabled = zoomOf(zoomFor(button)) <= levels[0];
  for (const button of document.querySelectorAll("[data-zoom=in]")) button.disabled = zoomOf(zoomFor(button)) >= levels.at(-1);
}

/** Applies the saved zoom, which another window can have changed. */
function syncZoom() {
  const next = zoomOf(ownZoom);
  if (next !== zoom) {
    zoom = next;
    window.__TAURI__.webview.getCurrentWebview().setZoom(zoom).catch(() => {});
  }
  showZoom();
}
window.addEventListener("storage", ({ key }) => { if (["zoom", "overlayZoom"].includes(key)) syncZoom(); });

/** 1 zooms in, -1 zooms out and 0 resets, like in a browser. */
function changeZoom(direction, name = ownZoom) {
  const now = zoomOf(name);
  const next = direction > 0 ? levels.find((level) => level > now)
    : direction < 0 ? levels.findLast((level) => level < now) : 1;
  if (next) localStorage.setItem(name, next);
  syncZoom();
}

function showBar() {
  bar.hidden = false;
  clearTimeout(hiding);
  hiding = setTimeout(() => { bar.hidden = true; }, 1600);
}
bar.onpointerenter = () => clearTimeout(hiding);
bar.onpointerleave = showBar;

for (const [name, label, direction] of [["out", t("Zoom out"), -1], ["in", t("Zoom in"), 1], ["reset", t("Reset zoom"), 0]]) {
  for (const button of document.querySelectorAll(`[data-zoom=${name}]`)) {
    if (direction) button.append(icon(direction > 0 ? "plus" : "min"));
    button.title = label;
    button.setAttribute("aria-label", label);
    button.onclick = () => changeZoom(direction, zoomFor(button));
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

export function setupSidebarResize(narrow) {
  const shell = find(".shell");
  const sidebar = find("#sidebar");
  const handle = find("#sidebar-resizer");
  let preferred = Number(localStorage.getItem("sidebarWidth")) || null;
  let minimum, maximum, width;

  function apply(value) {
    if (value !== null) {
      width = Math.max(minimum, Math.min(maximum, Math.round(value)));
      shell.style.setProperty("--width", width + "px");
    } else {
      shell.style.removeProperty("--width");
      width = sidebar.offsetWidth;
    }
    handle.setAttribute("aria-valuenow", width);
    handle.setAttribute("aria-valuetext", t("{width} pixels", { width }));
  }

  function fitWindow() {
    // Keep room for the native window controls and the chat when both panes are visible.
    minimum = apple ? Math.max(184, Math.ceil(90 / zoom) + 80) : 184;
    const side = find("#side");
    // In a small window the side question lies over the chat and takes no room.
    const taken = find("#shots").offsetWidth + (getComputedStyle(side).position === "absolute" ? 0 : side.offsetWidth);
    maximum = narrow.matches ? innerWidth - 32 : Math.min(Math.floor(innerWidth / 2), innerWidth - 360 - taken);
    handle.setAttribute("aria-valuemin", minimum);
    handle.setAttribute("aria-valuemax", maximum);
    apply(preferred);
  }

  function save() {
    preferred = width;
    localStorage.setItem("sidebarWidth", width);
  }

  fitWindow();
  window.addEventListener("resize", fitWindow);
  // WebKit can update the overlay media query after the window resize event.
  narrow.addEventListener("change", fitWindow);
  handle.onpointerdown = (event) => {
    if (!event.isPrimary || event.button !== 0) return;
    const startX = event.clientX;
    const startWidth = width;
    handle.setPointerCapture(event.pointerId);
    handle.onpointermove = (move) => {
      if (move.pointerId === event.pointerId) apply(startWidth + move.clientX - startX);
    };
    handle.onlostpointercapture = () => {
      handle.onpointermove = null;
      if (width !== startWidth) save();
    };
  };
  handle.ondblclick = () => {
    localStorage.removeItem("sidebarWidth");
    preferred = null;
    apply(preferred);
  };
  handle.onkeydown = (event) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    apply(width + (event.key === "ArrowLeft" ? -10 : 10));
    save();
  };
}
