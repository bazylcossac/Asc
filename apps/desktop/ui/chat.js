import { canMove, slide } from "./appearance.js";
import { copyButton, markdown } from "./markdown.js";
import { renderTriggers, setupPicker, sumUsage } from "./picker.js";
import { canSend, formatCost, formatTokens, icon, info, logo, modelName, node, outOfUsage, planName, providerName, providers, refreshProviders, renderAccounts, setHistoryUsage } from "./providers.js";
import { answeredList, showQuestion } from "./questions.js";
import { closeSettings, openSettings, settingsOpen, settingsRevision, showSettings } from "./settings.js";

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
const savedChoice = (key) => JSON.parse(localStorage.getItem("choice:" + key) || "{}");
let conversations = [];
let streaming;
let asking;
let answered = [];
let opened = false;
let snapshotSequence = 0;
const apple = navigator.platform.startsWith("Mac");

const shell = find(".shell");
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
  const parts = ["#title", "#thread-actions", "#empty", "#preview", "#transcript", ".compose-area", "section[data-panel]:not([hidden])"].map(find);
  slide(parts, () => shell.classList.toggle("collapsed", !visible));
}
find("#hide-sidebar").onclick = () => setSidebar(false);
find("#show-sidebar").onclick = () => setSidebar(true);
// In a zoomed view the sidebar covers the content, so it closes after use.
const narrow = matchMedia("(max-width: 560px)");
let makesRoom = narrow.matches;
setSidebar(!narrow.matches);
narrow.addEventListener("change", () => {
  if (narrow.matches) makesRoom = !shell.classList.contains("collapsed");
  if (makesRoom) setSidebar(!narrow.matches);
});
document.addEventListener("pointerdown", (event) => {
  if (narrow.matches && event.target.closest(".workspace, .settings-view")) setSidebar(false);
});

function draft(id = active) {
  if (!drafts.has(id)) {
    const { provider, model, effort } = conversations.find((thread) => thread.id === id) || { provider: defaultProvider, ...savedChoice(defaultProvider) };
    drafts.set(id, { text: "", image: null, provider, model: model || null, effort: effort || null });
  }
  return drafts.get(id);
}
const lockedProvider = () => currentThread()?.provider || (streaming?.id === active ? draft().provider : null);

setupPicker({
  choice: () => ({ ...draft(), provider: currentProvider() }),
  locked: lockedProvider,
  messages: () => currentThread()?.messages || [],
  choose({ provider, model, effort }) {
    Object.assign(draft(), { provider, model, effort });
    defaultProvider = provider;
    localStorage.setItem("provider", provider);
    localStorage.setItem("choice:" + provider, JSON.stringify({ model, effort }));
    showError();
    updateSend();
    prompt.focus();
  },
});
setHistoryUsage((key) => sumUsage(conversations.filter((thread) => thread.provider === key).flatMap((thread) => thread.messages)));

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
  drafts.set(thread.id, { ...draft(), provider: thread.provider, model: thread.model || null, effort: thread.effort || null });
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
  renderTriggers();
  updateNotice(key);
  find("#send").disabled = !!streaming || !canSend(key) || (!draft().text.trim() && !draft().image);
  find("#send").hidden = !!streaming;
  find("#cancel").hidden = !streaming;
  find("#cancel").textContent = streaming?.id === active ? "Stop" : asking ? "View question" : "View reply";
  const here = asking?.conversationId === active;
  find("#composer").hidden = here;
  showQuestion(here ? asking : null, {
    answer: (id, answers) => ask("answer_question", { id, answers }),
    stop: () => ask("cancel_message").catch(showError),
  });
}

/** One line above the composer when this provider cannot answer right now. */
function updateNotice(key) {
  const notice = find("#connection");
  const { state } = info(key);
  const spent = canSend(key) && outOfUsage(key);
  notice.hidden = state === "checking" || (canSend(key) && !spent);
  if (notice.hidden) return;
  const other = !lockedProvider() && providers.find((item) => item !== key && canSend(item) && !outOfUsage(item));
  notice.querySelector("span").textContent = spent
    ? `${providerName(key)} is out of usage` + (spent.reset ? ` · resets ${spent.reset}` : "")
    : `${providerName(key)} · ${planName(key)}`;
  const button = notice.querySelector("button");
  button.textContent = other ? `Use ${providerName(other)}` : spent ? "View limits" : "Manage account";
  button.onclick = () => {
    if (!other) return openSettings("limits");
    defaultProvider = other;
    Object.assign(draft(), { provider: other, model: null, effort: null, ...savedChoice(other) });
    localStorage.setItem("provider", other);
    updateSend();
    prompt.focus();
  };
}
document.addEventListener("providers-changed", () => {
  updateSend();
  // Model names arrive with the provider status.
  for (const label of document.querySelectorAll("[data-model]")) {
    label.textContent = modelName(currentProvider(), label.dataset.model);
  }
});

