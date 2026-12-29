import { refreshAccount } from "./account.js";
import { currentScene, inBrowser, lastIcon, scenes, showScene, titled } from "./appearance.js";
import { setupLanguages } from "./dictation.js";
import { predicting, setPredicting } from "./followup.js";
import { language, languages, t, told } from "./i18n.js";
import { handOff, overlay } from "./overlay.js";
import { showPlaces } from "./places.js";
import { node, renderAccounts } from "./providers.js";
import { setSuggesting, suggesting } from "./suggestions.js";
import { onSynced, saveSetting, startSettings } from "./synced.js";

const { core } = window.__TAURI__;
const ask = (name, args) => core.invoke(name, args);
const find = (selector) => document.querySelector(selector);
const apple = navigator.platform.startsWith("Mac");
const shell = find(".shell");
const result = find("#settings-result");
const iconPicker = find("#icon-picker");
const iconOptions = find("#icon-options");
const iconResult = find("#icon-result");
const themeMenu = find("#theme-menu");
const useIcon = themeMenu.querySelector("button");
const keepChoice = find("#keep-days");
const oldDialog = find("#old-dialog");
let keptDays = "0";
let selectedIcon = lastIcon();
let iconRevision = 0;
let iconSaving = false;

export const settingsOpen = () => shell.classList.contains("in-settings");

