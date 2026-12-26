import { t, told } from "./i18n.js";
import { markdown } from "./markdown.js";
import { overlay } from "./overlay.js";
import { icon, node } from "./providers.js";
import { openSettings } from "./settings.js";

const { core, event } = window.__TAURI__;
const ask = (name, args) => core.invoke(name, args);
const find = (selector) => document.querySelector(selector);
const restart = find("#restart-update");
const check = find("#check-update");
const details = find("#update");
const dialog = find("#restart-dialog");
const card = find("#update-card");
let status = { state: "unknown" };
let answering = false;
let unsent = false;
let shown;
/** The version whose card was closed. Opening the window again brings the card back. */
let dismissed;

/** A restart would end a reply that is still being written. */
export function setAnswering(value) {
  if (overlay || answering === value) return;
  answering = value;
  render();
}

/** Asc asks before a restart that would lose a message in any window. */
export function noteDraft(value) {
  if (unsent === value) return;
  unsent = value;
  ask("note_draft", { unsent }).catch(console.error);
}

function line({ state, checking, error, percent, release }) {
  if (checking) return t("Checking for updates…");
  if (error) return told(error);
  const { version } = release || {};
  return {
    unknown: t("Asc looks for new versions by itself."),
    current: t("You have the latest version."),
    unpublished: t("No public releases found. The Asc repository on GitHub is private or has no releases yet."),
    manual: t("Version {version} is available.", { version }),
    downloading: t("Downloading version {version}…", { version }) + (percent ? ` ${percent}%` : ""),
    ready: t("Version {version} is ready.", { version }) + (answering ? " " + t("You can restart after this reply.") : ""),
    installing: t("Installing version {version}…", { version }),
  }[state];
}

function button(label, style, run) {
  const item = node("button", "button " + style, label);
  item.type = "button";
  item.onclick = run;
  return item;
}

/** Tells about a new version whenever the window opens. After that a dot in the sidebar and the restart button stay. */
function announce() {
  const version = status.release?.version;
  for (const row of document.querySelectorAll("#settings, [data-open=updates]")) {
    row.classList.toggle("has-update", !!version);
    row.title = version ? t("Version {version} is available.", { version }) : "";
  }
  const news = !!version && dismissed !== version;
  restart.classList.toggle("later", news);
  if (!news) return card.replaceChildren();
  // It waits for the sign-in screen and for an open dialog.
  const covered = "greeting" in document.documentElement.dataset || document.querySelector("dialog[open]");
  if (covered || card.firstChild?.dataset.version === version) return;
  const close = node("button", "icon-button", icon("close"));
  close.type = "button";
  close.title = t("Dismiss");
  close.setAttribute("aria-label", t("Dismiss"));
  close.onclick = () => {
    seen();
    find("#prompt").focus();
  };
  const box = node("div", "update-card", node("span", "", t("Version {version} is available.", { version })), button(t("Update"), "primary", () => openSettings("updates")), close);
  box.dataset.version = version;
  card.replaceChildren(box);
}

function seen() {
  if (status.release) dismissed = status.release.version;
  announce();
}

function render() {
  announce();
  const { state, checking, release, percent, error } = status;
  const installing = state === "installing";
  const waits = state === "ready" || installing;
  restart.hidden = !waits;
  restart.disabled = answering || installing;
  restart.title = answering ? t("You can restart after this reply.") : release ? t("Update to version {version}", { version: release.version }) : "";
  find("#update-status").textContent = line(status);
  check.disabled = checking || installing || state === "downloading";
  find("#update-progress").hidden = state !== "downloading";
  find("#update-progress span").style.width = (percent || 0) + "%";
  details.hidden = !release;
  // The notes keep their scroll position while the download goes on.
  const key = JSON.stringify([release, state, error, answering]);
  if (!release || key === shown) return;
  shown = key;
  const open = (url) => () => ask("open_link", { url }).catch((problem) => { find("#update-status").textContent = told(problem); });
  const actions = node("div", "actions", button(t("View on GitHub"), "secondary", open(release.pageUrl)));
  if (release.downloadUrl && (state === "manual" || (waits && error))) {
    actions.prepend(button(t("Download installer"), waits ? "secondary" : "primary", open(release.downloadUrl)));
  }
  if (waits) {
    const update = button(installing ? t("Installing…") : t("Restart to update"), "primary", () => install());
    update.disabled = restart.disabled;
    actions.append(update);
  }
  if (details.dataset.version !== release.version) {
    details.dataset.version = release.version;
    const notes = node("div", "markdown", ...markdown(release.notes || t("This release has no notes.")));
    details.replaceChildren(node("strong", "", t("What’s new in {version}", { version: release.version })), notes, actions);
  } else {
    details.lastChild.replaceWith(actions);
  }
}

async function install(discard = false) {
  try {
    if (!await ask("install_update", { discard })) dialog.showModal();
  } catch (error) {
    // The restart was refused before the installation, so the status does not say why.
    if (!status.error) status = { ...status, error: String(error) };
    render();
    openSettings("updates");
  }
}

if (!overlay) {
  document.addEventListener("settings-opened", ({ detail }) => { if (detail === "updates") seen(); });
  document.addEventListener("close", announce, true);
  new MutationObserver(announce).observe(document.documentElement, { attributeFilter: ["data-greeting"] });
  restart.onclick = () => install();
  find("#keep-working").onclick = () => dialog.close();
  find("#restart-anyway").onclick = () => {
    dialog.close();
    void install(true);
  };
  check.onclick = () => ask("check_update").catch((error) => { find("#update-status").textContent = told(error); });
  const show = (next) => {
    status = next;
    render();
  };
  event.listen("asc:update", ({ payload }) => show(payload))
    .then(() => ask("update_status"))
    .then(show)
    .catch(console.error);
}
