import { lastAccess } from "./folders.js";
import { t } from "./i18n.js";
import { icon, node } from "./providers.js";

const trigger = document.querySelector("#access-trigger");
const popup = document.querySelector("#access-popup");

/** What a model may do on the computer. */
const modes = {
  chat: { symbol: "thread", name: t("Chat only"), note: t("Answers without access to your computer.") },
  ask: { symbol: "shield", name: t("Ask every time"), note: t("Works on your computer and asks before every command, file or change.") },
  auto: { symbol: "auto", name: t("Auto"), note: t("Works on your computer while a second model decides which actions may run, and it can be wrong.") },
  full: { symbol: "terminal", name: t("Full access"), note: t("Runs commands and changes files without asking.") },
};
/** Why a thread in Auto asked about everything. */
const autoOff = {
  settings: t("Asc asks before every action, because your settings or your organization turn Auto off."),
  model: t("Asc asks before every action, because this model does not work with Auto. Choose another model to use it."),
  sandbox: t("Asc asks before every action, because Auto needs the Windows sandbox of Codex. Set it up in Codex first."),
};
/** The message has an access, and so has the side question. They share the menu. */
let main;
let other;
/** The one whose menu is open or was the last. */
let host;

export const autoNotice = (reason) => Object.hasOwn(autoOff, reason) ? autoOff[reason] : t("Asc asks before every action, because Auto is not available right now. An update of the CLI can help.");

/** The last pick, which every new thread starts with. The windows share it, and it stays on this computer. */
export const newAccess = () => lastAccess(localStorage.getItem("access"));

/** `options` give the current choice, tell if the thread already has one, and take a new one. */
export function setupAccess(options) {
  main = host = options;
  trigger.addEventListener("click", () => { host = main; });
}

/** A second place for the choice, with a button of its own. `only` names the modes that it has. */
export function addAccess(options, button) {
  other = options;
  button.addEventListener("click", () => { host = other; });
}

/** Shows an access on its button, and returns what it says. */
export function renderMode(button, access, locked) {
  const { symbol, name, note } = modes[access] || modes.chat;
  button.dataset.access = access;
  button.replaceChildren(icon(symbol), node("span", "", name), ...(locked ? [] : [icon("down")]));
  button.title = `${name}. ${note}`;
  button.setAttribute("aria-label", `${t("Access to your computer")}: ${name}`);
}

/** The browser cannot start such a thread, but it can show one. */
export function renderAccess() {
  const { access, locked, available } = main.state();
  trigger.hidden = !available && access === "chat";
  trigger.disabled = locked || !available;
  renderMode(trigger, access, trigger.disabled);
  if (trigger.disabled) trigger.title += ` ${t("Start a new thread to change this.")}`;
}

function renderModes() {
  const { access, only = Object.keys(modes), refused } = host.state();
  popup.replaceChildren(node("div", "popup-title", t("Access to your computer")), ...only.map((key) => {
    const { symbol, name } = modes[key];
    const off = refused && key !== "chat";
    const note = off ? refused : modes[key].note;
    const row = node("button", "option-main access-option", icon(symbol), node("span", "", node("strong", "", name), node("small", "", note)));
    row.type = "button";
    row.disabled = !!off;
    row.dataset.access = key;
    row.setAttribute("role", "menuitemradio");
    row.setAttribute("aria-checked", String(key === access));
    if (key === access) row.append(icon("check"));
    row.onclick = () => {
      popup.hidePopover();
      host.choose(key);
    };
    return row;
  }));
}
popup.addEventListener("beforetoggle", (event) => { if (event.newState === "open") renderModes(); });