function choose(id, match = -1) {
  closeSettings();
  if (narrow.matches) setSidebar(false);
  find(".found")?.classList.remove("found");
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
      const button = node("button", "thread");
      button.type = "button";
      button.title = thread.title + " · " + providerName(thread.provider);
      if (thread.id === active) button.setAttribute("aria-current", "true");
      const title = document.createElement("span");
      title.textContent = thread.title;
      const running = streaming?.id === thread.id;
      const time = node("small", running ? (asking ? "running asks" : "running") : "", running ? (asking ? "Question" : "Working") : timeLabel(thread.updatedAt));
      if (withImage) time.prepend(icon("picture"));
      button.append(logo(thread.provider), title, time);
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

function waiting() {
  const dots = node("div", "waiting", node("i"), node("i"), node("i"));
  dots.setAttribute("aria-label", `Waiting for ${providerName(currentProvider())}`);
  return dots;
}

function duration(milliseconds) {
  const seconds = milliseconds / 1000;
  return seconds < 60 ? `${seconds.toFixed(seconds < 10 ? 1 : 0)}s` : `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s`;
}

function replyDetails(message) {
  const { model, usage } = message;
  const details = node("footer", "message-details", copyButton(() => message.text, "Copy reply"));
  if (model) {
    const label = node("span", "", modelName(currentProvider(), model));
    label.dataset.model = model;
    details.append(label);
  }
  if (usage) {
    if (usage.durationMs) details.append(node("span", "", duration(usage.durationMs)));
    const tokens = node("span", "", `${formatTokens(usage.inputTokens + usage.outputTokens)} tokens`);
    tokens.title = `${usage.inputTokens.toLocaleString()} in (${usage.cachedTokens.toLocaleString()} cached) · ${usage.outputTokens.toLocaleString()} out`;
    details.append(tokens);
    if (usage.costUsd != null) {
      const cost = node("span", "", formatCost(usage.costUsd));
      cost.title = "Estimated at API list prices";
      details.append(cost);
    }
  }
  return details;
}

function bubble(message) {
  const user = message.role === "user";
  const item = node("article", `message ${user ? "user" : "assistant"}`);
  item.setAttribute("aria-label", user ? "You" : providerName(currentProvider()));
  if (message.imageId) {
    const image = node("img");
    image.alt = "Screenshot in conversation";
    image.loading = "lazy";
    // The thread opens at the end before its images have a height.
    image.onload = () => {
      const below = messages.scrollHeight - messages.scrollTop - messages.clientHeight;
      if (below <= image.offsetHeight + 70 && !find(".found")) toBottom();
    };
    item.append(image);
    ask("read_image", { id: message.imageId }).then((source) => { if (image.isConnected) image.src = source; })
      .catch(() => { if (image.isConnected) image.replaceWith(document.createTextNode("Image unavailable")); });
  }
  if (user) {
    if (message.text) item.append(node("div", "message-text", message.text));
  } else {
    if (message.answers?.length) item.append(answeredList(message.answers));
    const idle = message.live && asking;
    item.append(node("div", "message-text markdown", ...(message.text ? markdown(message.text) : idle ? [] : [waiting()])));
    if (!message.live) item.append(replyDetails(message));
  }
  if (message.failed) item.append(node("p", "failed small", "No reply. Send the question again to retry."));
  return item;
}

function toBottom() {
  messages.scrollTop = messages.scrollHeight;
}

const nearBottom = () => messages.scrollHeight - messages.scrollTop - messages.clientHeight < 70;
let drawn = { id: null, items: [] };
// A thread read to its end stays there when the window, the zoom or the composer changes size.
let atEnd = true;
messages.addEventListener("scroll", () => { atEnd = nearBottom(); });
new ResizeObserver(() => { if (atEnd && transcript.children.length) toBottom(); }).observe(messages);

function renderMessages() {
  const conversation = currentThread();
  find("#thread-actions").hidden = !conversation;
  find("#pin").setAttribute("aria-pressed", String(!!conversation?.pinned));
  setLabel(find("#pin"), conversation?.pinned ? "Unpin thread" : "Pin thread");
  const live = active === streaming?.id;
  find("#title").textContent = conversation?.title || "New thread";
  updatePreview();
  const same = drawn.id === active;
  const follow = !same || nearBottom();
  const saved = conversation?.messages || [];
  const reply = { role: "assistant", text: streaming?.text, answers: answered, live: true };
  const had = same ? drawn.items.filter((item) => !item.live).length : Infinity;
  const items = (live ? [...saved, reply] : saved).map((message, index) => {
    // The text of a live reply arrives through drawStream.
    const key = message.live ? JSON.stringify([answered, asking]) : index + JSON.stringify(message);
    const old = same && drawn.items.find((item) => item.key === key);
    if (old) return old;
    const item = { key, live: message.live, node: bubble(message) };
    if (message.live) {
      item.node.id = "stream";
      streaming.shown = streaming.text.length;
    }
    const added = message.live ? same && !drawn.items.some((other) => other.live) : index >= had;
    // A finished reply takes the place of the live one, so only its details are new.
    if (added) (message.live || message.role === "user" ? item.node : item.node.querySelector(".message-details"))?.classList.add("enter");
    return item;
  });
  // Unchanged messages stay in place and keep their pictures, selection and scroll position.
  for (const [index, { node: item }] of items.entries()) {
    if (transcript.children[index] !== item) transcript.insertBefore(item, transcript.children[index] || null);
  }
  while (transcript.children.length > items.length) transcript.lastChild.remove();
  if (!same && canMove()) transcript.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 140, easing: "ease" });
  drawn = { id: active, items };
  if (follow) toBottom();
}

