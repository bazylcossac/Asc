import { canSend, providerName, refreshConnections, updateConnection } from "./connections.js";

const { core, event } = window.__TAURI__;
const ask = (name, args) => core.invoke(name, args);
const find = (selector) => document.querySelector(selector);
const prompt = find("#prompt");
const search = find("#search");
const transcript = find("#transcript");
const messages = find("#messages");
const drafts = new Map();
let pending = crypto.randomUUID();
let active = pending;
let imagesOnly = false;
let defaultProvider = localStorage.getItem("provider") === "claude" ? "claude" : "codex";
let conversations = [];
let streaming;
let snapshotSequence = 0;
let iconRevision = 0;
let iconSaving = false;
const defaultIcon = "meadow";
let selectedIcon = defaultIcon;
const apple = navigator.platform.startsWith("Mac");

const shell = find(".shell");
const provider = find("#provider");
const currentThread = () => conversations.find(({ id }) => id === active);
const currentProvider = () => currentThread()?.provider || draft().provider;
const nativeWindow = window.__TAURI__.window.getCurrentWindow();
document.body.classList.toggle("apple", apple);

for (const key of document.querySelectorAll("[data-key]")) {
  key.textContent = (apple ? "⌘ " : "Ctrl ") + key.dataset.key;
}

function setLabel(button, label) {
  button.title = label;
  button.setAttribute("aria-label", label);
}

async function windowState() {
  const maximized = await nativeWindow.isMaximized();
  setLabel(find("#maximize"), maximized ? "Restore" : "Maximize");
  find("#maximize use").setAttribute("href", maximized ? "#i-restore" : "#i-max");
}
if (!apple) {
  find("#minimize").onclick = () => nativeWindow.minimize().catch(showError);
  find("#maximize").onclick = () => nativeWindow.toggleMaximize().catch(showError);
  find("#close").onclick = () => nativeWindow.close().catch(showError);
  window.addEventListener("resize", () => windowState().catch(showError));
  windowState().catch(showError);
}

function setSidebar(visible) {
  shell.classList.toggle("collapsed", !visible);
  find("#toggle-sidebar").setAttribute("aria-expanded", String(visible));
}
find("#toggle-sidebar").onclick = () => setSidebar(shell.classList.contains("collapsed"));
setSidebar(window.innerWidth > 700);

function draft(id = active) {
  if (!drafts.has(id)) drafts.set(id, { text: "", image: null, provider: defaultProvider });
  return drafts.get(id);
}

function showError(error = "") {
  const notice = find("#error");
  notice.textContent = String(error);
  notice.hidden = !error;
}

function updateComposer() {
  const current = draft();
  prompt.value = current.text;
  const image = find("#attachment-image");
  if (current.image) image.src = current.image;
  else image.removeAttribute("src");
  find("#attachment").hidden = !current.image;
  updatePreview();
  resizePrompt();
  updateSend();
}

function updatePreview() {
  const fresh = !currentThread() && streaming?.id !== active;
  const image = fresh && draft().image;
  find("#empty").hidden = !fresh || !!image;
  find("#preview").hidden = !image;
  const preview = find("#preview-image");
  if (image) preview.src = image;
  else preview.removeAttribute("src");
  find(".suggestions").hidden = !!draft().text;
  find("#move").hidden = !image || !conversations.length;
  if (image) {
    const target = find("#target-thread");
    target.replaceChildren(new Option("Add to thread", ""));
    target.options[0].disabled = true;
    for (const thread of conversations) {
      const option = new Option(thread.title + " · " + providerName(thread.provider), thread.id);
      const saved = drafts.get(thread.id);
      option.disabled = !!(saved?.image || saved?.text);
      target.add(option);
    }
  }
}

find("#target-thread").onchange = (event) => {
  const thread = conversations.find(item => String(item.id) === event.target.value);
  if (!thread) return;
  drafts.set(thread.id, { ...draft(), provider: thread.provider });
  drafts.delete(active);
  choose(thread.id);
};
for (const button of document.querySelectorAll("[data-prompt]")) {
  button.onclick = () => {
    draft().text = button.dataset.prompt;
    updateComposer();
    prompt.focus();
  };
}


