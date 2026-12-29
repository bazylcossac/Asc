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
let host;

export const autoNotice = (reason) => Object.hasOwn(autoOff, reason) ? autoOff[reason] : t("Asc asks before every action, because Auto is not available right now. An update of the CLI can help.");

/** The last pick, which every new thread starts with. The windows share it, and it stays on this computer. */
export function newAccess() {
  const saved = localStorage.getItem("access");
  return Object.hasOwn(modes, saved) ? saved : "chat";
}

/** `host` gives the current choice, tells if the thread already has one, and takes a new one. */
export function setupAccess(options) {
  host = options;
}

/** The browser cannot start such a thread, but it can show one. */
export function renderAccess() {
  const { access, locked, available } = host.state();
  const { symbol, name, note } = modes[access] || modes.chat;
  trigger.hidden = !available && access === "chat";
  trigger.disabled = locked || !available;
  trigger.dataset.access = access;
  trigger.replaceChildren(icon(symbol), node("span", "", name), ...(trigger.disabled ? [] : [icon("down")]));
  trigger.title = trigger.disabled ? `${name}. ${note} ${t("Start a new thread to change this.")}` : `${name}. ${note}`;
  trigger.setAttribute("aria-label", `${t("Access to your computer")}: ${name}`);
}

function renderModes() {
  const { access } = host.state();
  popup.replaceChildren(node("div", "popup-title", t("Access to your computer")), ...Object.entries(modes).map(([key, { symbol, name, note }]) => {
    const row = node("button", "option-main access-option", icon(symbol), node("span", "", node("strong", "", name), node("small", "", note)));
    row.type = "button";
    row.dataset.access = key;
    row.setAttribute("role", "menuitemradio");
    row.setAttribute("aria-checked", String(key === access));
    if (key === access) row.append(icon("check"));
    row.onclick = () => {
      popup.hidePopover();
      localStorage.setItem("access", key);
      host.choose(key);
    };
    return row;
  }));
}
popup.addEventListener("beforetoggle", (event) => { if (event.newState === "open") renderModes(); });