async function refresh() {
  const sequence = ++snapshotSequence;
  const revision = settingsRevision();
  const state = await ask("snapshot");
  if (sequence !== snapshotSequence) return;
  conversations = state.data.conversations;
  asking = state.question;
  answered = state.answered || [];
  // Asc opens a closed window when a reply needs the user.
  if (!opened && asking) active = asking.conversationId;
  opened = true;
  if (conversations.some(thread => thread.id === pending)) pending = crypto.randomUUID();
  if (state.runningThread && streaming?.id !== state.runningThread) {
    streaming = { id: state.runningThread, text: "" };
  } else if (!state.runningThread && !streaming?.sending) {
    streaming = undefined;
  }
  if (revision === settingsRevision()) showSettings(state);
  renderAccounts();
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
    closeSettings();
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
  const { model, effort } = current;
  drafts.set(id, { text: "", image: null, provider: key, model, effort });
  showError();
  streaming = { id, text: "", sending: true };
  updateComposer();
  renderMessages();
  toBottom();

  try {
    await ask("send_message", { conversationId: id, request: { provider: key, text, image, model, effort } });
  } catch (error) {
    await refresh().catch(() => {});
    const saved = conversations.find((entry) => entry.id === id)?.messages.at(-1);
    if (!saved?.failed && !draft(id).text && !draft(id).image) {
      Object.assign(draft(id), { text, image });
    }
    if (active === id) showError(error);
  } finally {
    streaming = undefined;
    refreshProviders([key]);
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
  if (event.key === "Escape" && settingsOpen() && event.target.id !== "shortcut") return closeSettings();
  if (document.querySelector("dialog[open]") || !(apple ? event.metaKey : event.ctrlKey) || event.altKey || event.shiftKey) return;
  switch (event.key.toLowerCase()) {
    case "k": closeSettings(); setSidebar(true); search.focus(); search.select(); break;
    case "n": find("#new").click(); break;
    case ",": settingsOpen() ? closeSettings() : openSettings(); break;
    default: return;
  }
  event.preventDefault();
});
search.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    // Focus moves to the message field, which would receive this key as a new line.
    event.preventDefault();
    find(".thread")?.click();
  }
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
  if (document.querySelector("dialog[open]") || settingsOpen() || event.target === search) return;
  const file = [...(event.clipboardData?.items || [])].find((item) => item.type.startsWith("image/"))?.getAsFile();
  if (file) {
    event.preventDefault();
    void addImage(file);
  }
});

for (const button of ["#capture", "#empty-capture"]) {
  find(button).addEventListener("click", () => ask("begin_capture").catch(showError));
}

let drawing = 0;
let drawnAt = 0;
/** Providers send text in bursts. Each frame shows a part of what waits, so it flows. */
function drawStream() {
  drawing ||= requestAnimationFrame((now) => {
    drawing = 0;
    const target = find("#stream .message-text");
    if (!target || !streaming?.text) return;
    if (now - drawnAt < 30) return drawStream();
    drawnAt = now;
    const waits = streaming.text.length - (streaming.shown || 0);
    streaming.shown = streaming.text.length - (waits > 4 ? Math.floor(waits * .7) : 0);
    const follow = nearBottom();
    // Finished blocks stay, so their text can be selected while the reply grows.
    const next = [...node("div", "", ...markdown(streaming.text.slice(0, streaming.shown))).childNodes];
    let kept = 0;
    while (kept < next.length && target.childNodes[kept]?.isEqualNode(next[kept])) kept++;
    while (target.childNodes.length > kept) target.lastChild.remove();
    target.append(...next.slice(kept));
    if (follow) toBottom();
    if (streaming.shown < streaming.text.length) drawStream();
  });
}

await event.listen("asc:delta", ({ payload }) => {
  if (streaming?.id !== payload.conversationId) return;
  streaming.text += payload.text;
  if (active === payload.conversationId) {
    drawStream();
  }
});
await event.listen("asc:conversations-changed", () => refresh().catch(showError));
await event.listen("asc:capture-ready", () => takeCapture().catch(showError));
await event.listen("asc:capture-error", () => takeError().catch(showError));
refreshProviders();
await Promise.all([refresh(), takeCapture(), takeError()]).catch(showError);
prompt.focus();
