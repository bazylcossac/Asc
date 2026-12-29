/** The themes that the user made: their tiles in the settings and what can be done with them. */
import { fade, inBrowser, scenes, setTheme, showTheme, themeTile, titled } from "./appearance.js";
import { t, told } from "./i18n.js";
import { openMenu } from "./menu.js";
import { fit, overlay } from "./overlay.js";
import { icon, node } from "./providers.js";
import { editing, openEditor, stopEditing } from "./theme-editor.js";
import { FILE_LIMIT, NAME_LIMIT, readTheme } from "./theme-file.js";

const { core, event } = window.__TAURI__;
const { TOKENS, FILLS, color, colors, faint } = ascThemes;
const find = (selector) => document.querySelector(selector);
const root = document.documentElement;
const apple = navigator.platform.startsWith("Mac");
const options = find("#theme-options");
let library = { active: null, themes: [] };

const themeOf = (id) => library.themes.find((theme) => theme.id === id);

/**
 * The user gives consent in these parts. A question always has the plain colors of Dark or Light,
 * so no theme can hide what it asks or which button allows it. The access keeps the colors of a
 * theme while they can be read, and so do the settings, where the user can repair it. Custom CSS
 * does not reach any of them, see theme-engine.js.
 */
function protect() {
  const { current } = ascThemes;
  const unclear = !!current && faint(current).length > 0;
  for (const [part, on] of [["#question", current], ["#delete-dialog", current], ["#access-trigger", unclear], ["#side-access", unclear], ["#access-popup", unclear], ["#settings-view", unclear]]) {
    if (on) find(part).dataset.theme = current.appearance;
    else delete find(part).dataset.theme;
  }
}
document.addEventListener("custom-theme-changed", protect);
protect();

/** The theme that a fade is about to show. The answer of a command and its event come together. */
let coming;
document.addEventListener("custom-theme-changed", () => { coming = undefined; });

/** Shows this theme, or the built-in one without it. New windows take it from localStorage too. */
function show(theme) {
  if (theme) localStorage.setItem("customTheme", JSON.stringify(theme));
  else localStorage.removeItem("customTheme");
  const next = JSON.stringify(theme ?? null);
  if (coming === next) return;
  if (coming === undefined && JSON.stringify(ascThemes.current) === next) return showTheme();
  coming = next;
  const apply = () => {
    ascThemes.wear(theme);
    showTheme();
  };
  if (!overlay) return fade(apply);
  apply();
  // The system draws the glass under this window in the color of the theme.
  fit();
}

function take(next) {
  library = next;
  renderOwn();
  show(themeOf(library.active));
}

document.addEventListener("custom-theme-off", () => {
  stopEditing();
  library.active = null;
  coming = "null";
  localStorage.removeItem("customTheme");
  core.invoke("use_custom_theme", { id: null }).catch((error) => console.error("Could not leave the custom theme:", error));
});

