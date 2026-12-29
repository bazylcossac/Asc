/** The page of the settings that changes one theme. The whole window shows the draft at once. */
import { scenes, showScene, titled } from "./appearance.js";
import { t, told } from "./i18n.js";
import { icon, node } from "./providers.js";
import { openSettings } from "./settings.js";
import { NAME_LIMIT } from "./theme-file.js";
import { wishCard } from "./theme-wish.js";

const { TOKENS, FILLS, CSS_LIMIT, color, over, colors, contrast, faint, loads } = ascThemes;
const PANEL = "theme-editor";
const names = {
  background: t("Background"), foreground: t("Text"), sidebar: t("Sidebar"), panel: t("Panels and menus"), message: t("Your messages"),
  secondary: t("Secondary text"), muted: t("Quiet text"), accent: t("Links and marks"), primary: t("Main buttons"), "primary-text": t("Text on main buttons"),
  focus: t("Focus and switches"), border: t("Lines"), edge: t("Frames of buttons and fields"), soft: t("Soft fill"), hover: t("Under the pointer"), active: t("Selected"), track: t("Empty part of a bar"),
  error: t("Error text"), "error-bar": t("Error bar"), warn: t("Warning text"), "warn-bar": t("Warning bar"), ok: t("Success"),
  "code-keyword": t("Code: keywords"), "code-string": t("Code: strings"), "code-number": t("Code: numbers"), "code-title": t("Code: functions"), "code-type": t("Code: types"),
};
const defaults = { dark: "#0f1117", light: "#fbfbfd" };

let page;
/** The theme on the page: `{ id, theme, host, before }`. */
let open;
/** What the user left without saving, until the next draft. */
let unsaved;

export const editing = () => !!open;

function button(label, className, onclick) {
  const item = node("button", className, label);
  item.type = "button";
  item.onclick = onclick;
  return item;
}

function group(title, ...children) {
  return node("div", "group", node("h3", "", title), ...children);
}

/** A setting with a label for its control, which can have more next to it. */
function setting(id, title, field, control = field) {
  const label = node("label", "", node("strong", "", title));
  label.htmlFor = id;
  control.id = id;
  return node("div", "setting", label, field);
}

/**
 * A picker with the code of the color next to it. `read` gives the color, `write` takes a new one,
 * and null goes back to the color that Asc makes. Without `own` there is no way back.
 */
function colorRow(id, title, { read, write, own = () => false }) {
  const picker = node("input");
  picker.type = "color";
  picker.setAttribute("aria-label", title);
  const code = node("input");
  code.spellcheck = false;
  code.maxLength = 80;
  const back = button(icon("refresh"), "icon-button", () => { write(null); update(); });
  back.title = t("Use the color that Asc makes");
  back.setAttribute("aria-label", `${title}: ${back.title}`);
  picker.oninput = () => {
    // The picker knows no transparency, so that of the old color stays.
    write(picker.value + read().slice(7));
    update();
  };
  code.oninput = () => {
    const found = color(code.value);
    code.setAttribute("aria-invalid", String(!found));
    if (!found) return;
    write(found);
    update();
  };
  code.onblur = () => show();
  const field = node("span", "color-field", picker, code, back);
  const row = setting(id, title, field, code);
  function show() {
    const value = read();
    picker.value = value.slice(0, 7);
    // Hidden and not left out, so all the fields stay in line.
    back.style.visibility = own() ? "" : "hidden";
    if (document.activeElement === code) return;
    code.value = value;
    code.removeAttribute("aria-invalid");
  }
  return { row, show };
}

/** A token follows the base colors until it gets a color of its own. */
const tokenRow = (token) => colorRow(`theme-${token}`, names[token], {
  read: () => colors(open.theme)[token],
  write(value) {
    if (value) open.theme.colors[token] = FILLS.includes(token) ? value : over(value, open.theme.canvas);
    else delete open.theme.colors[token];
  },
  own: () => Object.hasOwn(open.theme.colors, token),
});
const baseRow = (key, title) => colorRow(`theme-${key}-base`, title, {
  read: () => open.theme[key],
  write: (value) => { open.theme[key] = value.slice(0, 7); },
});