/** `part` is a selector of something further down that has to be in sight. */
export function openSettings(panel = "general", part) {
  if (overlay) return void handOff({ settings: panel });
  themeMenu.hidePopover();
  shell.classList.add("in-settings");
  result.textContent = "";
  iconResult.textContent = "";
  if (panel === "models") renderAccounts();
  if (panel === "account") void refreshAccount();
  for (const item of document.querySelectorAll("[data-panel]")) item.hidden = item.dataset.panel !== panel;
  for (const link of document.querySelectorAll("[data-open]")) {
    // These have no row of their own.
    if (link.dataset.open === ({ screenshots: "account", "theme-editor": "appearance" }[panel] || panel)) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  find("#settings-view").scrollTop = 0;
  if (part) find(part).scrollIntoView({ block: "nearest" });
  document.dispatchEvent(new CustomEvent("settings-opened", { detail: panel }));
}

export function closeSettings() {
  if (!settingsOpen()) return;
  themeMenu.hidePopover();
  shell.classList.remove("in-settings");
  document.dispatchEvent(new Event("settings-closed"));
  find("#prompt").focus();
}

for (const link of document.querySelectorAll("[data-open]")) link.onclick = () => openSettings(link.dataset.open);
find("#settings").title = `${t("Settings")} (${apple ? "⌘ " : "Ctrl "},)`;
find("#settings").onclick = () => openSettings();
find("#limits").onclick = () => openSettings("models");
find("#back").onclick = closeSettings;
document.addEventListener("open-settings", (event) => openSettings(event.detail));

const names = {
  CommandOrControl: apple ? "Cmd" : "Ctrl",
  Super: apple ? "Cmd" : navigator.platform.startsWith("Win") ? "Win" : "Super",
  Alt: apple ? "Option" : "Alt",
};
const readable = (shortcut) => shortcut.split("+").map((key) => names[key] || key).join(" + ");
const instant = find("#shortcut");
const holdKeys = find("#hold-keys");
const holdDelay = find("#hold");
const defaultHold = apple ? "Super" : "Ctrl";
let savedHold;

function showReservation(keys) {
  const modifiersOnly = keys.split("+").every((key) => ["Ctrl", "Alt", "Super", "Shift"].includes(key));
  find("#hold-note").hidden = modifiersOnly || holdDelay.value === "0";
}

function showHold({ holdKeys: keys, holdDelay: delay }) {
  savedHold = { holdKeys: keys || defaultHold, holdDelay: delay };
  holdKeys.value = readable(savedHold.holdKeys);
  holdDelay.value = String(delay);
  showReservation(savedHold.holdKeys);
}

export function showSettings(state) {
  const { shortcut, keepDays, nextCapture, appIcon, plainIcon, synced } = state.data.settings;
  startSettings(synced, { nextCapture });
  showNextCapture();
  showPlaces(state.screens);
  find("#binding").textContent = readable(shortcut).replaceAll(" ", "");
  find("#binding").hidden = !!state.shortcutError;
  if (document.activeElement !== instant) {
    instant.value = readable(shortcut);
    find("#shortcut-status").textContent = told(state.shortcutError || "");
  }
  find("#hold-setting").hidden = !state.canHold;
  find("#hold-keys-setting").hidden = !state.canHold;
  if (state.canHold && !holdKeys.disabled && document.activeElement !== holdKeys) {
    showHold(state.data.settings);
    find("#hold-status").textContent = told(state.holdError || "");
  }
  // Only the app deletes threads by itself.
  find("#keep-setting").hidden = inBrowser;
  keptDays = String(keepDays ?? 0);
  if (!oldDialog.open) keepChoice.value = keptDays;
  find("#dictation-setting").hidden = !state.canDictate;
  if (state.canDictate) setupLanguages(find("#dictation-language")).catch(console.error);
  find("#autostart").checked = state.autostart;
  find("#version").textContent = state.version;
  find("#glass-setting").hidden = !state.glass;
  if (!iconSaving) {
    // The connector of the dashboard has no icon, so the picture stays.
    showAppIcon((!inBrowser && plainIcon) || appIcon || selectedIcon);
    iconPicker.disabled = false;
  }
}
/** A snapshot requested before an icon change must not undo it. */
export const settingsRevision = () => iconRevision;

function showAppIcon(icon) {
  selectedIcon = scenes.includes(icon) ? icon : "meadow";
  // The next start shows the picture before the settings arrive.
  localStorage.setItem("lastIcon", selectedIcon);
  showScene(selectedIcon);
}
/** The dashboard has pictures here, and a theme with its own picture shows that one. */
function markIcon() {
  for (const button of iconOptions.children) button.setAttribute("aria-pressed", String(button.value === (inBrowser ? currentScene() : selectedIcon)));
}
document.addEventListener("scene-changed", markIcon);
// The icon changed with the theme, or in another window.
window.__TAURI__.event.listen("asc:app-icon", ({ payload }) => {
  iconRevision++;
  showAppIcon(payload);
}).catch(console.error);

async function setAppIcon(icon, useLandscape = inBrowser) {
  if (iconSaving || iconPicker.disabled) return;
  // A custom theme brings its own landscape.
  const theme = document.documentElement.dataset.custom || document.documentElement.dataset.theme;
  iconSaving = true;
  iconRevision++;
  iconPicker.setAttribute("aria-busy", "true");
  iconResult.textContent = "";
  try {
    const saved = icon === selectedIcon ? icon : await ask("set_app_icon", { icon });
    if (useLandscape && scenes.includes(saved) && scenes.includes(theme) && theme === document.documentElement.dataset.theme) {
      localStorage.setItem("iconSceneTheme", theme);
    }
    if (scenes.includes(saved)) localStorage.setItem("appIcon", saved);
    showAppIcon(saved);
  } catch (error) {
    iconResult.textContent = t("Could not change the app icon: {error}", { error: told(error) });
  } finally {
    iconRevision++;
    iconSaving = false;
    iconPicker.removeAttribute("aria-busy");
  }
}

// WebKit dismisses an automatic popover on the same right-button release that opens it.
document.addEventListener("pointerdown", (event) => {
  if (themeMenu.matches(":popover-open") && !themeMenu.contains(event.target)) themeMenu.hidePopover();
});
themeMenu.onkeydown = (event) => {
  if (event.key === "Escape" || event.key === "Tab") {
    event.stopPropagation();
    themeMenu.hidePopover();
  }
};
find("#settings-view").addEventListener("scroll", () => themeMenu.hidePopover());
find("#theme-options").addEventListener("contextmenu", (event) => {
  const tile = event.target.closest(".theme-option");
  // An own theme has a menu of its own, see custom-themes.js.
  if (!scenes.includes(tile?.value)) return;
  event.preventDefault();
  themeMenu.hidePopover();
  tile.focus({ preventScroll: true });
  useIcon.value = tile.value;
  useIcon.disabled = iconPicker.disabled || iconSaving;
  useIcon.querySelector("img").src = `icons/${tile.value}.png`;
  themeMenu.showPopover();
  const rect = tile.getBoundingClientRect();
  const x = event.clientX || rect.left;
  const y = event.clientY || rect.bottom;
  themeMenu.style.left = Math.max(8, Math.min(x, innerWidth - themeMenu.offsetWidth - 8)) + "px";
  themeMenu.style.top = Math.max(8, Math.min(y, innerHeight - themeMenu.offsetHeight - 8)) + "px";
  useIcon.focus({ preventScroll: true });
});
useIcon.onclick = () => {
  themeMenu.hidePopover();
  setAppIcon(useIcon.value, true);
};

for (const icon of scenes) {
  const preview = node("img");
  preview.src = inBrowser ? `scenes/${icon}.webp` : `icons/${icon}.png`;
  preview.alt = "";
  const button = node("button", "icon-option", preview, titled(icon));
  button.type = "button";
  button.value = icon;
  button.onclick = () => setAppIcon(icon);
  iconOptions.append(button);
}
showAppIcon(selectedIcon);

function modifiers(event) {
  const parts = [];
  if (event.ctrlKey) parts.push("Ctrl");
  if (event.metaKey) parts.push("Super");
  if (event.altKey) parts.push("Alt");
  if (event.shiftKey) parts.push("Shift");
  return parts;
}

// Wait for release so a leading Ctrl can become Ctrl + Shift or Ctrl + K.
function record(field, status, save) {
  let original;
  let pending;
  let mainKey;
  field.addEventListener("focus", () => {
    original = field.value;
    status.textContent = "";
    ask("record_shortcut", { recording: true }).catch(console.error);
  });
  field.addEventListener("blur", () => {
    pending = null;
    mainKey = null;
    field.value = original;
    if (field === holdKeys) showReservation(savedHold.holdKeys);
    ask("record_shortcut", { recording: false }).catch(console.error);
  });
  field.addEventListener("keydown", (event) => {
    if (event.key === "Tab") return;
    event.preventDefault();
    event.stopPropagation();
    if (event.key === "Escape") return field.blur();
    if (event.repeat) return;
    const parts = modifiers(event);
    const modifier = ["Control", "Meta", "Alt", "Shift"].includes(event.key);
    const key = event.code.replace(/^(Key|Digit)/, "");
    if (!parts.length || event.key === "AltGraph" || event.isComposing || (!modifier && !key)) {
      field.blur();
      status.textContent = t("Choose a key combination with at least one modifier.");
      return;
    }
    if (field === instant && parts[0] === (apple ? "Super" : "Ctrl")) parts[0] = "CommandOrControl";
    if (!modifier && mainKey) {
      field.blur();
      status.textContent = t("Invalid keyboard shortcut.");
      return;
    }
    if (!modifier) mainKey = key;
    if (mainKey) parts.push(mainKey);
    pending = !mainKey && field === instant ? null : parts.join("+");
    field.value = readable(parts.join("+"));
    if (field === holdKeys) showReservation(pending);
  });
  field.addEventListener("keyup", (event) => {
    if (event.key === "Tab") return;
    event.preventDefault();
    event.stopPropagation();
    const keys = pending;
    if (!keys) {
      field.value = original;
      return;
    }
    field.blur();
    save(keys);
  });
  window.addEventListener("blur", () => field.blur());
}

// An already registered global shortcut may never reach the webview.
window.__TAURI__.event.listen("asc:shortcut-in-use", ({ payload }) => {
  const field = document.activeElement;
  if (field !== instant && field !== holdKeys) return;
  field.blur();
  if ((field === holdKeys) !== payload) {
    find(field === instant ? "#shortcut-status" : "#hold-status").textContent =
      t("Choose different shortcuts for instant capture and hold to capture.");
  }
}).catch(console.error);

record(instant, find("#shortcut-status"), async (shortcut) => {
  const status = find("#shortcut-status");
  try {
    await ask("set_shortcut", { shortcut });
    find("#shortcut").value = readable(shortcut);
    find("#binding").textContent = readable(shortcut).replaceAll(" ", "");
    find("#binding").hidden = false;
    status.textContent = t("Shortcut saved.");
  } catch (error) {
    status.textContent = told(error);
  }
});

const languageChoice = find("#language");
languageChoice.append(...Object.entries(languages).map(([code, name]) => new Option(name, code)));
languageChoice.value = localStorage.getItem("language") || "";
languageChoice.addEventListener("change", () => {
  if (languageChoice.value) localStorage.setItem("language", languageChoice.value);
  else localStorage.removeItem("language");
  document.dispatchEvent(new Event("language-changed"));
});
// The menu of the Asc icon and the other windows follow this page.
ask("set_language", { language: language() }).catch(console.error);

async function saveHold(keys, changedKeys = true) {
  const status = find("#hold-status");
  status.textContent = "";
  const delay = Number(holdDelay.value);
  holdKeys.disabled = holdDelay.disabled = true;
  try {
    await ask("set_hold", { keys, delay });
    showHold({ holdKeys: keys, holdDelay: delay });
    if (changedKeys) status.textContent = t("Shortcut saved.");
  } catch (error) {
    showHold(savedHold);
    status.textContent = told(error);
  } finally {
    holdKeys.disabled = holdDelay.disabled = false;
  }
}
record(holdKeys, find("#hold-status"), saveHold);
holdDelay.addEventListener("change", () => saveHold(savedHold.holdKeys, false));

async function keepFor(days) {
  try {
    await ask("set_keep_days", { days: Number(days) });
    keptDays = days;
  } catch (error) {
    find("#keep-status").textContent = told(error);
  }
  keepChoice.value = keptDays;
}
keepChoice.addEventListener("change", async () => {
  const days = keepChoice.value;
  find("#keep-status").textContent = "";
  try {
    const count = await ask("count_old_threads", { days: Number(days) });
    if (!count) return void keepFor(days);
    find("#old-note").textContent = t("{count} threads will be removed from this computer now, and others when they get as old. You cannot undo this.", { count });
    find("#delete-old").onclick = () => {
      oldDialog.close();
      void keepFor(days);
    };
    oldDialog.showModal();
  } catch (error) {
    find("#keep-status").textContent = told(error);
    keepChoice.value = keptDays;
  }
});
find("#keep-old").onclick = () => oldDialog.close();
oldDialog.addEventListener("close", () => { keepChoice.value = keptDays; });

const showNextCapture = () => { find("#next-capture").value = localStorage.getItem("nextCapture") || "add"; };
showNextCapture();
onSynced(["nextCapture"], showNextCapture);
find("#next-capture").addEventListener("change", (event) => {
  saveSetting("nextCapture", event.target.value);
  document.dispatchEvent(new Event("next-capture-changed"));
});

find("#autostart").addEventListener("change", async (event) => {
  const enabled = event.target.checked;
  result.textContent = "";
  try {
    event.target.checked = await ask("set_autostart", { enabled });
  } catch (error) {
    event.target.checked = !enabled;
    result.textContent = told(error);
  }
});

find("#glass").checked = localStorage.getItem("glass") !== "off";
// The overlay reads this each time it opens.
find("#glass").addEventListener("change", (event) => localStorage.setItem("glass", event.target.checked ? "on" : "off"));

const showSuggesting = () => { find("#suggest").checked = suggesting(); };
showSuggesting();
onSynced(["suggestions"], showSuggesting);
find("#suggest").addEventListener("change", (event) => setSuggesting(event.target.checked));

// Replies to questions from the browser get no next question.
find("#predict-setting").hidden = inBrowser;
find("#predict").checked = predicting();
find("#predict").addEventListener("change", (event) => setPredicting(event.target.checked));