if (!inBrowser) {
  event.listen("asc:custom-theme", ({ payload }) => {
    library.active = payload?.id ?? null;
    // The preview of a draft stays until the user saves or cancels it.
    if (editing() && payload) return;
    stopEditing();
    show(payload);
  }).catch(console.error);
  // The way back when a theme hides something. The menu of the Asc icon has it too.
  window.addEventListener("keydown", (event) => {
    if (!ascThemes.current || event.code !== "KeyD" || !event.shiftKey || event.altKey || !(apple ? event.metaKey : event.ctrlKey)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    setTheme("dark");
  }, true);
}

const status = node("p", "muted small");
status.setAttribute("role", "status");
const actions = node("div", "theme-actions");

/** Runs one of the commands below and says why it failed. */
async function run(command, args) {
  status.textContent = "";
  try {
    return await core.invoke(command, args);
  } catch (error) {
    status.textContent = told(error);
  }
}
async function change(command, args) {
  const next = await run(command, args);
  if (next) take(next);
}

const host = {
  /** Throws the reason, so the editor stays open. */
  async save(id, theme) {
    const next = await core.invoke("save_custom_theme", { id, theme });
    return () => take(next);
  },
  restore: () => show(themeOf(library.active)),
  importFile,
};

function edit(id, rename = false) {
  const { id: _, ...theme } = themeOf(id);
  openEditor({ id, theme, rename }, host);
}

const copyName = (name) => t("Copy of {name}", { name }).slice(0, NAME_LIMIT);

/** A built-in theme in the form of an own one. */
function builtIn(name) {
  const probe = node("i");
  probe.dataset.theme = name;
  document.body.append(probe);
  const style = getComputedStyle(probe);
  const read = (token) => color(style.getPropertyValue(`--${token}`));
  const theme = { name: titled(name), appearance: name === "light" ? "light" : "dark", canvas: read("background"), accent: read("primary"), colors: {}, scene: name };
  for (const token of TOKENS) {
    const found = read(token);
    if (found && (found.length === 7 || FILLS.includes(token))) theme.colors[token] = found;
  }
  // Leaves out what Asc makes just the same, so those colors follow the base colors.
  for (const [token, found] of Object.entries(theme.colors)) {
    delete theme.colors[token];
    if (colors(theme)[token] !== found) theme.colors[token] = found;
  }
  probe.remove();
  return theme;
}

function duplicate() {
  const own = themeOf(library.active);
  const { id, ...theme } = own ?? builtIn(root.dataset.theme);
  openEditor({ theme: { ...theme, name: copyName(theme.name) }, isNew: true }, host);
}

function create() {
  const light = root.dataset.theme === "light";
  const theme = { name: t("My theme"), appearance: light ? "light" : "dark", canvas: light ? "#fbfbfd" : "#0f1117", accent: light ? "#2f5fd0" : "#7aa2f7", colors: {} };
  openEditor({ theme }, host);
}

const picked = node("input");
picked.type = "file";
picked.accept = ".json,application/json";
picked.hidden = true;
/** Where a file that is no theme is reported: under the themes, or in the editor. */
let fail;
async function read(file) {
  try {
    if (file.size > FILE_LIMIT) throw t("This theme file is too large.");
    const { theme, notes } = readTheme(await file.text(), file.name);
    openEditor({ theme, notes, isNew: true }, host);
  } catch (error) {
    fail(typeof error === "string" ? error : t("This file is not a theme."));
    if (typeof error !== "string") console.error(error);
  }
}
/** Without a file the user picks one. */
function importFile(onError, file) {
  fail = onError;
  if (file) void read(file);
  else picked.click();
}
picked.onchange = () => {
  const [file] = picked.files;
  picked.value = "";
  if (file) void read(file);
};

async function exportTheme(id) {
  const file = await run("export_custom_theme", { id });
  if (file) status.textContent = t("Saved in Downloads as {file}.", { file });
}

const removal = node("dialog");
function askToDelete({ id, name }) {
  const title = node("h2", "", t("Delete theme?"));
  title.id = "delete-theme-title";
  const note = node("p", "muted", t("“{name}” will be removed from this computer. You cannot undo this.", { name }));
  note.id = "delete-theme-note";
  const keep = button(t("Cancel"), () => removal.close(), "button");
  keep.autofocus = true;
  const remove = button(t("Delete"), () => {
    removal.close();
    void change("delete_custom_theme", { id });
  }, "button danger");
  removal.replaceChildren(node("div", "rename-form", title, note, node("div", "actions", keep, remove)));
  removal.setAttribute("aria-labelledby", title.id);
  removal.setAttribute("aria-describedby", note.id);
  removal.showModal();
}

function button(label, onclick, className = "button secondary", symbol) {
  const item = node("button", className, ...(symbol ? [icon(symbol)] : []), label);
  item.type = "button";
  item.onclick = onclick;
  return item;
}

function renderOwn() {
  for (const tile of [...options.children]) if (!scenes.includes(tile.value)) tile.remove();
  for (const theme of library.themes) {
    const tile = themeTile(theme.appearance, node("span", "theme-name", theme.name), theme.scene || theme.appearance);
    tile.value = theme.id;
    tile.title = theme.name;
    for (const [name, value] of Object.entries(colors(theme))) tile.querySelector(".theme-preview").style.setProperty("--" + name, value);
    tile.onclick = () => { if (library.active !== theme.id) void change("use_custom_theme", { id: theme.id }); };
    tile.oncontextmenu = (event) => {
      openMenu(event, tile, [
        { icon: "theme", label: t("Edit"), run: () => edit(theme.id) },
        { icon: "rename", label: t("Rename"), run: () => edit(theme.id, true) },
        { icon: "open", label: t("Export"), run: () => exportTheme(theme.id) },
        "line",
        { icon: "delete", label: t("Delete"), danger: true, run: () => askToDelete(theme) },
      ], () => tile.focus());
      find("#thread-menu").setAttribute("aria-label", t("Theme options"));
    };
    options.append(tile);
  }
  showActions();
}

/** The first buttons belong to the theme in use. */
function showActions() {
  const own = themeOf(library.active);
  actions.replaceChildren(
    ...(own ? [button(t("Edit"), () => edit(own.id)), button(t("Export"), () => exportTheme(own.id)), button(t("Delete"), () => askToDelete(own))] : []),
    button(t("Duplicate"), duplicate),
    node("span", "spacer"),
    button(t("Import"), () => {
      status.textContent = "";
      importFile((error) => { status.textContent = error; });
    }),
    button(t("Create a theme"), create, "button secondary", "plus"),
  );
}

// The dashboard and the small chats only show themes.
if (!inBrowser && !overlay) {
  options.after(actions, picked);
  options.closest(".card").after(status);
  document.body.append(removal);
  showActions();
  document.addEventListener("scene-changed", showActions);
  document.addEventListener("settings-opened", () => { status.textContent = ""; });
}
// After a reload, a window still starts with the theme that it was opened with.
if (!inBrowser) {
  core.invoke("custom_themes").then((saved) => { if (saved?.themes) take(saved); })
    .catch((error) => console.error("Could not read the custom themes:", error));
}
