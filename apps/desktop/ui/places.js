import { t, told } from "./i18n.js";
import { overlay } from "./overlay.js";
import { node } from "./providers.js";
import { onSynced, saveSetting } from "./synced.js";

const find = (selector) => document.querySelector(selector);
const mode = find("#chat-places");
const editor = find("#places");
const state = find("#places-state");
const desk = find("#desk");
const add = find("#add-place");
const set = find("#set-places");
const hint = find("#places-hint");
/** A browser cannot put windows on the screen, so the dashboard has a picture of the screens. */
const web = document.documentElement.classList.contains("web");
const MAX = 5;
/** Where a new place starts. The first free one is used. */
const STARTS = [[1, 0], [0, 0], [1, 1], [0, 1], [0.5, 0.5]];
/** A place sticks to the edges and the middle of a screen within this many pixels of the picture. */
const SNAP = 6;

/** From Asc Desktop. A browser alone knows only the screen that it is on. */
let screens;
/** While a place is dragged or saved, it is ahead of the saved setting. */
let draft;
let scale = 1;

const saved = () => JSON.parse(localStorage.getItem("places") || "null") || { automatic: true, spots: [start(STARTS[0])] };
const places = () => draft || saved();
const opensWindows = () => localStorage.getItem("nextCapture") === "window";
/** One chat uses the first place. The others wait until new screenshots open more chats. */
const shown = () => opensWindows() ? places().spots : places().spots.slice(0, 1);
const clamp = (value, low, high) => Math.max(low, Math.min(value, high));

function browserScreen() {
  const { width, height, availWidth, availHeight } = window.screen;
  const top = Math.max(0, height - availHeight);
  return {
    frame: { x: 0, y: 0, width, height },
    area: { x: 0, y: top, width: Math.min(width, availWidth), height: height - top },
    card: [440, 300],
  };
}

/** The screens in the picture. One that a place needs and that is not connected stands on the right. */
function layout() {
  const list = screens?.length ? [...screens] : [browserScreen()];
  const needed = Math.max(...shown().map(({ screen }) => screen)) + 1;
  while (list.length < needed) {
    const { frame, area, card } = list[0];
    const right = Math.max(...list.map((item) => item.frame.x + item.frame.width)) + frame.width / 20;
    list.push({
      missing: true,
      card,
      frame: { ...frame, x: right },
      area: { ...area, x: right + area.x - frame.x },
    });
  }
  return list;
}

const freeSpace = ({ frame, card }) => [Math.max(1, frame.width - card[0]), Math.max(1, frame.height - card[1])];
/** A new place starts next to the menu bar and the Dock, not over them. */
function start([x, y]) {
  const screen = screens?.[0] ?? browserScreen();
  const { area, card } = screen;
  return { screen: 0, ...share([area.x + x * Math.max(0, area.width - card[0]), area.y + y * Math.max(0, area.height - card[1])], screen, 1) };
}
/** The left top corner of a place, in the units of the screens. */
function corner({ x, y }, screen) {
  const [width, height] = freeSpace(screen);
  return [screen.frame.x + x * width, screen.frame.y + y * height];
}
/** Turns a corner back into shares of the free space. */
function share([left, top], screen, snap = SNAP / scale) {
  const [width, height] = freeSpace(screen);
  const part = (value, space) => {
    const near = [0, 0.5, 1].find((line) => Math.abs(value - line * space) < snap);
    return near ?? Math.round(clamp(value / space, 0, 1) * 1e4) / 1e4;
  };
  return { x: part(left - screen.frame.x, width), y: part(top - screen.frame.y, height) };
}

function distance([x, y], { frame }) {
  return Math.hypot(x - clamp(x, frame.x, frame.x + frame.width), y - clamp(y, frame.y, frame.y + frame.height));
}

function change(spots) {
  draft = { ...places(), spots };
}
function save() {
  const value = draft;
  draft = undefined;
  if (value) saveSetting("places", value);
  render();
}

const screenName = (index) => index ? t("Screen {number}", { number: index + 1 }) : t("Main screen");
function describe(spot, index) {
  const percent = (value) => Math.round(value * 100) + "%";
  return t("Chat {number}. {screen}. {left} from the left, {top} from the top.", { number: index + 1, screen: screenName(spot.screen), left: percent(spot.x), top: percent(spot.y) });
}

