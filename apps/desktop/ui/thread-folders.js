import { t, told } from "./i18n.js";
import { openMenu } from "./menu.js";
import { hidePeek } from "./peek.js";
import { icon, node } from "./providers.js";

const find = (selector) => document.querySelector(selector);
const nav = find("#threads");

export function setupFolders({ save, render, showError, confirm }) {
  const collapsed = new Set();
  const filtered = new Set();
  let closed = collapsed;
  const dialog = find("#folder-dialog");
  const input = find("#folder-name");
  const error = find("#folder-error");
  const create = find("#new-folder");
  let folders = [];

  function nameFolder(folder, thread) {
    find("#folder-title").textContent = folder ? t("Rename folder") : t("New folder");
    input.value = folder?.name || "";
    error.hidden = true;
    dialog.showModal();
    input.select();
    find("#folder-form").onsubmit = async (event) => {
      event.preventDefault();
      const submit = event.currentTarget.querySelector("[type=submit]");
      if (submit.disabled) return;
      submit.disabled = true;
      const name = input.value.trim();
      try {
        await save(folder ? { kind: "rename", id: folder.id, name } : { kind: "create", name, thread });
        dialog.close();
        const saved = folders.find((item) => item.name === name);
        if (saved) headingOf(saved.id)?.scrollIntoView({ block: "nearest" });
      } catch (reason) {
        error.textContent = told(reason);
        error.hidden = false;
        input.select();
      } finally {
        submit.disabled = false;
      }
    };
  }
  create.onclick = () => nameFolder();
  find("#dismiss-folder").onclick = () => dialog.close();

  const headingOf = (id) => nav.querySelector(`.folder-row[data-folder="${id}"]`);
  function move(thread, folder) {
    collapsed.delete(folder);
    filtered.delete(folder);
    save({ kind: "move", thread, folder }).catch(showError);
  }

  function menu(thread) {
    return {
      icon: "folder", label: t("Move to folder"),
      items: [
        { icon: "folder-add", label: t("New folder"), run: () => nameFolder(null, thread.id) },
        ...(thread.folderId ? [{ icon: "back", label: t("Remove from folder"), run: () => move(thread.id, null) }] : []),
        ...(folders.length ? ["line"] : []),
        ...folders.map(({ id, name }) => ({
          label: name, checked: thread.folderId === id, run: () => move(thread.id, id),
        })),
      ],
    };
  }

  /** `state` says on a folded folder what its threads do. */
  function heading(folder, count, open, state) {
    const { id, name } = folder;
    const toggle = node("button", "folder-toggle", icon("next"), icon("folder"),
      node("span", "", name), ...(state ? [node("small", state[0], state[1])] : []), node("small", "", String(count)));
    toggle.title = name;
    toggle.setAttribute("aria-expanded", String(open));
    toggle.onclick = (event) => {
      if (open) closed.add(id);
      else closed.delete(id);
      render();
      if (!event.detail) headingOf(id)?.querySelector("button").focus();
    };
    const options = node("button", "icon-button folder-options", icon("dots"));
    options.title = t("Folder options");
    options.setAttribute("aria-label", options.title);
    options.setAttribute("aria-haspopup", "menu");
    const row = node("div", "folder-row", toggle, options);
    row.dataset.folder = id;
    row.dataset.key = "folder-" + id;
    options.onclick = row.oncontextmenu = (event) => {
      openMenu(event, options, [
        { icon: "rename", label: t("Rename…"), run: () => nameFolder(folder) },
        { icon: "delete", label: t("Delete…"), danger: true, run: () =>
          confirm(t("Delete folder?"), t("Threads in “{name}” will be kept.", { name }),
            () => save({ kind: "delete", id }).catch(showError)) },
      ], () => headingOf(id)?.querySelector(".folder-options").focus());
    };
    return row;
  }

  setupDrag(move, (thread) => nameFolder(null, thread));
  return {
    set(list) {
      folders = list ?? [];
      create.hidden = !list;
    },
    get list() { return folders; },
    menu, heading,
    filter(active) {
      filtered.clear();
      closed = active ? filtered : collapsed;
    },
    isOpen: (id) => !closed.has(id),
  };
}

