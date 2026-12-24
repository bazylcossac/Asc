import { canMove, setupSidebarResize, slide, syncLook } from "./appearance.js";
import { newChoice, rememberChoice } from "./defaults.js";
import { copyButton, growingMarkdown, markdown } from "./markdown.js";
import { dictating, finishDictation, leaveDictation, setupDictation, toggleDictation } from "./dictation.js";
import { closeMenu, openMenu } from "./menu.js";
import { fit, fold, folded, handOff, hide, overlay, showStatus, useGlass } from "./overlay.js";
import { hidePeek, peekOn } from "./peek.js";
import { renderTriggers, setupPicker } from "./picker.js";
import { canSend, formatCost, formatTokens, icon, info, logo, modelName, node, outOfUsage, planName, providerName, providers, refreshProviders, renderAccounts, setHistoryUsage } from "./providers.js";
import { answeredList, showQuestion } from "./questions.js";
import { closeSettings, openSettings, settingsOpen, settingsRevision, showSettings } from "./settings.js";
import { showSuggestions } from "./suggestions.js";
import { loadImage, renderTimeline, view } from "./timeline.js";
import { noteDraft, setAnswering } from "./updates.js";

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
/** Asc refuses a message with more. */
const MAX_IMAGES = 8;
/** Entries of the list. They have no messages. */
let conversations = [];
/** The messages of the open thread. */
let saved = { id: null, messages: [] };
let usage = {};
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
setupSidebarResize(narrow);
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
    const { provider, model, effort } = conversations.find((thread) => thread.id === id) || newChoice();
    drafts.set(id, { text: "", images: [], provider, model: model || null, effort: effort || null });
  }
  return drafts.get(id);
}

/** An unsent thread follows the defaults until the user picks a model in it. */
function followDefaults() {
  if (!draft(pending).picked && streaming?.id !== pending) Object.assign(draft(pending), newChoice());
}
document.addEventListener("defaults-changed", () => {
  followDefaults();
  updateSend();
});

// Two answers can come in the wrong order, and the older one must not win.
let reads = 0;
let newest = 0;
function keepMessages(read, id, messages) {
  if (read < newest || id !== active) return;
  newest = read;
  saved = { id, messages };
}
function savedMessages() {
  return saved.id === active ? saved.messages : [];
}
/** The open thread exists, but its messages have not been read yet. */
const unread = () => !!currentThread() && saved.id !== active;
async function readThread() {
  const id = active;
  const read = ++reads;
  try {
    keepMessages(read, id, await ask("read_thread", { id }));
  } catch (error) {
    keepMessages(read, id, []);
    if (id === active) showError(error);
  }
}

const lockedProvider = () => currentThread()?.provider || (streaming?.id === active ? draft().provider : null);

setupPicker({
  choice: () => ({ ...draft(), provider: currentProvider() }),
  locked: lockedProvider,
  messages: savedMessages,
  choose({ provider, model, effort }) {
    Object.assign(draft(), { provider, model, effort, picked: true });
    rememberChoice({ provider, model, effort });
    showError();
    updateSend();
    prompt.focus();
  },
});
setHistoryUsage((key) => usage[key] || {});

function showError(error = "") {
  const notice = find("#error");
  notice.textContent = String(error);
  notice.hidden = !error;
}

function picture(source, alt) {
  const image = node("img");
  image.src = source;
  image.alt = alt;
  return image;
}

/** A small picture above the message with a button that takes it out. */
function attached(source, index, all) {
  const remove = node("button", "icon-button", icon("close"));
  remove.type = "button";
  setLabel(remove, "Remove image");
  remove.onclick = () => {
    draft().images = all.filter((_, other) => other !== index);
    updateComposer();
    prompt.focus();
  };
  return node("div", "attached", picture(source, all.length > 1 ? `Attached screenshot ${index + 1}` : "Attached screenshot"), remove);
}

/** The list is replaced and never changed, so the suggestions see when it is a new one. */
function attach(image, id = active) {
  const { images } = draft(id);
  if (images.length >= MAX_IMAGES) return showError(`One message can have up to ${MAX_IMAGES} images.`);
  draft(id).images = [...images, image];
}

