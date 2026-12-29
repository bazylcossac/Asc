import { locale, t, told } from "./i18n.js";
import { fold, overlay } from "./overlay.js";
import { icon, node } from "./providers.js";
import { settingsOpen } from "./settings.js";

/**
 * Files in a message. Asc checks them, keeps a copy and gives this page an entry with an ID. The
 * page never sees where a file came from. In the browser there is no Asc to ask, so a file there
 * is only a name.
 */
const { core, event, window: own } = window.__TAURI__;
const find = (selector) => document.querySelector(selector);
const viewer = find("#file-viewer");
const shell = find(".shell");
const pill = find("#pill");
const target = find("#drop");
const { label } = own.getCurrentWindow();
/** Asc has the same limits. */
export const MAX_FILES = 8;
const MAX_SIZE = 12 * 1024 * 1024;
/** How many files each draft still waits for. */
const waits = new Map();
let page;
let allowed = false;

/** `draft` gives the draft of a thread, `image` adds a picture to one and `changed` shows it. */
export const setupFiles = (use) => { page = use; };
export const canAttach = () => allowed;
export const adding = (id) => waits.has(id);

/** Until Asc says that it takes files, the page offers images only. */
export function takeAccess(value) {
  if (allowed === value) return;
  allowed = value;
  if (!allowed) return;
  const input = find("#file");
  input.multiple = true;
  input.removeAttribute("accept");
  const attach = find("#attach");
  attach.title = t("Attach files");
  attach.setAttribute("aria-label", attach.title);
  find("#empty-attach span").textContent = t("Paste or attach a file");
}

export function discardFiles({ files = [] }) {
  if (files.length) core.invoke("discard_files", { ids: files.map(({ id }) => id) }).catch(console.error);
}

function size(bytes) {
  const [value, unit] = bytes < 1024 ? [bytes, "B"] : bytes < 1024 * 1024 ? [bytes / 1024, "KB"] : [bytes / 1024 / 1024, "MB"];
  return `${new Intl.NumberFormat(locale(), { maximumFractionDigits: value < 10 ? 1 : 0 }).format(value)} ${unit}`;
}

function details(file) {
  const [, ending] = /\.([a-z0-9]{1,8})$/i.exec(file.name) || [];
  const type = file.kind === "pdf" ? "PDF" : ending?.toUpperCase() || t("Text");
  return [type, ...(file.pages ? [t("{count} pages", { count: file.pages })] : []), size(file.size)].join(" · ");
}

async function show(file) {
  try {
    if (file.kind === "pdf") return await core.invoke("open_file", { id: file.id });
    find("#file-text").textContent = await core.invoke("read_file", { id: file.id });
  } catch (error) {
    return page.error(error);
  }
  find("#file-title").textContent = find("#file-title").title = file.name;
  find("#file-details").textContent = details(file);
  if (overlay) {
    // The window is only as large as the card, so the card makes room.
    shell.style.minHeight = "460px";
    shell.classList.add("grown");
  }
  viewer.showModal();
  find("#file-text").scrollTop = 0;
}
find("#close-file").onclick = () => viewer.close();
viewer.onclick = (event) => { if (event.target === viewer) viewer.close(); };
viewer.onclose = () => {
  find("#file-text").textContent = "";
  if (!overlay) return;
  shell.style.minHeight = "";
  shell.classList.remove("grown");
};

function chip(file) {
  const item = node(allowed ? "button" : "span", "file", icon("file"), node("span", "file-name", file.name), node("small", "", details(file)));
  item.title = file.name;
  if (!allowed) return item;
  item.type = "button";
  item.title += "\n" + (file.kind === "pdf" ? t("Open in the PDF viewer") : t("Show the text"));
  item.onclick = () => show(file);
  return item;
}

/** The files of a message in the thread or in the queue. */
export const fileList = (files) => node("div", "message-files", ...files.map(chip));

/** The files of a draft, each with a button that takes it out. */
export function draftChips(id) {
  const chips = page.draft(id).files.map((file) => {
    const remove = node("button", "icon-button", icon("close"));
    remove.type = "button";
    remove.title = t("Remove file");
    remove.setAttribute("aria-label", `${remove.title}: ${file.name}`);
    remove.onclick = () => {
      const draft = page.draft(id);
      draft.files = draft.files.filter((other) => other !== file);
      discardFiles({ files: [file] });
      page.changed(id);
    };
    return node("div", "attached", chip(file), remove);
  });
  if (!adding(id)) return chips;
  const wait = node("span", "file adding", icon("file"), t("Reading…"));
  wait.setAttribute("role", "status");
  return [...chips, wait];
}

/** Puts one answer of Asc into a draft. */
function take(added, id) {
  if (added.image) return page.image(added.image, id);
  if (added.error) return added.error;
  const draft = page.draft(id);
  if (draft.files.length < MAX_FILES) {
    draft.files = [...draft.files, added.file];
    return;
  }
  discardFiles({ files: [added.file] });
  return t("One message can have up to {count} files.", { count: MAX_FILES });
}

/** Shows that a draft waits, and then every reason why a file did not get into it. */
async function fill(id, work) {
  waits.set(id, (waits.get(id) || 0) + 1);
  page.error();
  page.changed(id);
  const errors = new Set();
  const add = (added) => {
    const error = take(added, id);
    if (error) errors.add(told(error));
  };
  await work(add).catch((error) => errors.add(told(error)));
  if (waits.get(id) > 1) waits.set(id, waits.get(id) - 1);
  else waits.delete(id);
  page.changed(id);
  if (errors.size) page.error([...errors].join("\n"));
}

const read = (file) => new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result);
  reader.onerror = () => reject(t("Asc could not read “{name}”.", { name: file.name }));
  reader.readAsDataURL(file);
});

/** Adds files that the user picked or pasted to the open draft. */
export const addFiles = (files) => files.length && fill(page.active(), async (add) => {
  for (const file of files) {
    try {
      if (file.size > MAX_SIZE) throw t("“{name}” is too large. Asc takes images up to 12 MB, PDF files up to 10 MB and text files up to 256 KB.", { name: file.name });
      add(await core.invoke("attach_file", { name: file.name, data: await read(file) }));
    } catch (error) {
      add({ error });
    }
  }
});

/** The row of the list under the files, when there is one. */
let row;
function mark(next, visible) {
  if (row !== next) {
    row?.classList.remove("drop-here");
    next?.classList.add("drop-here");
    row = next;
  }
  target.hidden = !visible || !!row;
  pill.classList.toggle("drop-here", visible);
}

// The system tells a drag only to Asc. Every window hears about it.
void event.listen("asc:drag", ({ payload }) => {
  if (payload.window !== label) return;
  const { moment, x, y } = payload;
  // The settings and a dialog cover the message, so nothing can be dropped there.
  const open = allowed && !settingsOpen() && !document.querySelector("dialog[open]");
  if (moment === "leave" || !open) return mark();
  if (moment === "over") return mark(document.elementFromPoint(x * innerWidth, y * innerHeight)?.closest(".thread-row"), true);
  const id = document.elementFromPoint(x * innerWidth, y * innerHeight)?.closest(".thread-row")?.querySelector(".thread").dataset.id;
  mark();
  fold(false);
  if (id) page.open(id);
  void fill(id || page.active(), async (add) => (await core.invoke("take_drop")).forEach(add));
});