function put(item, spot, list) {
  const screen = list[spot.screen];
  const [left, top] = corner(spot, screen);
  const origin = desk.origin;
  item.style.left = (left - origin[0]) * scale + "px";
  item.style.top = (top - origin[1]) * scale + "px";
  item.style.width = Math.min(screen.card[0], screen.frame.width) * scale + "px";
  item.style.height = Math.min(screen.card[1], screen.frame.height) * scale + "px";
}

function drag(event, index, list) {
  if (event.button !== 0 || event.target.closest(".remove-place")) return;
  event.preventDefault();
  const item = event.currentTarget;
  item.focus({ preventScroll: true });
  const box = item.getBoundingClientRect();
  const grip = [event.clientX - box.left, event.clientY - box.top];
  const from = [event.clientX, event.clientY];
  let moved = false;
  item.setPointerCapture(event.pointerId);
  const move = ({ clientX, clientY }) => {
    // A click without a movement must not snap the place somewhere else.
    if (!moved && Math.hypot(clientX - from[0], clientY - from[1]) < 3) return;
    moved = true;
    item.classList.add("dragging");
    const picture = desk.getBoundingClientRect();
    const at = (x, y) => [(x - picture.left) / scale + desk.origin[0], (y - picture.top) / scale + desk.origin[1]];
    const pointer = at(clientX, clientY);
    const distances = list.map((screen) => distance(pointer, screen));
    const screen = distances.indexOf(Math.min(...distances));
    const spot = { screen, ...share(at(clientX - grip[0], clientY - grip[1]), list[screen]) };
    change(places().spots.map((old, other) => other === index ? spot : old));
    put(item, spot, list);
  };
  item.addEventListener("pointermove", move);
  item.addEventListener("pointerup", move);
  item.addEventListener("lostpointercapture", () => {
    item.removeEventListener("pointermove", move);
    item.removeEventListener("pointerup", move);
    item.classList.remove("dragging");
    if (moved) finish(index);
  }, { once: true });
}

/** Saves and keeps the focus on the same place. */
function finish(index) {
  save();
  desk.querySelectorAll(".place")[Math.min(index, shown().length - 1)]?.focus({ preventScroll: true });
}

function remove(index) {
  if (places().spots.length < 2) return;
  change(places().spots.filter((_, other) => other !== index));
  finish(index);
}

/** The next screen in this direction, the nearest one first. */
function neighbor(list, from, [right, down]) {
  const { frame } = list[from];
  const middle = ({ frame: { x, y, width, height } }) => [x + width / 2, y + height / 2];
  const [x, y] = middle(list[from]);
  const candidates = list.map((screen, index) => ({ index, at: middle(screen), frame: screen.frame })).filter(({ frame: other }) =>
    right > 0 ? other.x >= frame.x + frame.width - 1
      : right < 0 ? other.x + other.width <= frame.x + 1
        : down > 0 ? other.y >= frame.y + frame.height - 1
          : other.y + other.height <= frame.y + 1);
  candidates.sort((a, b) => Math.hypot(a.at[0] - x, a.at[1] - y) - Math.hypot(b.at[0] - x, b.at[1] - y));
  return candidates[0]?.index;
}

const ARROWS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
function press(event, index, list) {
  if (event.target !== event.currentTarget) return;
  if (["Delete", "Backspace"].includes(event.key)) {
    event.preventDefault();
    return remove(index);
  }
  const arrow = ARROWS[event.key];
  if (!arrow || event.ctrlKey || event.metaKey || event.altKey) return;
  event.preventDefault();
  const step = event.shiftKey ? 0.01 : 0.05;
  const spot = { ...places().spots[index] };
  const axis = arrow[0] ? "x" : "y";
  const direction = arrow[0] || arrow[1];
  // From the edge the place goes on to the next screen.
  if (spot[axis] === (direction > 0 ? 1 : 0)) {
    const next = neighbor(list, spot.screen, arrow);
    if (next === undefined) return;
    spot.screen = next;
    spot[axis] = direction > 0 ? 0 : 1;
  } else {
    spot[axis] = Math.round(clamp(spot[axis] + direction * step, 0, 1) * 1e4) / 1e4;
  }
  change(places().spots.map((old, other) => other === index ? spot : old));
  finish(index);
}

