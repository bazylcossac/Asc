const { core, event } = window.__TAURI__;
const ask = (name, args) => core.invoke(name, args);
const find = (selector) => document.querySelector(selector);
const prompt = find("#prompt");
const search = find("#search");
const transcript = find("#transcript");
const messages = find("#messages");
const drafts = new Map();
let active = crypto.randomUUID();
let conversations = [];
let busy = false;
let streaming;
let snapshotSequence = 0;
let iconRevision = 0;
let iconSaving = false;
const defaultIcon = "meadow";
let selectedIcon = defaultIcon;
const apple = navigator.platform.startsWith("Mac");

function draft(id = active) {
  if (!drafts.has(id)) drafts.set(id, { text: "", image: null });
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
  updateSend();
}

function updateSend() {
  find("#send").disabled = busy || (!draft().text.trim() && !draft().image);
  find("#cancel").hidden = !busy;
}

function choose(id) {
  active = id;
  if (active !== streaming?.id) showError();
  renderThreads();
  renderMessages();
  updateComposer();
  prompt.focus();
}

function renderThreads() {
  const query = search.value.trim().toLocaleLowerCase();
  const matching = conversations.filter(({ title, messages }) =>
    title.toLocaleLowerCase().includes(query)
    || messages.some(({ text }) => text.toLocaleLowerCase().includes(query)));
  const nav = find("#threads");
  nav.replaceChildren();
  for (const conversation of matching) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "thread";
    button.textContent = conversation.title;
    button.title = conversation.title;
    if (conversation.id === active) button.setAttribute("aria-current", "true");
    button.addEventListener("click", () => choose(conversation.id));
    nav.append(button);
  }
  const empty = find("#no-threads");
  empty.hidden = matching.length > 0;
  empty.textContent = query ? "No matching conversations." : "Conversations appear here after you send a message.";
}

function bubble(message) {
  const item = document.createElement("article");
  item.className = `message ${message.role === "user" ? "user" : "assistant"}`;
  const label = document.createElement("div");
  label.className = "message-label";
  label.textContent = message.role === "user" ? "You" : "Codex";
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
  const conversation = conversations.find(({ id }) => id === active);
  const live = active === streaming?.id;
  find("#title").textContent = conversation?.title || "New conversation";
  find("#empty").hidden = !!conversation?.messages.length || live;
  transcript.replaceChildren(...(conversation?.messages || []).map(bubble));
  if (live) {
    const item = bubble({ role: "assistant", text: streaming.text || "Waiting for Codex…" });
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
  busy = state.busy || !!streaming;
  const shortcut = state.data.settings.shortcut;
  find("#binding").textContent = shortcut.replace("CommandOrControl", apple ? "Cmd" : "Ctrl");
  find("#shortcut").value = shortcut;
  find("#autostart").checked = state.autostart;
  if (!iconSaving && revision === iconRevision) {
    showAppIcon(state.data.settings.appIcon);
    iconPicker.disabled = false;
  }
  find("#shortcut-status").textContent = state.shortcutError || "";
  const connection = find("#connection");
  connection.hidden = state.codexAvailable;
  connection.textContent = "Install the official Codex CLI and run codex login to start chatting.";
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
  if (busy || (!current.text.trim() && !current.image)) return;
  const id = active;
  const text = current.text;
  const image = current.image;
  drafts.set(id, { text: "", image: null });
  showError();
  busy = true;
  streaming = { id, text: "" };
  updateComposer();
  renderMessages();

  try {
    await ask("send_message", { conversationId: id, text, image });
  } catch (error) {
    await refresh().catch(() => {});
    const saved = conversations.find((entry) => entry.id === id)?.messages.at(-1);
    if (!saved?.failed && !draft(id).text && !draft(id).image) {
      drafts.set(id, { text, image });
    }
    if (active === id) showError(error);
  } finally {
    streaming = undefined;
    busy = false;
    if (active === id) updateComposer();
    await refresh().catch(showError);
  }
}

find("#composer").addEventListener("submit", send);
find("#new").addEventListener("click", () => choose(crypto.randomUUID()));
find("#cancel").addEventListener("click", () => ask("cancel_message").catch(showError));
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
  updateSend();
});
prompt.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    find("#composer").requestSubmit();
  }
});
document.addEventListener("paste", (event) => {
  if (find("#settings-dialog").open || event.target === search) return;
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
  if (!streaming || payload.conversationId !== streaming.id) return;
  streaming.text += payload.text;
  if (active === streaming.id) {
    const target = find("#stream .message-text");
    if (target) target.textContent = streaming.text;
    toBottom();
  }
});
await event.listen("asc:conversations-changed", () => refresh().catch(showError));
await event.listen("asc:capture-ready", () => takeCapture().catch(showError));
await event.listen("asc:capture-error", () => takeError().catch(showError));
await Promise.all([refresh(), takeCapture(), takeError()]).catch(showError);