function resizePrompt() {
  prompt.style.height = "auto";
  prompt.style.height = Math.min(120, prompt.scrollHeight) + "px";
}

function updateSend() {
  const key = currentProvider();
  provider.value = key;
  provider.disabled = !!currentThread() || streaming?.id === active;
  find(".picker").title = provider.disabled ? "Start a new thread to change providers" : "Choose provider";
  find(".picker span").textContent = providerName(key);
  find(".picker use").setAttribute("href", "#i-" + key);
  updateConnection(key);
  find("#send").disabled = !!streaming || !canSend(key) || (!draft().text.trim() && !draft().image);
  find("#send").hidden = !!streaming;
  find("#cancel").hidden = !streaming;
  find("#cancel").textContent = streaming?.id === active ? "Stop" : "View reply";
}

provider.addEventListener("change", () => {
  if (provider.disabled) return;
  draft().provider = defaultProvider = provider.value;
  localStorage.setItem("provider", defaultProvider);
  showError();
  updateSend();
});
document.addEventListener("connections-changed", updateSend);

function choose(id, match = -1) {
  active = id;
  if (active !== streaming?.id) showError();
  renderThreads();
  renderMessages();
  updateComposer();
  prompt.focus();
  if (match >= 0) {
    const item = transcript.children[match];
    item?.classList.add("found");
    item?.scrollIntoView({ block: "center" });
  }
}

function timeLabel(seconds) {
  if (!seconds) return "";
  const time = new Date(seconds * 1000);
  const today = time.toDateString() === new Date().toDateString();
  return time.toLocaleString(undefined, today ? { hour: "2-digit", minute: "2-digit" } : { month: "short", day: "numeric" });
}

function renderThreads() {
  const query = search.value.trim().toLocaleLowerCase();
  const nav = find("#threads");
  nav.replaceChildren();
  let count = 0;
  for (const pinned of [true, false]) {
    const group = document.createDocumentFragment();
    for (const thread of conversations) {
      if (thread.pinned !== pinned) continue;
      const withImage = thread.messages.some(message => message.imageId);
      if (imagesOnly && !withImage) continue;
      const match = query ? thread.messages.findIndex(message => message.text.toLocaleLowerCase().includes(query)) : -1;
      if (match < 0 && !thread.title.toLocaleLowerCase().includes(query)) continue;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "thread";
      button.title = thread.title + " · " + providerName(thread.provider);
      if (thread.id === active) button.setAttribute("aria-current", "true");
      const icon = find(withImage ? "#images-only svg" : "#new svg").cloneNode(true);
      if (!withImage) icon.querySelector("use").setAttribute("href", "#i-thread");
      const title = document.createElement("span");
      title.textContent = thread.title;
      const time = document.createElement("small");
      time.textContent = streaming?.id === thread.id ? "Running" : timeLabel(thread.updatedAt);
      button.append(icon, title, time);
      if (match >= 0) {
        const snippet = document.createElement("small");
        const text = thread.messages[match].text;
        const start = Math.max(0, text.toLocaleLowerCase().indexOf(query) - 16);
        snippet.textContent = (start ? "…" : "") + text.slice(start, start + 100);
        button.append(snippet);
      }
      button.addEventListener("click", () => choose(thread.id, match));
      group.append(button);
      count++;
    }
    if (!group.childElementCount) continue;
    if (pinned || nav.childElementCount) {
      const label = document.createElement("div");
      label.className = "group-label";
      label.textContent = pinned ? "Pinned" : "Recent";
      nav.append(label);
    }
    nav.append(group);
  }
  find("#results-label").textContent = query ? `Results (${count})` : imagesOnly ? "With screenshots" : "Threads";
  const empty = find("#no-threads");
  empty.hidden = count > 0;
  empty.textContent = query || imagesOnly ? "No matching threads." : "Your threads will appear here after you send a message.";
}