/** A piece of a conversation, with the same classes, so colors and custom CSS show here too. */
function sample() {
  const word = (kind, text) => node("span", kind && `hl-${kind}`, text);
  const code = node("code", "", word("keyword", "const"), " total = ", word("title", "add"), "(", word("number", "2"), ", ", word("string", '"3"'), "); ", word("comment", "// 5"));
  const link = node("a", "", "example.com");
  const box = node("div", "message-text markdown", node("p", "", t("Colors and custom CSS show here before you save."), " ", link),
    node("div", "code-block", node("div", "code-head", "JavaScript"), node("pre", "", code)));
  const send = node("span", "button primary", t("Send"));
  const stop = node("span", "button secondary", t("Stop"));
  const area = node("div", "theme-sample", node("div", "workspace", node("div", "messages", node("div", "transcript",
    node("div", "message user", node("div", "message-text", t("How does my theme look?"))),
    node("div", "message assistant", box)))),
  node("div", "theme-sample-foot", node("span", "muted", t("Ask anything")), node("span", "error", t("Error")), node("span", "spacer"), stop, send));
  area.inert = true;
  area.setAttribute("aria-hidden", "true");
  return area;
}

function build() {
  const back = button(icon("back"), "icon-button", cancel);
  back.title = t("Back to Appearance");
  back.setAttribute("aria-label", back.title);
  const title = node("h2");
  const save = button(t("Save"), "button primary", submit);
  const result = node("p", "error-text small");
  result.setAttribute("role", "alert");
  const notes = node("div", "theme-notes small");
  notes.setAttribute("role", "status");

  const name = node("input", "text-field");
  name.maxLength = NAME_LIMIT;
  name.oninput = () => { open.theme.name = name.value; };
  const appearance = node("select");
  appearance.append(new Option(t("Dark"), "dark"), new Option(t("Light"), "light"));
  appearance.onchange = () => {
    const { theme } = open;
    theme.appearance = appearance.value;
    // A dark background does not fit a light theme, nor the other way round.
    const isLight = contrast(theme.canvas, "#000000") > contrast(theme.canvas, "#ffffff");
    if (isLight !== (theme.appearance === "light")) {
      theme.canvas = defaults[theme.appearance];
      delete theme.colors.foreground;
    }
    update();
  };
  const scene = node("select");
  scene.append(new Option(t("Same as Dark or Light"), ""), ...scenes.map((item) => new Option(titled(item), item)));
  scene.onchange = () => {
    if (scene.value) open.theme.scene = scene.value;
    else delete open.theme.scene;
    update();
  };

  const base = [baseRow("canvas", names.background), baseRow("accent", t("Accent color")), tokenRow("foreground")];
  const all = TOKENS.filter((token) => token !== "foreground").map(tokenRow);
  const warning = node("p", "theme-warning small");
  warning.setAttribute("role", "status");
  const more = node("details", "", node("summary", "setting", node("span", "", node("strong", "", t("All colors")), node("span", "", t("Asc makes them from the colors above. Change only what you need."))), node("span", "summary-end", icon("down"))),
    ...all.map(({ row }) => row));

  const css = node("textarea", "css-field");
  css.rows = 8;
  css.spellcheck = false;
  css.maxLength = CSS_LIMIT;
  css.placeholder = ".message.user { border-radius: 4px; }";
  css.setAttribute("aria-label", t("Custom CSS"));
  css.setAttribute("aria-describedby", "css-help");
  let timer;
  css.oninput = () => {
    open.theme.css = css.value;
    clearTimeout(timer);
    timer = setTimeout(update, 250);
  };
  // Tab belongs to the page, so the keyboard can leave the field.
  const cssWarning = node("p", "theme-warning small");
  cssWarning.setAttribute("role", "status");
  const help = node("p", "muted small", t("It styles the list of threads, the title bar and the conversation. The message box, questions from a model, menus and settings keep their look."));
  help.id = "css-help";
  const rescue = node("p", "muted small", t("If a theme hides something, press {keys} or use the menu of the Asc icon to switch to Dark.", { keys: navigator.platform.startsWith("Mac") ? "⇧⌘D" : "Ctrl+Shift+D" }));

  const example = sample();
  const wish = wishCard({
    // Nothing on the page is worth keeping before the first change.
    draft: () => open && (open.id || open.isNew || plain(open.theme) !== open.before) ? open.theme : undefined,
    current: () => structuredClone(open.theme),
    saved: () => !!open?.id,
    take(theme, missing) {
      open.theme = structuredClone(theme);
      fill(missing);
    },
    importFile: (...file) => open.host.importFile(...file),
  });
  const byHand = node("details", "by-hand", node("summary", "setting card", node("span", "", node("strong", "", t("Adjust by hand")), node("span", "", t("Colors, landscape and custom CSS."))), node("span", "summary-end", icon("down"))),
    group(t("Theme"), node("div", "card",
      setting("theme-appearance", t("Dark or light"), appearance),
      setting("theme-scene", t("Landscape and app icon"), scene))),
    group(t("Colors"), node("div", "card theme-colors", ...base.map(({ row }) => row), more)),
    group(t("Custom CSS"), css, cssWarning, help));
  const section = node("section", "", node("div", "panel-head", back, title, button(t("Cancel"), "button secondary", cancel), save), result, wish.card, notes, example,
    node("div", "group", node("div", "card", setting("theme-title", t("Name"), name)), warning),
    byHand, rescue);
  section.dataset.panel = PANEL;
  section.hidden = true;
  document.querySelector("#settings-view").append(section);
  return { title, save, example, result, notes, name, appearance, scene, css, warning, cssWarning, more, byHand, wish, rows: [...base, ...all] };
}