// A webview may take native drag events for file drops. Capture the pointer only
// after it travels far enough to distinguish a drag from opening a conversation.
function setupDrag(move, create) {
  const label = find("#results-label");
  const add = find("#new-folder");
  let drag;
  let frame;
  let target;

  function track() {
    const { x, y, preview, from } = drag;
    const box = nav.getBoundingClientRect();
    preview.style.left = Math.min(x + 12, innerWidth - preview.offsetWidth - 8) + "px";
    preview.style.top = Math.min(y + 10, innerHeight - preview.offsetHeight - 8) + "px";
    if (x >= box.left && x <= box.right && y >= box.top && y <= box.bottom) {
      const speed = y < box.top + 32 ? -8 : y > box.bottom - 48 ? 8 : 0;
      if (speed) nav.scrollTop += speed;
    }
    const over = document.elementFromPoint(x, y)?.closest("#new-folder, #results-label, [data-folder], [data-key=snoozed], #threads");
    let next = over;
    if (over?.dataset.folder) {
      if (over.dataset.folder === from) next = null;
    } else if (over !== add) {
      // Anywhere else in the list takes the thread out of its folder.
      next = from && over && over.dataset.key !== "snoozed" ? label : null;
    }
    if (next !== target) {
      target?.classList.remove("drop-target");
      target = next;
      target?.classList.add("drop-target");
    }
  }

  function follow() {
    track();
    frame = requestAnimationFrame(follow);
  }

  function finish(event) {
    if (!drag || (event?.pointerId != null && event.pointerId !== drag.pointer)) return;
    const { pointer, preview, thread, row } = drag;
    const drop = event?.type === "pointerup" && preview;
    if (drop) {
      drag.x = event.clientX;
      drag.y = event.clientY;
      track();
    }
    drag = null;
    if (!preview) return;
    cancelAnimationFrame(frame);
    if (nav.hasPointerCapture(pointer)) nav.releasePointerCapture(pointer);
    preview.remove();
    row.classList.remove("drag-source");
    label.classList.remove("drop-out");
    const destination = target;
    target?.classList.remove("drop-target");
    target = null;
    if (drop && destination === add) create(thread);
    else if (drop && destination) move(thread, destination.dataset.folder || null);
  }

  nav.addEventListener("dragstart", (event) => event.preventDefault());
  nav.addEventListener("pointerdown", (event) => {
    const button = event.target.closest(".thread");
    if (drag || add.hidden || !button || event.button || !event.isPrimary) return;
    const row = button.parentElement;
    drag = { thread: button.dataset.id, row, from: row.dataset.folder, pointer: event.pointerId,
      x: event.clientX, y: event.clientY };
  });
  document.addEventListener("pointermove", (event) => {
    if (!drag || drag.pointer !== event.pointerId) return;
    if (!(event.buttons & 1)) return finish();
    if (!drag.preview) {
      if (Math.hypot(event.clientX - drag.x, event.clientY - drag.y) < 6) return;
      nav.setPointerCapture(drag.pointer);
      hidePeek();
      drag.row.classList.add("drag-source");
      drag.preview = node("div", "drag-thread", icon("thread"), node("span", "", drag.row.querySelector(".thread-title").textContent));
      document.body.append(drag.preview);
      if (drag.from) {
        label.dataset.drop = t("Remove from folder");
        label.classList.add("drop-out");
      }
      frame = requestAnimationFrame(follow);
    }
    drag.x = event.clientX;
    drag.y = event.clientY;
  });
  document.addEventListener("pointerup", finish);
  document.addEventListener("pointercancel", finish);
  nav.addEventListener("lostpointercapture", (event) => { if (event.target === nav) finish(event); });
  window.addEventListener("blur", finish);
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || !drag?.preview) return;
    event.preventDefault();
    event.stopPropagation();
    finish();
  }, true);
}