find("#images-only").onclick = () => {
  imagesOnly = !imagesOnly;
  find("#images-only").setAttribute("aria-pressed", String(imagesOnly));
  renderThreads();
};

async function editThread(change) {
  try {
    await ask("edit_thread", { id: active, ...change });
    await refresh();
  } catch (error) {
    showError(error);
  }
}
find("#pin").onclick = () => editThread({ pinned: !currentThread().pinned });
const renameDialog = find("#rename-dialog");
find("#rename").onclick = () => {
  find("#thread-name").value = currentThread().title;
  renameDialog.showModal();
  find("#thread-name").select();
};
find("#dismiss-name").onclick = () => renameDialog.close();
find("#rename-form").onsubmit = (event) => {
  event.preventDefault();
  const title = find("#thread-name").value.trim();
  if (!title) return;
  renameDialog.close();
  void editThread({ title });
};

function bubble(message) {
  const item = document.createElement("article");
  item.className = `message ${message.role === "user" ? "user" : "assistant"}`;
  const label = document.createElement("div");
  label.className = "message-label";
  label.textContent = message.role === "user" ? "You" : providerName(currentProvider());
  item.append(label);
  if (message.imageId) {
    const image = document.createElement("img");
    image.alt = "Screenshot in conversation";
    image.loading = "lazy";
    item.append(image);
    ask("read_image", { id: message.imageId }).then((source) => { if (image.isConnected) image.src = source; })
      .catch(() => { if (image.isConnected) image.replaceWith(document.createTextNode("Image unavailable")); });
  }
  const text = document.createElement("div");
  text.className = "message-text";
  text.textContent = message.text;
  item.append(text);
  if (message.failed) {
    const failed = document.createElement("p");
    failed.className = "muted small";
    failed.textContent = "Response did not complete.";
    item.append(failed);
  }
  return item;
}

function toBottom() {
  messages.scrollTop = messages.scrollHeight;
}

function renderMessages() {
  const conversation = currentThread();
  find("#thread-actions").hidden = !conversation;
  find("#pin").setAttribute("aria-pressed", String(!!conversation?.pinned));
  setLabel(find("#pin"), conversation?.pinned ? "Unpin thread" : "Pin thread");
  const live = active === streaming?.id;
  find("#title").textContent = conversation?.title || "New thread";
  updatePreview();
  transcript.replaceChildren(...(conversation?.messages || []).map(bubble));
  if (live) {
    const item = bubble({ role: "assistant", text: streaming?.text || `Waiting for ${providerName(currentProvider())}…` });
    item.id = "stream";
    transcript.append(item);
  }
  toBottom();
}

async function refresh() {
  const sequence = ++snapshotSequence;
  const revision = iconRevision;
  const state = await ask("snapshot");
  if (sequence !== snapshotSequence) return;
  conversations = state.data.conversations;
  if (conversations.some(thread => thread.id === pending)) pending = crypto.randomUUID();
  if (state.runningThread && streaming?.id !== state.runningThread) {
    streaming = { id: state.runningThread, text: "" };
  } else if (!state.runningThread && !streaming?.sending) {
    streaming = undefined;
  }
  const shortcut = state.data.settings.shortcut;
  find("#binding").textContent = shortcut.replace("CommandOrControl", apple ? "Cmd" : "Ctrl");
  find("#binding").hidden = !!state.shortcutError;
  if (!find("#settings-dialog").open) find("#shortcut").value = shortcut;
  find("#autostart").checked = state.autostart;
  if (!iconSaving && revision === iconRevision) {
    showAppIcon(state.data.settings.appIcon);
    iconPicker.disabled = false;
  }
  find("#shortcut-status").textContent = state.shortcutError || "";
  updateSend();
  renderThreads();
  renderMessages();
}