/** Shows the draft in the window and on the page. */
function update() {
  if (!open) return;
  const { theme } = open;
  ascThemes.wear(theme);
  showScene();
  // The page around it can have plain colors, see protect() in custom-themes.js.
  for (const [token, value] of Object.entries(colors(theme))) page.example.style.setProperty("--" + token, value);
  page.appearance.value = theme.appearance;
  page.scene.value = theme.scene ?? "";
  for (const row of page.rows) row.show();
  const weak = faint(theme).slice(0, 3).map(([text, under, found]) => `${names[text]} / ${names[under]} (${found.toFixed(1)}:1)`);
  page.warning.textContent = weak.length ? t("Hard to read: {list}. Text needs a contrast of at least 4.5:1.", { list: weak.join(", ") }) : "";
  page.wish.show();
  const blocked = loads(theme.css ?? "");
  page.cssWarning.textContent = blocked.length ? t("A theme cannot load anything from outside, so take this out: {list}. Pictures work as data:image/….", { list: blocked.join(", ") }) : "";
}

/** Shows a whole theme with a note about what is not in it. */
function fill(notes = []) {
  page.notes.replaceChildren(...notes.map((note) => node("p", "", note)));
  page.name.value = open.theme.name;
  page.css.value = open.theme.css ?? "";
  update();
}

const plain = (theme) => JSON.stringify(theme);

/** `isNew` is a draft that already has something in it, such as a copy or an imported theme. */
export function openEditor({ id, theme, notes = [], rename = false, isNew = false }, host) {
  page ??= build();
  const left = !isNew && unsaved && unsaved.id === id ? unsaved.theme : undefined;
  unsaved = undefined;
  const before = isNew ? "" : plain(theme);
  open = { id, theme: structuredClone(left ?? theme), host, before, isNew };
  open.theme.colors ??= {};
  page.title.textContent = id ? t("Edit theme") : t("New theme");
  page.result.textContent = "";
  page.byHand.open = page.more.open = false;
  page.save.disabled = false;
  page.wish.clear();
  fill(notes);
  openSettings(PANEL);
  if (rename || isNew) {
    page.name.focus({ preventScroll: true });
    page.name.select();
  } else page.wish.field.focus({ preventScroll: true });
}

/** Ends the draft without a word about what shows next. */
export function stopEditing() {
  page?.wish.stop();
  open = undefined;
}

function cancel() {
  const { host } = open;
  stopEditing();
  host.restore();
  openSettings("appearance");
}

async function submit() {
  const draft = open;
  const { id, host } = draft;
  const theme = { ...draft.theme, name: draft.theme.name.trim() };
  if (!theme.css?.trim()) delete theme.css;
  page.result.textContent = "";
  if (!theme.name) {
    page.result.textContent = t("Enter a name.");
    return page.name.focus();
  }
  page.save.disabled = true;
  try {
    const done = await host.save(id, theme);
    if (open !== draft) return;
    stopEditing();
    done();
    openSettings("appearance");
  } catch (error) {
    page.result.textContent = told(error);
    page.save.disabled = false;
  }
}

/** Another page of the settings or the chat ends the preview. The draft waits for the next visit. */
function leave() {
  if (!open) return;
  const { id, theme, before, host } = open;
  if (plain(theme) !== before) unsaved = { id, theme };
  stopEditing();
  host.restore();
}
document.addEventListener("settings-closed", leave);
document.addEventListener("settings-opened", ({ detail }) => { if (detail !== PANEL) leave(); });
