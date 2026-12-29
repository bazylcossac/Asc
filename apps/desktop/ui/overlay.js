import { t } from "./i18n.js";

const { invoke } = window.__TAURI__.core;
const { listen } = window.__TAURI__.event;
const appWindow = window.__TAURI__.window.getCurrentWindow();
const { label } = appWindow;
const find = (selector) => document.querySelector(selector);
const root = document.documentElement;
const card = find(".shell");
const pill = find("#pill");
const unfold = find("#unfold");
const prompt = find("#prompt");
/** Room for the shadow around the card. The shadow of the glass is wider. */
const margin = () => root.classList.contains("glass") ? 26 : 14;
let fitted = "";
let foldedWidth = 0;
let busy = false;

/** True in the small window over other apps, false in the desktop window. */
export const overlay = root.classList.contains("overlay");
export const folded = () => root.classList.contains("folded");

const pageZoom = () => Number(localStorage.getItem("overlayZoom")) || 1;
/** A long reply scrolls inside the card instead of covering the screen. */
function limit() {
  root.style.setProperty("--card-height", Math.round(Math.min(620, screen.availHeight * .72) / pageZoom()) + "px");
}

let glassReady = false;
/** Draws the overlay as the system's Liquid Glass where macOS offers it and the user wants it. */
export function useGlass(supported = glassReady) {
  glassReady = supported;
  root.classList.toggle("glass", overlay && supported && localStorage.getItem("glass") !== "off");
  fit();
}

/** The system draws the glass under the page, so it has to know where each piece belongs. */
function glass(zoom) {
  if (!root.classList.contains("glass")) return null;
  const composer = card.classList.contains("collapsed") ? card.querySelectorAll(".composer:not([hidden])") : [];
  const parts = folded() ? [pill] : [card, ...composer, ...document.querySelectorAll(".popup:popover-open")];
  const panes = parts.map((part) => {
    // Offsets ignore the scale and shift of an entrance animation.
    let [x, y] = [0, 0];
    for (let box = part; box; box = box.offsetParent) {
      x += box.offsetLeft;
      y += box.offsetTop;
    }
    const radius = Math.min(parseFloat(getComputedStyle(part).borderTopLeftRadius), part.offsetHeight / 2);
    const [left, top, width, height, corner] = [x, y, part.offsetWidth, part.offsetHeight, radius].map((value) => value * zoom);
    return { x: left, y: top, width, height, radius: corner };
  });
  const style = getComputedStyle(root);
  // themes.css declares the color with a type, so the browser returns it as rgb().
  const tint = style.getPropertyValue("--background").match(/[\d.]+/g).slice(0, 3).map((part) => part / 255);
  const dark = style.colorScheme !== "light";
  return { panes, dark, tint: [...tint, dark ? .3 : .25] };
}

/** Sizes the window to the card with its open menu, so the rest of the screen stays usable. */
export function fit(reveal = false) {
  if (!overlay) return;
  if (reveal) limit();
  const zoom = pageZoom();
  const box = (folded() ? pill : card).getBoundingClientRect();
  let { bottom } = box;
  for (const menu of document.querySelectorAll(".popup:popover-open")) bottom = Math.max(bottom, menu.offsetTop + menu.offsetHeight);
  const width = Math.ceil(((foldedWidth || box.width) + 2 * margin()) * zoom);
  const height = Math.ceil((bottom + margin()) * zoom);
  const under = glass(zoom);
  const size = JSON.stringify([width, height, margin() * zoom, folded(), under]);
  if (size === fitted && !reveal) return;
  fitted = size;
  invoke("fit_overlay", { width, height, margin: margin() * zoom, reveal, folded: folded(), glass: under }).catch(console.error);
}

/** Where a menu may lie: inside the card, or inside the desktop window. */
export function menuArea() {
  if (!overlay) return { left: 8, top: 8, right: innerWidth - 8, bottom: innerHeight - 8 };
  const { left, top, right, bottom } = card.getBoundingClientRect();
  return { left: left + 6, top: top + 6, right: right - 6, bottom: bottom - 6 };
}

/** The room for a menu that ends `gap` over its button. A card that is too short for a usable
 * part of the menu gets taller until the menu closes. */
export function roomOver(button, gap, height) {
  const room = () => button.getBoundingClientRect().top - gap - menuArea().top;
  if (overlay && room() < Math.min(height, 160)) {
    card.style.minHeight = card.offsetHeight + Math.min(height, 240) - room() + "px";
    card.classList.add("grown");
  }
  return room();
}

function shrink() {
  if (document.querySelector(".popup:popover-open")) return;
  card.style.minHeight = "";
  card.classList.remove("grown");
}

/** Folds the card into a small bar that waits for the reply. */
export function fold(value) {
  if (folded() === value) return;
  root.classList.toggle("folded", value);
  // Keep the bar under the pointer even if the answer or the thread title changes mid-drag.
  foldedWidth = value ? Math.ceil(pill.getBoundingClientRect().width) : 0;
  pill.style.width = value ? foldedWidth + "px" : "";
  if (!value) pill.dataset.state = busy ? "working" : "";
  fit();
}

