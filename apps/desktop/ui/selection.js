import { t, told } from "./i18n.js";
import "./translate.js";

const { invoke } = window.__TAURI__.core;
const screen = document.querySelector("#capture-screen");
const region = document.querySelector("#region");
const hint = document.querySelector("#capture-hint");
let start;
let sending = false;

const cancel = () => invoke("cancel_capture");
document.querySelector("#discard").addEventListener("click", cancel);
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") void cancel();
});

function box(event) {
  const x = Math.max(0, Math.min(event.clientX, innerWidth));
  const y = Math.max(0, Math.min(event.clientY, innerHeight));
  return {
    left: Math.min(start.x, x),
    top: Math.min(start.y, y),
    right: Math.max(start.x, x),
    bottom: Math.max(start.y, y),
  };
}

document.body.addEventListener("pointerdown", (event) => {
  if (sending || event.button !== 0 || event.target.closest("button")) return;
  start = { x: event.clientX, y: event.clientY };
  document.body.setPointerCapture(event.pointerId);
  region.style.cssText = `left:${start.x}px;top:${start.y}px;width:0;height:0`;
  region.hidden = false;
});

document.body.addEventListener("pointermove", (event) => {
  if (!start) return;
  const { left, top, right, bottom } = box(event);
  region.style.cssText = `left:${left}px;top:${top}px;width:${right - left}px;height:${bottom - top}px`;
});

document.body.addEventListener("pointercancel", () => {
  start = undefined;
  region.hidden = true;
});

document.body.addEventListener("pointerup", async (event) => {
  if (!start) return;
  const { left, top, right, bottom } = box(event);
  start = undefined;
  if (right - left < 4 || bottom - top < 4) {
    region.hidden = true;
    return;
  }
  sending = true;
  hint.textContent = t("Attaching screenshot…");
  try {
    await invoke("finish_capture", {
      region: { left: left / innerWidth, top: top / innerHeight, right: right / innerWidth, bottom: bottom / innerHeight },
    });
  } catch (error) {
    sending = false;
    region.hidden = true;
    hint.textContent = told(error);
  }
});

try {
  screen.src = await invoke("capture_preview");
} catch (error) {
  hint.textContent = told(error);
}
