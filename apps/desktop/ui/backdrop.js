import { currentScene, inBrowser } from "./appearance.js";
import { startBackdrop } from "./scenery.js";

const find = (selector) => document.querySelector(selector);
const host = find("#backdrop");
const empty = find("#empty");
const scenery = find("#chat-scenery");
const motion = find("#chat-motion");
const glass = find("#glass-input");
const root = document.documentElement;
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
/** The landscape fades out before it stops, see .backdrop in style.css. */
const FADE_TIME = 400;

/** A new thread starts with a list, or with the landscape of the theme. */
const scenic = () => localStorage.getItem("chatScenery") === "on";
/** The system can ask for less motion. A choice in the settings counts more. */
const moving = () => (localStorage.getItem("chatMotion") || (reduced.matches ? "off" : "on")) === "on";

/** The message box is glass. The overlay has a glass of its own, see useGlass() in overlay.js. */
const glassy = () => !root.classList.contains("overlay") && localStorage.getItem("glassInput") === "on";

let wanted = false;
let running = "";
let stop;
let stopping;

function halt() {
  clearTimeout(stopping);
  stop?.();
  stop = undefined;
  running = "";
}

function update() {
  const scene = currentScene();
  const shown = wanted && scenic();
  empty.classList.toggle("scenic", scenic());
  root.classList.toggle("glass-input", glassy());
  // What lies on the landscape takes its colors. In the light theme it also covers the title bar.
  const light = shown && (root.dataset.theme === "light" || scene === "light") && !find(".shell").classList.contains("in-settings");
  for (const [part, on] of [[empty, scenic()], [find(".titlebar"), light], [find(".compose-area"), light && glassy()]]) {
    if (on) part.dataset.theme = scene;
    else delete part.dataset.theme;
  }
  host.classList.toggle("shown", shown);
  scenery.checked = scenic();
  motion.checked = moving();
  glass.checked = glassy();
  find("#chat-motion-setting").hidden = !scenic();
  clearTimeout(stopping);
  if (!shown) {
    if (stop) stopping = setTimeout(halt, FADE_TIME);
    return;
  }
  const next = `${scene} ${moving()}`;
  if (next === running) return;
  halt();
  running = next;
  stop = startBackdrop(host, { folder: "scenes/", name: scene, moving: moving(), rests: !inBrowser });
}

/** Tells whether the window shows the start of a new thread. */
export function showBackdrop(show) {
  if (show === wanted) return;
  wanted = show;
  update();
}

for (const [box, name] of [[scenery, "chatScenery"], [motion, "chatMotion"], [glass, "glassInput"]]) {
  box.addEventListener("change", () => {
    localStorage.setItem(name, box.checked ? "on" : "off");
    update();
  });
}
for (const change of ["scene-changed", "settings-opened", "settings-closed"]) document.addEventListener(change, update);
reduced.addEventListener("change", update);
update();
