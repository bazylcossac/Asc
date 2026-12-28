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
const badge = find("#updates");
const note = find("#update-note");
/** One turn of the icon. A check ends with a full one, also when GitHub answers sooner. */
const TURN = 900;
let status = { state: "unknown" };
let answering = false;
let unsent = false;
let shown;
/** The version whose card was closed. Opening the window again brings the card back. */
let dismissed;
/** The user started a check in the sidebar and waits for `answered`. */
let looking = false;
let answered;
/** Runs while the sidebar still tells about a version that it found, or why that one failed. */
let lingering;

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

/** The icon and the line over it in the sidebar. The line opens only for a new version: a check that finds none, or fails, just stops turning the icon. */
function showBadge() {
  const { state, error, release, percent } = status;
  const fresh = !!lingering;
  const downloading = !looking && state === "downloading";
  const kind = looking ? "checking"
    : ["downloading", "ready", "installing"].includes(state) ? state
    : state === "manual" && !error ? "manual"
    : fresh && error ? "failed"
    : "idle";
  badge.dataset.state = kind;
  badge.disabled = kind === "ready" && answering;
  const action = {
    ready: answering ? t("You can restart after this reply.") : t("Restart to update"),
    manual: release?.downloadUrl ? t("Download installer") : t("View on GitHub"),
    checking: t("Checking for updates…"),
    downloading: line(status),
    installing: line(status),
  }[kind] || t("Check for updates");
  badge.title = action;
  badge.setAttribute("aria-label", action);
  const open = !looking && (downloading || state === "installing" || fresh);
  note.classList.toggle("open", open);
  note.classList.toggle("loading", downloading);
  // The last text stays while the line closes.
  if (!open) return;
  // A screen reader would read out every percent, so it has an element of its own.
  const text = line({ ...status, percent: null });
  const words = find("#update-news");
  if (words.textContent !== text) words.textContent = text;
  find("#update-percent").textContent = downloading && percent ? percent + "%" : "";
  const bar = note.querySelector(".update-track span");
  bar.classList.toggle("unknown", !percent);
  bar.style.transform = percent ? `translateX(${percent - 100}%)` : "";
}

function linger() {
  clearTimeout(lingering);
  lingering = setTimeout(() => {
    lingering = undefined;
    showBadge();
  }, status.error ? 7000 : 3500);
}

/** Checks without leaving the chat. A version that it finds is downloaded right away. */
async function look() {
  if (looking) return;
  looking = true;
  clearTimeout(lingering);
  lingering = undefined;
  const start = performance.now();
  const answer = new Promise((resolve) => { answered = resolve; });
  showBadge();
  // The call ends only after a download, so the first status that comes back is the answer.
  ask("check_update").catch((error) => { status = { ...status, error: String(error) }; }).finally(answered);
  await answer;
  await new Promise((resolve) => setTimeout(resolve, TURN - (performance.now() - start) % TURN));
  looking = false;
  // The sidebar has just told about it.
  dismissed = status.release?.version;
  if (status.release && !status.error) linger();
  render();
}

/** Tells about a new version whenever the window opens. After that the icon in the sidebar and the restart button stay. */
function announce() {
  const version = status.release?.version;
  const row = find("[data-open=general]");
  row.classList.toggle("has-update", !!version);
  row.title = version ? t("Version {version} is available.", { version }) : "";
  const news = !!version && dismissed !== version && !looking;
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
  const box = node("div", "update-card", node("span", "", t("Version {version} is available.", { version })), button(t("Update"), "primary", () => openSettings("general", "#update-group")), close);
  box.dataset.version = version;
  card.replaceChildren(box);
}

function seen() {
  if (status.release) dismissed = status.release.version;
  announce();
}

function render() {
  announce();
  showBadge();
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

const explain = () => openSettings("general", "#update-group");

/** Tells with `failed` that the restart did not happen. */
async function install(discard = false, failed = explain) {
  try {
    if (!await ask("install_update", { discard })) dialog.showModal();
  } catch (error) {
    // The restart was refused before the installation, so the status does not say why.
    if (!status.error) status = { ...status, error: String(error) };
    failed();
    render();
  }
}

if (!overlay) {
  document.addEventListener("settings-opened", ({ detail }) => { if (detail === "general") seen(); });
  document.addEventListener("close", announce, true);
  new MutationObserver(announce).observe(document.documentElement, { attributeFilter: ["data-greeting"] });
  restart.onclick = () => install();
  find("#keep-working").onclick = () => dialog.close();
  find("#restart-anyway").onclick = () => {
    dialog.close();
    void install(true);
  };
  check.onclick = () => ask("check_update").catch((error) => { find("#update-status").textContent = told(error); });
  badge.onclick = () => {
    const { release } = status;
    const run = {
      idle: look,
      failed: look,
      ready: () => install(false, linger),
      manual: () => ask("open_link", { url: release.downloadUrl || release.pageUrl }).catch((error) => {
        status = { ...status, error: String(error) };
        linger();
        render();
      }),
    }[badge.dataset.state];
    run?.();
  };
  const show = (next) => {
    const downloaded = status.state === "downloading" && next.state !== "downloading";
    status = next;
    if (!status.checking) answered?.();
    if (downloaded) linger();
    render();
  };
  event.listen("asc:update", ({ payload }) => show(payload))
    .then(() => ask("update_status"))
    .then(show)
    .catch(console.error);
}
