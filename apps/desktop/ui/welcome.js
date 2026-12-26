import { currentScene, inBrowser, setTheme } from "./appearance.js";
import { t, told } from "./i18n.js";
import { overlay } from "./overlay.js";
import { canSend, providers, setupRow } from "./providers.js";
import { startScenery } from "./scenery.js";

const { core } = window.__TAURI__;
const root = document.documentElement;
const screen = document.querySelector("#welcome");
const find = (selector) => screen.querySelector(selector);
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const wait = (time) => new Promise((resolve) => setTimeout(resolve, time));
/** Long enough to read that it worked, short enough not to wait for it. */
const DONE_TIME = 1700;
const LEAVE_TIME = 700;
/** Opened from the settings, the screen returns there. At the first start it leads to the chat. */
let firstStart = false;
let stopScenery;

// A modal screen covers the app's own window buttons on Windows and Linux.
const buttons = document.querySelector(".window-buttons").cloneNode(true);
for (const button of buttons.children) {
  const { id } = button;
  button.removeAttribute("id");
  button.onclick = () => document.querySelector("#" + id).click();
}
screen.prepend(buttons);

function show(step) {
  screen.dataset.step = step;
  for (const part of screen.querySelectorAll("[data-for]")) part.inert = part.dataset.for !== step;
  if (step !== "closed" && step !== "leaving") screen.setAttribute("aria-labelledby", `welcome-${step}`);
}

function showProviders() {
  if (screen.open) find("#welcome-providers").replaceChildren(...providers.map(setupRow));
}
document.addEventListener("providers-changed", showProviders);

/** A server without GitHub keys, or one that is not reachable, offers Google only. */
async function showMethods() {
  const methods = await core.invoke("asc_sign_in_methods").catch(() => []);
  find("[data-method=github]").hidden = !methods.includes("github");
}

function open() {
  find("#welcome-error").textContent = "";
  find("#welcome-skip").textContent = firstStart ? t("Continue without an account") : t("Not now");
  show("closed");
  screen.dataset.theme = currentScene();
  if (!screen.open) screen.showModal();
  showProviders();
  void showMethods();
  stopScenery ??= startScenery(find(".welcome-show"), {
    folder: "scenes/",
    t,
    first: currentScene(),
    onScene: (name) => { screen.dataset.theme = name; },
    onUse: setTheme,
    rests: !inBrowser,
  });
  screen.focus();
  // The closed state has to be drawn once, so there is something to move from.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (screen.dataset.step === "closed") show("intro");
  }));
}

async function leave() {
  if (firstStart) localStorage.setItem("welcomed", "1");
  delete root.dataset.greeting;
  show("leaving");
  await wait(reduced.matches ? 300 : LEAVE_TIME);
  if (screen.dataset.step === "leaving") screen.close();
}

async function signIn(provider) {
  find("#welcome-error").textContent = "";
  show("waiting");
  let finished = false;
  try {
    finished = await core.invoke("asc_sign_in", { provider });
  } catch (error) {
    find("#welcome-error").textContent = told(error);
  }
  // A new capture closes this screen, while the browser may still be open.
  if (!screen.open) return document.dispatchEvent(new Event("account-changed"));
  if (!finished) return show("intro");
  const account = await core.invoke("asc_account").catch(() => ({}));
  document.dispatchEvent(new Event("account-changed"));
  localStorage.setItem("welcomed", "1");
  // Without a working CLI there is nothing to do in the chat yet, so the user decides when to go.
  const ready = !firstStart || providers.some(canSend);
  find("#welcome-email").textContent = account.email || "";
  find("#welcome-next").hidden = find("#welcome-open").hidden = ready;
  show("done");
  if (!ready) return;
  await wait(DONE_TIME);
  if (screen.dataset.step === "done") await leave();
}

for (const button of screen.querySelectorAll("[data-method]")) button.onclick = () => signIn(button.dataset.method);
find("#welcome-skip").onclick = leave;
find("#welcome-open").onclick = leave;
const cancel = () => core.invoke("cancel_asc_sign_in");
find("#welcome-cancel").onclick = cancel;
screen.addEventListener("cancel", (event) => {
  event.preventDefault();
  if (screen.dataset.step === "waiting") void cancel();
  if (["intro", "done"].includes(screen.dataset.step)) void leave();
});
// Escape belongs to this screen, not to the settings behind it.
screen.addEventListener("keydown", (event) => {
  if (event.key === "Escape") event.stopPropagation();
});
screen.addEventListener("close", () => {
  show("closed");
  stopScenery?.();
  stopScenery = undefined;
  delete root.dataset.greeting;
  if (!document.querySelector(".in-settings")) document.querySelector("#prompt").focus();
});

export function openSignIn() {
  firstStart = false;
  open();
}

/** Greets a new user once. Builds without a server have nothing to sign in to. */
async function greet() {
  const { state } = await core.invoke("asc_account").catch(() => ({}));
  if (state === "signedOut") {
    firstStart = true;
    return open();
  }
  if (state === "connected" || state === "offline") localStorage.setItem("welcomed", "1");
  delete root.dataset.greeting;
}
show("closed");
// The overlay loads this page too, and has no room for the screen.
if (!overlay && !localStorage.getItem("welcomed")) void greet();