function updateComposer() {
  const current = draft();
  prompt.value = current.text;
  find("#attachment").hidden = !current.images.length;
  find("#attachment-images").replaceChildren(...current.images.map(attached));
  updatePreview();
  resizePrompt();
  updateSend();
}

let previewed;
function updatePreview() {
  const fresh = !currentThread() && streaming?.id !== active;
  const { images } = draft();
  const shown = fresh && images.length > 0;
  find("#empty").hidden = !fresh || shown;
  find("#preview").hidden = !shown;
  if (overlay) prompt.placeholder = images.length > 1 ? "Ask about these regions" : images.length ? "Ask about this region" : "Ask anything";
  // The same pictures stay in the page, so they do not blink. The overlay shows only the small ones.
  if (!overlay && previewed !== images) {
    previewed = images;
    find("#preview-images").replaceChildren(...images.map((image) => picture(image, "Unsent screenshot")));
  }
  updateSuggestions();
  find("#move").hidden = !shown || !conversations.length;
  if (shown) {
    const target = find("#target-thread");
    target.replaceChildren(new Option("Add to thread", ""));
    target.options[0].disabled = true;
    for (const thread of conversations) {
      const option = new Option(thread.title + " · " + providerName(thread.provider), thread.id);
      const saved = drafts.get(thread.id);
      option.disabled = !!(saved?.images.length || saved?.text);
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

/** Only an unsent screenshot in a new thread gets suggestions. */
function updateSuggestions() {
  const { images, text } = draft();
  const fresh = !currentThread() && streaming?.id !== active;
  showSuggestions(fresh && !text ? images : [], currentProvider(), (question) => {
    leaveDictation();
    draft().text = question;
    updateComposer();
    prompt.focus();
    // A complete question needs no second click over other apps.
    if (overlay && !question.endsWith(" ")) find("#composer").requestSubmit();
  });
}

function resizePrompt() {
  prompt.style.height = "auto";
  prompt.style.height = Math.min(120, prompt.scrollHeight) + "px";
}

// Resizing the sidebar can wrap a draft onto more or fewer lines.
let promptWidth = 0;
new ResizeObserver(([entry]) => {
  const { width } = entry.contentRect;
  if (width && width !== promptWidth) resizePrompt();
  promptWidth = width;
}).observe(prompt);

/** Asc checks the account again before it sends, so a question need not wait for the status. */
const ready = (key) => canSend(key) || info(key).state === "checking";

function updateSend() {
  const key = currentProvider();
  const running = conversations.find((thread) => thread.id === streaming?.id);
  setAnswering(!!streaming);
  noteDraft([...drafts.values()].some(({ text, images }) => text.trim() || images.length));
  showStatus({ running: !!streaming, asking: !!asking, name: providerName(running?.provider || key), title: currentThread()?.title || "New thread" });
  renderTriggers();
  updateNotice(key);
  find("#send").disabled = !!streaming || !ready(key) || (!draft().text.trim() && !draft().images.length);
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
  button.textContent = other ? `Use ${providerName(other)}` : spent ? "View limits" : state === "missing" ? `Install ${providerName(key)}` : "Manage account";
  button.onclick = () => {
    if (!other) return openSettings(spent ? "limits" : "providers");
    Object.assign(draft(), newChoice(other), { picked: true });
    localStorage.setItem("provider", other);
    updateSend();
    prompt.focus();
  };
}
document.addEventListener("providers-changed", () => {
  updateSend();
  updateSuggestions();
  // Model names arrive with the provider status.
  for (const label of document.querySelectorAll("[data-model]")) {
    label.textContent = modelName(currentProvider(), label.dataset.model);
  }
});

function choose(id, match = -1) {
  closeSettings();
  if (id !== active) leaveDictation();
  if (narrow.matches) setSidebar(false);
  find(".found")?.classList.remove("found");
  active = id;
  if (id === pending) followDefaults();
  if (active !== streaming?.id) showError();
  renderThreads();
  const show = () => {
    renderMessages();
    if (match < 0) return;
    const item = transcript.children[match];
    item?.classList.add("found");
    item?.scrollIntoView({ block: "center" });
  };
  if (!unread()) show();
  else {
    // The last thread stays in sight for the few milliseconds this takes.
    void readThread().then(() => {
      if (active !== id || unread()) return;
      show();
      renderTriggers();
    });
  }
  updateComposer();
  prompt.focus();
}

// Making a formatter takes longer than using it, and the list needs one for each row.
const formatters = new Map();
function formatTime(time, options) {
  const key = Object.keys(options).join();
  if (!formatters.has(key)) formatters.set(key, new Intl.DateTimeFormat(undefined, options));
  return formatters.get(key).format(time);
}

function timeLabel(seconds) {
  if (!seconds) return "";
  const time = new Date(seconds * 1000);
  const today = time.toDateString() === new Date().toDateString();
  return formatTime(time, today ? { hour: "2-digit", minute: "2-digit" } : { month: "short", day: "numeric" });
}

/** How many midnights ago the thread was last used. Old threads without a time count as older. */
function daysAgo(seconds) {
  if (!seconds) return Infinity;
  const midnight = (time) => new Date(time).setHours(0, 0, 0, 0);
  // A day of a clock change is an hour shorter or longer.
  return Math.max(0, Math.round((midnight(Date.now()) - midnight(seconds * 1000)) / 86_400_000));
}
const groups = [
  ["Today", (days) => days === 0],
  ["Yesterday", (days) => days === 1],
  ["Last 7 days", (days) => days < 7],
  ["Older", () => true],
];

const SNOOZES = [[3, "3 hours"], [6, "6 hours"], [12, "12 hours"], [24, "24 hours"], [168, "7 days"]];
const now = () => Date.now() / 1000;
const asleep = (thread) => thread.snoozedUntil > now();
/** A thread that came back from a snooze counts as used at that moment, so it returns to the top. */
const usedAt = (thread) => Math.max(thread.updatedAt || 0, asleep(thread) ? 0 : thread.snoozedUntil || 0);

/** The hour, with the day when it is not today. */
function returnLabel(seconds) {
  const time = new Date(seconds * 1000);
  const today = time.toDateString() === new Date().toDateString();
  return formatTime(time, { ...(today ? {} : { weekday: "short" }), hour: "2-digit", minute: "2-digit" });
}

function threadMenu(event, thread) {
  // A reply in progress belongs to a thread that has to stay in sight.
  const running = streaming?.id === thread.id;
  const focusRow = () => find(`.thread[data-id="${thread.id}"]`)?.focus();
  openMenu(event, event.currentTarget, [
    { icon: "pin", label: thread.pinned ? "Unpin" : "Pin", run: () => editThread({ pinned: !thread.pinned }, thread.id) },
    { icon: "rename", label: "Rename…", run: () => renameThread(thread) },
    ...(asleep(thread) ? [{ icon: "up", label: "Wake now", run: () => editThread({ snoozeHours: 0 }, thread.id) }] : []),
    {
      icon: "snooze",
      label: "Snooze",
      disabled: running,
      items: SNOOZES.map(([hours, label]) => ({
        label,
        note: returnLabel(now() + hours * 3600),
        run: () => editThread({ snoozeHours: hours }, thread.id),
      })),
    },
    "line",
    { icon: "delete", label: "Delete…", danger: true, disabled: running, run: () => confirmDelete(thread) },
  ], focusRow);
}

function threadRow(thread, hit) {
  const button = node("button", "thread");
  button.type = "button";
  button.dataset.id = thread.id;
  // The desktop window shows a card instead of a tooltip.
  if (overlay) button.title = thread.title + " · " + providerName(thread.provider);
  if (thread.id === active) button.setAttribute("aria-current", "true");
  const title = document.createElement("span");
  title.textContent = thread.title;
  const running = streaming?.id === thread.id;
  const time = node("small", running ? (asking ? "running asks" : "running") : "", running ? (asking ? "Question" : "Working") : asleep(thread) ? returnLabel(thread.snoozedUntil) : timeLabel(usedAt(thread)));
  if (thread.snoozedUntil && !running) {
    time.prepend(icon("snooze"));
    time.classList.toggle("returned", !asleep(thread));
    time.title = asleep(thread) ? "Snoozed until " + returnLabel(thread.snoozedUntil) : "Back from a snooze";
  }
  if (thread.imageCount) time.prepend(icon("picture"));
  button.append(logo(thread.provider), title, time);
  if (hit) button.append(node("small", "", hit.snippet));
  button.addEventListener("click", () => choose(thread.id, hit?.index));

  const pin = node("button", "icon-button thread-pin", icon("pin"));
  pin.type = "button";
  pin.dataset.thread = thread.id;
  setLabel(pin, thread.pinned ? "Unpin thread" : "Pin thread");
  pin.setAttribute("aria-pressed", String(thread.pinned));
  pin.onclick = async (event) => {
    await editThread({ pinned: !thread.pinned }, thread.id);
    // The list was drawn again. A click with the keyboard continues from the same thread.
    if (!event.detail) find(`.thread-pin[data-thread="${thread.id}"]`)?.focus();
  };
  const row = node("div", "thread-row", button, pin);
  row.addEventListener("contextmenu", (event) => threadMenu(event, thread));
  // Windows opens the menu for this shortcut on its own.
  if (apple) row.addEventListener("keydown", (event) => { if (event.shiftKey && event.key === "F10") threadMenu(event, thread); });
  peekOn(row, thread);
  return row;
}

let showSnoozed = false;
let wakeTimer;
/** Timers stop while the computer sleeps, so a snooze is checked at least every minute. */
function waitForSnoozed() {
  clearTimeout(wakeTimer);
  const next = Math.min(...conversations.filter(asleep).map((thread) => thread.snoozedUntil));
  if (next === Infinity) return;
  wakeTimer = setTimeout(() => next <= now() ? renderThreads() : waitForSnoozed(), Math.min(60_000, Math.max(0, next - now()) * 1000 + 50));
}

function snoozedHeading(count, open) {
  const button = node("button", "group-label", `Snoozed (${count})`, icon("next"));
  button.type = "button";
  button.setAttribute("aria-expanded", String(open));
  button.onclick = (event) => {
    showSnoozed = !open;
    renderThreads();
    if (!event.detail) find("button.group-label")?.focus();
  };
  return button;
}

/** What the last search found in messages. The pages have only the titles. */
let found = { query: "", hits: new Map() };
let searches = 0;
let searching;
async function findThreads(query) {
  const turn = ++searches;
  const hits = await ask("search_threads", { query }).catch((error) => {
    showError(error);
    return [];
  });
  if (turn !== searches) return;
  found = { query, hits: new Map(hits.map((hit) => [hit.id, hit])) };
  renderThreads();
}

/** Rows that did not change are used again. */
let rows = new Map();
const MORE_ROWS = 200;
let limit = MORE_ROWS;

function moreRows(hidden) {
  const button = node("button", "option-more", `Show more (${hidden})`);
  button.type = "button";
  button.onclick = () => {
    limit += MORE_ROWS;
    renderThreads();
  };
  return button;
}

function renderThreads() {
  const query = search.value.trim().toLocaleLowerCase();
  // The list stays as it is until the messages have been searched.
  if (query && found.query !== query) return void (searching = findThreads(query));
  const nav = find("#threads");
  const today = new Date().toDateString();
  const next = new Map();
  const row = (thread, hit) => {
    const running = streaming?.id === thread.id && (asking ? "asks" : "runs");
    const key = JSON.stringify([thread, hit, thread.id === active, running, asleep(thread), today]);
    const old = rows.get(thread.id);
    const item = old?.key === key ? old : { key, node: threadRow(thread, hit) };
    next.set(thread.id, item);
    return item.node;
  };
  const listed = new Map(["Pinned", ...groups.map(([label]) => label)].map((label) => [label, []]));
  let count = 0;
  const snoozed = [];
  for (const thread of [...conversations].sort((a, b) => usedAt(b) - usedAt(a))) {
    if (imagesOnly && !thread.imageCount) continue;
    const hit = query ? found.hits.get(thread.id) : undefined;
    if (!hit && !thread.title.toLocaleLowerCase().includes(query)) continue;
    count++;
    if (asleep(thread)) {
      snoozed.push([thread, hit]);
      continue;
    }
    const days = daysAgo(usedAt(thread));
    const label = thread.pinned ? "Pinned" : groups.find(([, fits]) => fits(days))[0];
    listed.get(label).push([thread, hit]);
  }
  // The row under the card is about to be replaced.
  hidePeek();
  let room = limit;
  const items = [...listed].flatMap(([label, threads]) => {
    const shown = threads.slice(0, room);
    room -= shown.length;
    return shown.length ? [node("div", "group-label", label), ...shown.map(([thread, hit]) => row(thread, hit))] : [];
  });
  const hidden = count - snoozed.length - (limit - room);
  if (hidden) items.push(moreRows(hidden));
  // A search shows what it found, also among the snoozed threads.
  const open = showSnoozed || !!query;
  if (snoozed.length) items.push(snoozedHeading(snoozed.length, open), ...(open ? snoozed.map(([thread, hit]) => row(thread, hit)) : []));
  rows = next;
  // Moving a row takes the focus away from it, so only the changed ones move.
  const stays = new Set(items);
  for (const child of [...nav.children]) if (!stays.has(child)) child.remove();
  for (const [index, item] of items.entries()) {
    if (nav.children[index] !== item) nav.insertBefore(item, nav.children[index] || null);
  }
  waitForSnoozed();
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

async function editThread(change, id = active) {
  try {
    await ask("edit_thread", { id, ...change });
    await refresh();
  } catch (error) {
    showError(error);
  }
}
find("#pin").onclick = () => editThread({ pinned: !currentThread().pinned });
const renameDialog = find("#rename-dialog");
let renamed;
function renameThread(thread) {
  renamed = thread.id;
  find("#thread-name").value = thread.title;
  renameDialog.showModal();
  find("#thread-name").select();
}
find("#rename").onclick = () => renameThread(currentThread());
find("#dismiss-name").onclick = () => renameDialog.close();
find("#rename-form").onsubmit = (event) => {
  event.preventDefault();
  const title = find("#thread-name").value.trim();
  if (!title) return;
  renameDialog.close();
  void editThread({ title }, renamed);
};

const deleteDialog = find("#delete-dialog");
function confirmDelete(thread) {
  const shots = thread.imageCount;
  const what = shots ? ` and its ${shots === 1 ? "screenshot" : shots + " screenshots"}` : "";
  find("#delete-note").textContent = `“${thread.title}”${what} will be removed from this computer. You cannot undo this.`;
  find("#delete-thread").onclick = async () => {
    deleteDialog.close();
    try {
      await ask("delete_thread", { id: thread.id });
    } catch (error) {
      showError(error);
    }
    await refresh().catch(showError);
  };
  deleteDialog.showModal();
}
find("#keep-thread").onclick = () => deleteDialog.close();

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
  const pictures = message.imageIds?.map((id) => {
    const image = node("img");
    image.alt = "Screenshot in conversation";
    image.loading = "lazy";
    if (!overlay) {
      image.title = "View full size";
      image.onclick = () => view(id);
    }
    loadImage(id).then((source) => { if (image.isConnected) image.src = source; })
      .catch(() => { if (image.isConnected) image.replaceWith(document.createTextNode("Image unavailable")); });
    return image;
  });
  if (pictures?.length) item.append(node("div", "message-images", ...pictures));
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
  atEnd = true;
}

const nearBottom = () => messages.scrollHeight - messages.scrollTop - messages.clientHeight < 70;
let drawn = { id: null, items: [] };
// A thread read to its end stays there when the window, the zoom or the composer changes size.
let atEnd = true;
let lastTop = 0;
messages.addEventListener("scroll", () => {
  // A picture that just loaded also leaves room below, but only the user moves up.
  if (nearBottom()) atEnd = true;
  else if (messages.scrollTop < lastTop) atEnd = false;
  lastTop = messages.scrollTop;
});
// The thread also opens before its pictures have a height.
const keepEnd = new ResizeObserver(() => { if (atEnd && transcript.children.length && !find(".found")) toBottom(); });
keepEnd.observe(messages);
keepEnd.observe(transcript);

function renderMessages() {
  if (unread()) return;
  const conversation = currentThread();
  find("#thread-actions").hidden = !conversation;
  find("#pin").setAttribute("aria-pressed", String(!!conversation?.pinned));
  setLabel(find("#pin"), conversation?.pinned ? "Unpin thread" : "Pin thread");
  const live = active === streaming?.id;
  find("#title").textContent = conversation?.title || "New thread";
  updatePreview();
  const same = drawn.id === active;
  const follow = !same || nearBottom();
  const stored = savedMessages();
  const reply = { role: "assistant", text: streaming?.text, answers: answered, live: true };
  const had = same ? drawn.items.filter((item) => !item.live).length : Infinity;
  const items = (live ? [...stored, reply] : stored).map((message, index) => {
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
  renderTimeline(active, stored);
}

let known = [];
const currentIds = () => new Set(conversations.map(({ id }) => id));
async function refresh() {
  const sequence = ++snapshotSequence;
  const revision = settingsRevision();
  const thread = active;
  const read = ++reads;
  const state = await ask("snapshot", { thread });
  if (sequence !== snapshotSequence) return;
  conversations = state.data.conversations;
  usage = state.data.usage;
  // The messages may have changed with the threads.
  found = { query: "", hits: new Map() };
  keepMessages(read, thread, state.messages || []);
  asking = state.question;
  answered = state.answered || [];
  // Asc opens a closed window when a reply needs the user.
  if (!opened && asking) active = asking.conversationId;
  if (overlay && asking?.conversationId === active) fold(false);
  opened = true;
  if (conversations.some(thread => thread.id === pending)) pending = crypto.randomUUID();
  // The open thread can be deleted here or in the other window.
  const deleted = known.filter((id) => !currentIds().has(id));
  known = [...currentIds()];
  for (const id of deleted) drafts.delete(id);
  const closed = deleted.includes(active);
  if (closed) {
    leaveDictation();
    active = pending;
  }
  if (state.runningThread && streaming?.id !== state.runningThread) {
    streaming = { id: state.runningThread, text: state.runningText };
  } else if (!state.runningThread && !streaming?.sending) {
    streaming = undefined;
  }
  // Another thread was opened in the meantime.
  if (unread()) {
    await readThread();
    if (sequence !== snapshotSequence) return;
  }
  useGlass(state.glass);
  find("#dictate").hidden = !state.canDictate;
  if (revision === settingsRevision()) showSettings(state);
  renderAccounts();
  updateSend();
  renderThreads();
  renderMessages();
  if (closed) updateComposer();
  if (state.notice) showError(state.notice);
  // An answered question takes its field away, and the next text belongs in the message.
  if (overlay && document.activeElement === document.body) prompt.focus();
}

async function addImage(file) {
  if (!["image/png", "image/jpeg"].includes(file.type) || file.size > 12 * 1024 * 1024) {
    showError("Choose a PNG or JPEG under 12 MiB.");
    return;
  }
  const target = active;
  const reader = new FileReader();
  reader.onload = () => {
    if (target === active) showError();
    attach(reader.result, target);
    if (target !== active) return updateSend();
    updateComposer();
    prompt.focus();
  };
  reader.onerror = () => showError("Asc could not open this image.");
  reader.readAsDataURL(file);
}

async function takeCapture() {
  const capture = await ask("take_capture");
  const requested = overlay && await ask("overlay_requested");
  if (capture) {
    closeMenu();
    for (const modal of document.querySelectorAll("dialog[open]")) modal.close();
    closeSettings();
    if (!capture.add) {
      choose(pending);
      draft().images = [];
    }
    showError();
    attach(capture.image);
    updateComposer();
    prompt.focus();
  }
  if (requested) {
    if (!capture && asking) choose(asking.conversationId);
    syncLook();
    useGlass();
    fold(false);
    setSidebar(false);
    fit(true);
    prompt.focus();
  }
}

/** Shows what the overlay passed on. */
async function takeHandoff() {
  const handoff = await ask("take_handoff");
  if (!handoff) return;
  if (handoff.settings) return openSettings(handoff.settings);
  await refresh();
  const id = conversations.some((thread) => thread.id === handoff.id) ? handoff.id : pending;
  if (handoff.draft.text || handoff.draft.images.length) drafts.set(id, { ...handoff.draft, picked: true });
  choose(id);
}

function takeError() {
  return ask("take_capture_error").then((error) => {
    if (!error) return;
    fold(false);
    showError(error);
  });
}

async function send(event) {
  event.preventDefault();
  if (dictating() && !streaming) {
    const target = active;
    await finishDictation();
    if (active !== target) return;
  }
  const current = draft();
  if (streaming || !ready(currentProvider()) || (!current.text.trim() && !current.images.length)) return;
  const id = active;
  const { text, images } = current;
  const key = currentProvider();
  const { model, effort, picked } = current;
  drafts.set(id, { text: "", images: [], provider: key, model, effort, picked });
  showError();
  streaming = { id, text: "", sending: true };
  updateComposer();
  renderMessages();
  toBottom();

  try {
    await ask("send_message", { conversationId: id, request: { provider: key, text, images, model, effort } });
  } catch (error) {
    await refresh().catch(() => {});
    const kept = conversations.find((entry) => entry.id === id)?.failed;
    if (!kept && !draft(id).text && !draft(id).images.length) {
      Object.assign(draft(id), { text, images });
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
  if (overlay && event.key === "Escape" && !event.isComposing) {
    if (document.querySelector("[popover]:popover-open, dialog[open]")) return;
    if (!shell.classList.contains("collapsed")) return setSidebar(false);
    // A reply to this window stays in sight as a small bar.
    return streaming?.sending && !folded() ? fold(true) : void hide();
  }
  if (event.key === "Escape" && settingsOpen() && event.target.id !== "shortcut") return closeSettings();
  if (document.querySelector("dialog[open]") || !(apple ? event.metaKey : event.ctrlKey) || event.altKey || event.shiftKey) return;
  switch (event.key.toLowerCase()) {
    case "k": closeSettings(); setSidebar(true); search.focus(); search.select(); break;
    case "d": if (find("#dictate").hidden || !prompt.offsetParent) return; toggleDictation(); break;
    case "n": find("#new").click(); break;
    case "w": if (!overlay) return; void hide(); break;
    case ",": settingsOpen() ? closeSettings() : openSettings(); break;
    default: return;
  }
  event.preventDefault();
});
search.addEventListener("keydown", (event) => {
  if (event.key === "Enter") {
    // Focus moves to the message field, which would receive this key as a new line.
    event.preventDefault();
    // The list may still wait for the last letters.
    void Promise.resolve(searching).then(() => find(".thread")?.click());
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
search.addEventListener("input", () => {
  limit = MORE_ROWS;
  renderThreads();
});
prompt.addEventListener("input", () => {
  draft().text = prompt.value;
  updateSuggestions();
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

if (overlay) {
  find("#show-sidebar use").setAttribute("href", "#i-thread");
  setLabel(find("#show-sidebar"), "Threads");
  find("#overlay-new").onclick = () => find("#new").click();
  find("#fold").onclick = () => fold(true);
  find("#unfold").onclick = () => {
    fold(false);
    prompt.focus();
  };
  for (const button of document.querySelectorAll("[data-hide]")) button.onclick = () => hide().catch(showError);
  find("#open-app").onclick = async () => {
    leaveDictation();
    try {
      await handOff({ id: active, draft: draft() });
      drafts.delete(active);
      choose(pending);
    } catch (error) {
      showError(error);
    }
  };
  find("#recapture").onclick = () => ask("begin_capture").catch(showError);
}

let drawing = 0;
let drawnAt = 0;
let growing = {};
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
    if (growing.target !== target) growing = { target, draw: growingMarkdown(target) };
    growing.draw(streaming.text.slice(0, streaming.shown));
    if (follow) toBottom();
    if (streaming.shown < streaming.text.length) drawStream();
  });
}

await setupDictation(showError);
await event.listen("asc:delta", ({ payload }) => {
  if (streaming?.id !== payload.conversationId) return;
  streaming.text += payload.text;
  if (active === payload.conversationId) {
    drawStream();
  }
});
await event.listen("asc:conversations-changed", () => refresh().catch(showError));
await event.listen("asc:capture-ready", () => takeCapture().catch(showError));
if (!overlay) await event.listen("asc:handoff", () => takeHandoff().catch(showError));
await event.listen("asc:capture-error", () => takeError().catch(showError));
refreshProviders();
await refresh().catch(showError);
await Promise.all([takeCapture(), takeError(), overlay || takeHandoff()]).catch(showError);
prompt.focus();
