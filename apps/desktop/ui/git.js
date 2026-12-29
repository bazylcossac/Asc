/** The folder of the open thread: a small bar over the screenshots, and one line in an overlay card. */
import { folderName } from "./folders.js";
import { t } from "./i18n.js";
import { overlay } from "./overlay.js";
import { icon, node } from "./providers.js";
import { showBar } from "./timeline.js";

const { core } = window.__TAURI__;
const find = (selector) => document.querySelector(selector);
const bar = find("#git-bar");
const line = find("#folder-line");
const hint = find("#hint");
/** Coming back to the window again and again must not start Git each time. */
const AGAIN = 15_000;
let host;
let shown = {};
let drawn = "";
/** When a thread was looked at last, and the address of its pull request. */
const looks = new Map();

function showHint(anchor, title, text) {
  hint.replaceChildren(node("strong", "", title), node("p", "", text));
  hint.hidden = false;
  anchor.setAttribute("aria-describedby", "hint");
  const box = anchor.getBoundingClientRect();
  // The column is narrow, so the hint may lie over the chat.
  hint.style.left = Math.max(8, Math.min(box.left, innerWidth - hint.offsetWidth - 8)) + "px";
  hint.style.top = box.bottom + 6 + "px";
}
const hideHint = () => { hint.hidden = true; };

function withHint(item, title, text) {
  item.addEventListener("pointerenter", () => showHint(item, title, text));
  item.addEventListener("pointerleave", hideHint);
  item.addEventListener("focus", () => { if (item.matches(":focus-visible")) showHint(item, title, text); });
  item.addEventListener("blur", hideHint);
  return item;
}

function action(symbol, title, text, run) {
  const button = node("button", "icon-button", icon(symbol));
  button.type = "button";
  button.setAttribute("aria-label", title);
  button.onclick = () => {
    hideHint();
    run();
  };
  return withHint(button, title, text);
}

const placeOf = ({ folder, branch, fresh }) => [folderName(folder), fresh ? t("new worktree") : branch].filter(Boolean).join(" · ");

function draw({ project }, url) {
  const { folder, path, worktree, branch } = project;
  const name = folderName(folder);
  const place = node("p", "git-place", icon("folder"), node("span", "", placeOf(project)));
  place.tabIndex = 0;
  const same = { folder, path, branch };
  const fresh = { folder, path: folder, fresh: true };
  const buttons = node("div", "git-buttons",
    action("new", t("New chat in this folder"), t("Starts another thread that works in the same place."), () => host.start(same)),
    action("worktree", t("New chat in a new worktree"), t("Starts a thread with its own copy of {folder} and its own branch. It begins at the last commit, so changes without a commit do not come along.", { folder: name }), () => host.start(fresh)),
    action("beside", t("Second agent in its own window"), t("Opens a small chat next to this window. It gets its own worktree and works on its own, without reporting back here."), () => host.beside(fresh)),
    ...(url ? [action("pull", t("Open pull request"), t("Shows the pull request of this branch on GitHub."), () => core.invoke("open_link", { url }).catch(host.error))] : []));
  buttons.setAttribute("role", "group");
  buttons.setAttribute("aria-label", t("Git"));
  bar.replaceChildren(withHint(place, worktree ? t("Worktree of {folder}", { folder: name }) : name, path), buttons);
}

/** Git and GitHub answer later, and nothing waits for them. */
async function look(id, always) {
  const last = looks.get(id);
  if (!always && last && Date.now() - last.time < AGAIN) return;
  const now = { time: Date.now(), url: last?.url };
  looks.set(id, now);
  try {
    // A new branch comes with the list of threads.
    await core.invoke("refresh_folder", { id });
    if (overlay) return;
    now.url = await core.invoke("pull_request", { id });
  } catch (error) {
    console.error(error);
  }
  if (host.state().thread?.id === id) renderGit();
}

/** Called whenever the open thread, its draft or a reply may have changed. */
export function renderGit() {
  const { thread, draft, running } = host.state();
  const id = thread?.project && thread.id;
  if (id && (shown.id !== id || (shown.running && !running))) void look(id, shown.id === id);
  shown = { id, running };
  // A thread that has not begun shows here where it will work. The bar belongs to one that has.
  const project = thread ? overlay && thread.project : draft;
  line.hidden = !project;
  if (project) {
    line.replaceChildren(icon("folder"), node("span", "", placeOf(project)));
    line.title = project.fresh ? project.folder : project.path;
  }
  if (overlay) return;
  const visible = !!id && !!thread.project.branch;
  const key = visible ? JSON.stringify([id, thread.project, looks.get(id)?.url]) : "";
  if (key !== drawn) {
    const focused = [...bar.querySelectorAll("button")].indexOf(document.activeElement);
    drawn = key;
    hideHint();
    if (visible) draw(thread, looks.get(id)?.url);
    // A new branch must not take the focus away from a button.
    if (focused >= 0) bar.querySelectorAll("button")[focused]?.focus();
  }
  showBar(thread?.id, visible);
}

/** `host` gives the open thread, starts new ones and shows errors. */
export function setupGit(options) {
  host = options;
  window.addEventListener("focus", () => { if (shown.id) void look(shown.id); });
}