export const hide = () => invoke("hide_overlay");
/** Continues in the desktop window. */
export const handOff = (handoff) => invoke("open_in_app", { handoff });

/** What the folded bar says. A reply that ends while it is folded stays marked as new. */
export function showStatus({ running, asking, name, title }) {
  if (!overlay) return;
  const state = asking ? "asks" : running ? "working" : busy && folded() ? "ready" : folded() ? pill.dataset.state : "";
  busy = running;
  pill.dataset.state = state;
  find("#pill-status").textContent = { asks: t("{provider} has a question", { provider: name }), working: t("{provider} is answering…", { provider: name }), ready: t("Reply ready") }[state] || title;
}

function setupBars() {
  const titlebar = find(".titlebar");
  const open = () => {
    fold(false);
    document.dispatchEvent(new CustomEvent("unfolded"));
    prompt.focus();
  };
  find("#fold").onclick = () => fold(true);

  // Tauri starts a drag on the first press and maximizes on the second. In the
  // overlay, wait for movement so a double-click can fold or unfold instead.
  let firstBar;
  let dragged = false;
  for (const bar of [titlebar, pill]) {
    for (const part of [bar, ...bar.querySelectorAll("[data-tauri-drag-region]")]) {
      part.removeAttribute("data-tauri-drag-region");
    }
    bar.onpointerdown = (down) => {
      const button = down.target.closest("button");
      if (down.button !== 0 || !down.isPrimary || (button && button !== unfold)) return;
      dragged = false;
      const handle = button || bar;
      handle.setPointerCapture(down.pointerId);
      handle.onpointermove = (move) => {
        if (move.pointerId !== down.pointerId || !(move.buttons & 1)) return;
        if (Math.hypot(move.clientX - down.clientX, move.clientY - down.clientY) < 4) return;
        dragged = true;
        handle.releasePointerCapture(down.pointerId);
        appWindow.startDragging().catch(console.error);
      };
      handle.onlostpointercapture = () => { handle.onpointermove = null; };
    };
    // A single click on the folded title already opens the chat. The second
    // click can land on the newly exposed titlebar, even on one of its buttons.
    bar.onmousedown = (event) => {
      if (event.detail === 1) firstBar = bar;
      if (event.detail === 2 && firstBar !== bar) event.preventDefault();
    };
    bar.addEventListener("click", (event) => {
      if (event.detail === 2 && firstBar !== bar) event.stopPropagation();
    }, true);
    bar.ondblclick = (event) => {
      if (firstBar !== bar || dragged || event.target.closest("button")) return;
      if (bar === pill) open();
      else fold(true);
    };
  }
  unfold.onclick = (event) => { if (!dragged || !event.detail) open(); };
}

if (overlay) {
  setupBars();
  let cards = 1;
  listen("asc:card-focused", ({ payload: [focused, open] }) => {
    cards = open;
    // Typing and the next Tab go on in this card.
    if (focused === label && document.activeElement === document.body) (folded() ? unfold : prompt).focus();
  }).catch(console.error);
  // Esc was pressed in another app. It does here what it does with the keyboard in this card.
  listen("asc:escape", ({ payload }) => {
    if (payload !== label || folded()) return;
    const top = [...document.querySelectorAll("[popover]:popover-open, dialog[open]")].at(-1);
    (document.activeElement || document.body).dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    // The browser closes these only for a real key.
    if (top?.matches("dialog[open]")) top.close();
    else if (top?.matches(":popover-open")) top.hidePopover();
  }).catch(console.error);
  // Tab keeps its usual meaning for one card, and in menus, questions and the list of threads.
  document.addEventListener("keydown", (event) => {
    // It can also accept the suggested question.
    if (event.key !== "Tab" || event.defaultPrevented || cards < 2 || event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
    if (!event.target.matches("body, #prompt, #unfold") || document.querySelector("[popover]:popover-open, dialog[open]")) return;
    event.preventDefault();
    invoke("switch_card", { back: event.shiftKey }).catch(console.error);
  });
  const observer = new ResizeObserver(() => fit());
  observer.observe(card);
  observer.observe(pill);
  for (const composer of document.querySelectorAll(".composer")) observer.observe(composer);
  // The list of threads covers the message field without a change in size.
  new MutationObserver(() => fit()).observe(card, { attributeFilter: ["class"] });
  // Zoom changes the size of the page without changing the size of the card.
  window.addEventListener("resize", () => {
    limit();
    // The system can restore a narrower window during a move. Retry the requested size.
    if (folded() && innerWidth + 2 < foldedWidth + 2 * margin()) fitted = "";
    fit();
  });
  document.addEventListener("toggle", (event) => {
    fit();
    // The menu fades out first.
    if (event.newState === "closed") setTimeout(shrink, 180);
    // Typing goes to the question again, not to the button that opened the menu.
    if (event.newState === "closed" && document.activeElement?.matches("body, [popovertarget]")) prompt.focus();
  }, true);
  prompt.rows = 1;
  limit();
}