function placeItem(spot, index, list) {
  const several = shown().length > 1;
  const item = node("div", "place", node("span", "", several ? String(index + 1) : ""));
  item.tabIndex = 0;
  item.setAttribute("role", "group");
  item.setAttribute("aria-label", describe(spot, index));
  item.setAttribute("aria-describedby", "places-hint");
  if (several) {
    const button = node("button", "remove-place", "×");
    button.type = "button";
    button.title = t("Remove this place");
    button.setAttribute("aria-label", t("Remove place {number}", { number: index + 1 }));
    button.onclick = () => remove(index);
    item.append(button);
  }
  item.addEventListener("pointerdown", (event) => drag(event, index, list));
  item.addEventListener("keydown", (event) => press(event, index, list));
  put(item, spot, list);
  return item;
}

function render() {
  if (overlay) return;
  const { automatic, spots } = places();
  mode.value = automatic ? "automatic" : "chosen";
  editor.hidden = automatic;
  const count = shown().length;
  state.textContent = automatic ? t("Automatic") : t("{count} places", { count });
  if (!web) {
    hint.textContent = opensWindows()
      ? t("Each new screenshot opens a chat in the first free place. When all are taken, the next one lies a step away from the last one.")
      : t("To give more chats a place, set “When a chat is already open” to “Open another chat”.");
    return;
  }
  const width = desk.clientWidth;
  // Hidden or folded settings have no size. They are drawn when they open.
  if (automatic || !width) return;
  const list = layout();
  const frames = list.map(({ frame }) => frame);
  const left = Math.min(...frames.map(({ x }) => x));
  const top = Math.min(...frames.map(({ y }) => y));
  const wide = Math.max(...frames.map(({ x, width }) => x + width)) - left;
  const tall = Math.max(...frames.map(({ y, height }) => y + height)) - top;
  scale = Math.min(width / wide, 260 / tall);
  desk.style.height = Math.ceil(tall * scale) + "px";
  // The picture stands in the middle.
  desk.origin = [left - (width / scale - wide) / 2, top];
  desk.replaceChildren(...list.map(({ frame, missing }, index) => {
    const item = node("div", missing ? "screen missing" : "screen", node("span", "", screenName(index) + (missing ? " · " + t("not connected") : "")));
    item.style.left = (frame.x - desk.origin[0]) * scale + "px";
    item.style.top = (frame.y - top) * scale + "px";
    item.style.width = frame.width * scale + "px";
    item.style.height = frame.height * scale + "px";
    return item;
  }), ...shown().map((spot, index) => placeItem(spot, index, list)));
  add.hidden = !opensWindows();
  add.disabled = spots.length >= MAX;
  hint.textContent = (opensWindows()
    ? t("Drag the chats, or move them with the arrow keys. Each new screenshot opens a chat in the first free place. When all are taken, the next one lies a step away from the last one.")
    : t("Drag the chat, or move it with the arrow keys. To give more chats a place, set “When a chat is already open” to “Open another chat”."))
    + (screens?.length ? "" : " " + t("Connect Asc Desktop to see all your screens."));
}

mode.addEventListener("change", () => {
  draft = { ...places(), automatic: mode.value === "automatic" };
  save();
});
add.onclick = () => {
  const { spots } = places();
  const taken = ({ x, y }) => spots.some((spot) => !spot.screen && Math.abs(spot.x - x) < .2 && Math.abs(spot.y - y) < .2);
  const starts = STARTS.map(start);
  change([...spots, starts.find((place) => !taken(place)) || starts.at(-1)]);
  finish(spots.length);
};

/** Stand-ins of the chats open over the real screens, and this window waits until they are set. */
set.onclick = async () => {
  set.disabled = true;
  await window.__TAURI__.core.invoke("start_placing").catch((error) => { hint.textContent = told(error); });
  set.disabled = false;
};

/** Draws the screens of this computer. Without news the picture stays, also during a drag. */
export function showPlaces(next = screens) {
  if (JSON.stringify(next) === JSON.stringify(screens)) return;
  screens = next;
  if (!draft) render();
}

if (!overlay) {
  set.hidden = web;
  desk.hidden = add.hidden = !web;
  onSynced(["places", "nextCapture"], () => { if (!draft) render(); });
  document.addEventListener("next-capture-changed", render);
  // It also runs when the settings open and the picture gets its size.
  find("#places-setting").addEventListener("toggle", () => { if (!draft) render(); });
  new ResizeObserver(() => { if (!draft) render(); }).observe(desk);
  render();
}