async function addImage(file) {
  if (!["image/png", "image/jpeg"].includes(file.type) || file.size > 12 * 1024 * 1024) {
    showError("Choose a PNG or JPEG under 12 MiB.");
    return;
  }
  const target = active;
  const reader = new FileReader();
  reader.onload = () => {
    draft(target).image = reader.result;
    if (target === active) {
      showError();
      updateComposer();
      prompt.focus();
    }
  };
  reader.onerror = () => showError("Asc could not open this image.");
  reader.readAsDataURL(file);
}

async function takeCapture() {
  const image = await ask("take_capture");
  if (image) {
    for (const modal of document.querySelectorAll("dialog[open]")) modal.close();
    draft().image = image;
    updateComposer();
    prompt.focus();
  }
}

function takeError() {
  return ask("take_capture_error").then((error) => { if (error) showError(error); });
}

async function send(event) {
  event.preventDefault();
  const current = draft();
  if (streaming || !canSend(currentProvider()) || (!current.text.trim() && !current.image)) return;
  const id = active;
  const text = current.text;
  const image = current.image;
  const key = currentProvider();
  drafts.set(id, { text: "", image: null, provider: key });
  showError();
  streaming = { id, text: "", sending: true };
  updateComposer();
  renderMessages();

  try {
    await ask("send_message", { conversationId: id, text, image, provider: key });
  } catch (error) {
    await refresh().catch(() => {});
    const saved = conversations.find((entry) => entry.id === id)?.messages.at(-1);
    if (!saved?.failed && !draft(id).text && !draft(id).image) {
      drafts.set(id, { text, image, provider: key });
    }
    if (active === id) showError(error);
    if (String(error).includes("Sign in")) refreshConnections();
  } finally {
    streaming = undefined;
    if (active === id) updateComposer();
    await refresh().catch(showError);
  }
}

find("#composer").addEventListener("submit", send);
find("#new").addEventListener("click", () => {
  search.value = "";
  if (imagesOnly) find("#images-only").click();
  choose(pending);
});
document.addEventListener("keydown", (event) => {
  if (document.querySelector("dialog[open]") || !(apple ? event.metaKey : event.ctrlKey) || event.altKey || event.shiftKey) return;
  switch (event.key.toLowerCase()) {
    case "k": setSidebar(true); search.focus(); search.select(); break;
    case "n": find("#new").click(); break;
    case ",": find("#settings").click(); break;
    default: return;
  }
  event.preventDefault();
});
search.addEventListener("keydown", (event) => {
  if (event.key === "Enter") find(".thread")?.click();
  if (event.key === "Escape") {
    search.value = "";
    renderThreads();
    prompt.focus();
  }
});
find("#cancel").addEventListener("click", () => {
  if (streaming && streaming.id !== active) choose(streaming.id);
  else ask("cancel_message").catch(showError);
});
find("#attach").addEventListener("click", () => find("#file").click());
find("#file").addEventListener("change", (event) => {
  const [file] = event.target.files;
  if (file) void addImage(file);
  event.target.value = "";
});
find("#remove").addEventListener("click", () => {
  draft().image = null;
  updateComposer();
});
search.addEventListener("input", renderThreads);
prompt.addEventListener("input", () => {
  draft().text = prompt.value;
  find(".suggestions").hidden = !!prompt.value;
  resizePrompt();
  updateSend();
});
prompt.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    find("#composer").requestSubmit();
  }
});
document.addEventListener("paste", (event) => {
  if (document.querySelector("dialog[open]") || event.target === search) return;
  const file = [...(event.clipboardData?.items || [])].find((item) => item.type.startsWith("image/"))?.getAsFile();
  if (file) {
    event.preventDefault();
    void addImage(file);
  }
});

for (const button of ["#capture", "#empty-capture"]) {
  find(button).addEventListener("click", () => ask("begin_capture").catch(showError));
}

