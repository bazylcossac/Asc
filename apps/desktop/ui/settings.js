import { scenes, showScene, titled } from "./appearance.js";
import { markdown } from "./markdown.js";
import { node, renderAccounts } from "./providers.js";

const { core } = window.__TAURI__;
const ask = (name, args) => core.invoke(name, args);
const find = (selector) => document.querySelector(selector);
const apple = navigator.platform.startsWith("Mac");
const shell = find(".shell");
const result = find("#settings-result");
const iconPicker = find("#icon-picker");
const iconOptions = find("#icon-options");
const iconResult = find("#icon-result");
let selectedIcon = scenes[0];
let iconRevision = 0;
let iconSaving = false;

export const settingsOpen = () => shell.classList.contains("in-settings");

export function openSettings(panel = "general") {
  shell.classList.add("in-settings");
  result.textContent = "";
  iconResult.textContent = "";
  if (panel === "limits") renderAccounts();
  for (const item of document.querySelectorAll("[data-panel]")) item.hidden = item.dataset.panel !== panel;
  for (const link of document.querySelectorAll("[data-open]")) {
    if (link.dataset.open === panel) link.setAttribute("aria-current", "page");
    else link.removeAttribute("aria-current");
  }
  find("#settings-view").scrollTop = 0;
}

export function closeSettings() {
  if (!settingsOpen()) return;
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
  const { shortcut, appIcon } = state.data.settings;
  find("#binding").textContent = readable(shortcut).replaceAll(" ", "");
  find("#binding").hidden = !!state.shortcutError;
  find("#shortcut").value = readable(shortcut);
  find("#shortcut-status").textContent = state.shortcutError || "";
  find("#autostart").checked = state.autostart;
  find("#version").textContent = state.version;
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
  for (const mark of document.querySelectorAll(".brand-mark")) mark.src = `icons/${selectedIcon}.png`;
}

for (const icon of scenes) {
  const preview = node("img");
  preview.src = `icons/${icon}.png`;
  preview.alt = "";
  const button = node("button", "icon-option", preview, titled(icon));
  button.type = "button";
  button.value = icon;
  button.addEventListener("click", async () => {
    if (iconSaving || icon === selectedIcon) return;
    iconSaving = true;
    iconRevision++;
    iconPicker.setAttribute("aria-busy", "true");
    iconResult.textContent = "";
    try {
      showAppIcon(await ask("set_app_icon", { icon }));
    } catch (error) {
      iconResult.textContent = `Could not change the app icon: ${error}`;
    } finally {
      iconRevision++;
      iconSaving = false;
      iconPicker.removeAttribute("aria-busy");
    }
  });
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
