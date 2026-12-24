import { refreshAccount } from "./account.js";
import { scenes, showScene, titled } from "./appearance.js";
import { setupLanguages } from "./dictation.js";
import { markdown } from "./markdown.js";
import { handOff, overlay } from "./overlay.js";
import { node, renderAccounts } from "./providers.js";
import { setSuggesting, suggesting } from "./suggestions.js";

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
let selectedIcon = scenes[0];
let iconRevision = 0;
let iconSaving = false;

export const settingsOpen = () => shell.classList.contains("in-settings");

export function openSettings(panel = "general") {
  if (overlay) return void handOff({ settings: panel });
  themeMenu.hidePopover();
  shell.classList.add("in-settings");
  result.textContent = "";
  iconResult.textContent = "";
  if (panel === "limits") renderAccounts();
  if (panel === "account") void refreshAccount();
  for (const item of document.querySelectorAll("[data-panel]")) item.hidden = item.dataset.panel !== panel;
  for (const link of document.querySelectorAll("[data-open]")) {
    if (link.dataset.open === panel) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  find("#settings-view").scrollTop = 0;
}

export function closeSettings() {
  if (!settingsOpen()) return;
  themeMenu.hidePopover();
  shell.classList.remove("in-settings");
  find("#prompt").focus();
}

for (const link of document.querySelectorAll("[data-open]")) link.onclick = () => openSettings(link.dataset.open);
find("#settings").onclick = () => openSettings();
find("#limits").onclick = () => openSettings("limits");
find("#back").onclick = closeSettings;
document.addEventListener("open-settings", (event) => openSettings(event.detail));

const readable = (shortcut) => shortcut.replace("CommandOrControl", apple ? "Cmd" : "Ctrl").replaceAll("+", " + ");

export function showSettings(state) {
  const { shortcut, holdDelay, nextCapture, appIcon } = state.data.settings;
  find("#binding").textContent = readable(shortcut).replaceAll(" ", "");
  find("#binding").hidden = !!state.shortcutError;
  find("#shortcut").value = readable(shortcut);
  find("#shortcut-status").textContent = state.shortcutError || "";
  find("#hold-setting").hidden = !state.canHold;
  find("#hold").value = String(holdDelay);
  find("#next-capture").value = nextCapture;
  find("#dictation-setting").hidden = !state.canDictate;
  if (state.canDictate) setupLanguages(find("#dictation-language")).catch(console.error);
  find("#autostart").checked = state.autostart;
  find("#version").textContent = state.version;
  find("#glass-setting").hidden = !state.glass;
  if (!iconSaving) {
    showAppIcon(appIcon);
    iconPicker.disabled = false;
  }
}
/** A snapshot requested before an icon change must not undo it. */
export const settingsRevision = () => iconRevision;

function showAppIcon(icon) {
  selectedIcon = scenes.includes(icon) ? icon : scenes[0];
  for (const button of iconOptions.children) button.setAttribute("aria-pressed", String(button.value === selectedIcon));
  showScene(selectedIcon);
}

async function setAppIcon(icon, useLandscape = false) {
  if (iconSaving || iconPicker.disabled) return;
  const theme = document.documentElement.dataset.theme;
  iconSaving = true;
  iconRevision++;
  iconPicker.setAttribute("aria-busy", "true");
  iconResult.textContent = "";
  try {
    const saved = icon === selectedIcon ? icon : await ask("set_app_icon", { icon });
    if (useLandscape && scenes.includes(theme) && theme === document.documentElement.dataset.theme) {
      localStorage.setItem("iconSceneTheme", theme);
    }
    showAppIcon(saved);
  } catch (error) {
    iconResult.textContent = `Could not change the app icon: ${error}`;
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
  if (!tile || !scenes.includes(tile.value)) return;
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
  preview.src = `icons/${icon}.png`;
  preview.alt = "";
  const button = node("button", "icon-option", preview, titled(icon));
  button.type = "button";
  button.value = icon;
  button.onclick = () => setAppIcon(icon);
  iconOptions.append(button);
}
showAppIcon(selectedIcon);

find("#shortcut").addEventListener("keydown", async (event) => {
  if (event.key === "Tab" || event.key === "Escape") return;
  event.preventDefault();
  const parts = [];
  if (event.ctrlKey) parts.push("Ctrl");
  if (event.metaKey) parts.push("Super");
  if (event.altKey) parts.push("Alt");
  if (event.shiftKey) parts.push("Shift");
  if (!parts.length || event.repeat || ["Control", "Meta", "Alt", "Shift"].includes(event.key)) return;
  const key = event.code.replace(/^Key|^Digit/g, "");
  if (!/^(?:[A-Z0-9]|F\d{1,2}|Arrow(?:Up|Down|Left|Right)|Space|Enter)$/.test(key)) return;
  if (parts[0] === (apple ? "Super" : "Ctrl")) parts[0] = "CommandOrControl";
  const shortcut = [...parts, key].join("+");
  const status = find("#shortcut-status");
  try {
    await ask("set_shortcut", { shortcut });
    find("#shortcut").value = readable(shortcut);
    find("#binding").textContent = readable(shortcut).replaceAll(" ", "");
    find("#binding").hidden = false;
    status.textContent = "Shortcut saved.";
  } catch (error) {
    status.textContent = String(error);
  }
});

find("#hold-key").textContent = apple ? "Cmd" : "Ctrl";
find("#hold").addEventListener("change", async (event) => {
  const status = find("#hold-status");
  status.textContent = "";
  try {
    await ask("set_hold", { delay: Number(event.target.value) });
  } catch (error) {
    status.textContent = String(error);
  }
});

find("#next-capture").addEventListener("change", async (event) => {
  const status = find("#next-capture-status");
  status.textContent = "";
  try {
    await ask("set_next_capture", { next: event.target.value });
  } catch (error) {
    status.textContent = String(error);
  }
});

find("#autostart").addEventListener("change", async (event) => {
  const enabled = event.target.checked;
  result.textContent = "";
  try {
    event.target.checked = await ask("set_autostart", { enabled });
  } catch (error) {
    event.target.checked = !enabled;
    result.textContent = String(error);
  }
});

find("#glass").checked = localStorage.getItem("glass") !== "off";
// The overlay reads this each time it opens.
find("#glass").addEventListener("change", (event) => localStorage.setItem("glass", event.target.checked ? "on" : "off"));

find("#suggest").checked = suggesting();
find("#suggest").addEventListener("change", (event) => setSuggesting(event.target.checked));

const checkButton = find("#check-update");
checkButton.addEventListener("click", async () => {
  const status = find("#update-status");
  const details = find("#update");
  checkButton.disabled = true;
  details.hidden = true;
  status.textContent = "Checking GitHub Releases…";
  try {
    const update = await ask("check_update");
    status.textContent = {
      current: "You have the latest version.",
      unpublished: "No public releases found. The Asc repository on GitHub is private or has no releases yet.",
      available: `Version ${update.version} is available.`,
    }[update.state];
    if (update.state === "available") {
      const open = (label, url, style) => {
        const button = node("button", "button " + style, label);
        button.type = "button";
        button.onclick = () => ask("open_link", { url }).catch((error) => { status.textContent = String(error); });
        return button;
      };
      const actions = node("div", "actions");
      if (update.downloadUrl) actions.append(open("Download installer", update.downloadUrl, "primary"));
      actions.append(open("View on GitHub", update.pageUrl, "secondary"));
      const notes = node("div", "markdown", ...markdown(update.notes || "This release has no notes."));
      details.replaceChildren(node("strong", "", `What’s new in ${update.version}`), notes, actions);
      details.hidden = false;
    }
  } catch (error) {
    status.textContent = String(error);
  } finally {
    checkButton.disabled = false;
  }
});