const dialog = find("#settings-dialog");
const result = find("#settings-result");
const iconPicker = find("#icon-picker");
const iconOptions = find("#icon-options");
const brandMarks = document.querySelectorAll(".brand-mark");
const appIcons = new Map([
  ["meadow", "Meadow"],
  ["fireflies", "Fireflies"],
  ["sunset", "Sunset"],
  ["aurora", "Aurora"],
  ["canyon", "Canyon"],
  ["glacier", "Glacier"],
  ["sakura", "Sakura"],
  ["coast", "Coast"],
]);

function showAppIcon(icon) {
  selectedIcon = appIcons.has(icon) ? icon : defaultIcon;
  for (const button of iconOptions.children) {
    button.setAttribute("aria-pressed", String(button.value === selectedIcon));
  }
  find(".scene img").src = `scenes/${selectedIcon}.webp`;
  for (const mark of brandMarks) {
    mark.src = `icons/${selectedIcon}.png`;
  }
}

for (const [icon, name] of appIcons) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "button secondary icon-option";
  button.value = icon;
  const preview = document.createElement("img");
  preview.src = `icons/${icon}.png`;
  preview.alt = "";
  preview.width = preview.height = 44;
  button.append(preview, name);
  button.addEventListener("click", async () => {
    if (iconSaving || icon === selectedIcon) return;
    iconSaving = true;
    iconRevision++;
    iconPicker.setAttribute("aria-busy", "true");
    result.textContent = "";
    try {
      showAppIcon(await ask("set_app_icon", { icon }));
      result.textContent = `${name} icon saved.`;
    } catch (error) {
      result.textContent = `Could not change the app icon: ${error}`;
    } finally {
      iconRevision++;
      iconSaving = false;
      iconPicker.removeAttribute("aria-busy");
    }
  });
  iconOptions.append(button);
}
showAppIcon(selectedIcon);

find("#settings").addEventListener("click", () => {
  result.textContent = "";
  dialog.showModal();
});
find("#shortcut").addEventListener("keydown", (event) => {
  if (event.key === "Tab" || event.key === "Escape") return;
  event.preventDefault();
  const parts = [];
  if (event.ctrlKey) parts.push("Ctrl");
  if (event.metaKey) parts.push("Super");
  if (event.altKey) parts.push("Alt");
  if (event.shiftKey) parts.push("Shift");
  if (!parts.length || ["Control", "Meta", "Alt", "Shift"].includes(event.key)) return;
  let key = event.code.replace(/^Key|^Digit/g, "");
  if (!/^(?:[A-Z0-9]|F\d{1,2}|Arrow(?:Up|Down|Left|Right)|Space|Enter)$/.test(key)) return;
  if (parts[0] === (apple ? "Super" : "Ctrl")) parts[0] = "CommandOrControl";
  find("#shortcut").value = [...parts, key].join("+");
  result.textContent = "";
});
find("#save-shortcut").addEventListener("click", async () => {
  try {
    await ask("set_shortcut", { shortcut: find("#shortcut").value });
    await refresh();
    result.textContent = "Shortcut saved.";
  } catch (error) {
    result.textContent = String(error);
  }
});
find("#autostart").addEventListener("change", async (event) => {
  const enabled = event.target.checked;
  try {
    event.target.checked = await ask("set_autostart", { enabled });
    result.textContent = enabled ? "Autostart enabled." : "Autostart disabled.";
  } catch (error) {
    event.target.checked = !enabled;
    result.textContent = String(error);
  }
});

await event.listen("asc:delta", ({ payload }) => {
  if (streaming?.id !== payload.conversationId) return;
  streaming.text += payload.text;
  if (active === payload.conversationId) {
    const target = find("#stream .message-text");
    const follow = messages.scrollHeight - messages.scrollTop - messages.clientHeight < 70;
    if (target) target.textContent = streaming.text;
    if (follow) toBottom();
  }
});
await event.listen("asc:conversations-changed", () => refresh().catch(showError));
await event.listen("asc:capture-ready", () => takeCapture().catch(showError));
await event.listen("asc:capture-error", () => takeError().catch(showError));
refreshConnections();
await Promise.all([refresh(), takeCapture(), takeError()]).catch(showError);
prompt.focus();
