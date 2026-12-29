import "./translate.js";
import { autoNotice, newAccess, renderAccess, setupAccess } from "./access.js";
import { canMove, setupSidebarResize, slide, syncLook } from "./appearance.js";
import { showBackdrop } from "./backdrop.js";
import { newChoice, pickHolds, rememberChoice, threadChoice } from "./defaults.js";
import { explains, limitOf, renderLimit, resetItem, setupLimits, takeLimits } from "./limits.js";
import { copyButton, growingMarkdown, markdown } from "./markdown.js";
import { dictating, finishDictation, leaveDictation, setupDictation, toggleDictation } from "./dictation.js";
import { editorOf, isEditing, questionActions, reopen, setupEditing, stopEditing, updateEditor } from "./edit.js";
import { setupFollowup, updateFollowup } from "./followup.js";
import { language, locale, t, told } from "./i18n.js";
import { setupFolders } from "./thread-folders.js";
import { updateList } from "./thread-list.js";
import { closeMenu, openMenu } from "./menu.js";
import { adding, addFiles, canAttach, discardFiles, draftChips, fileList, setupFiles, takeAccess } from "./files.js";
import { draftFor, emptyDraft, folderLabels, groupState, removeGroup, shownGroups, startOf } from "./folders.js";
import { renderGit, setupGit } from "./git.js";
import { fit, fold, folded, handOff, hide, overlay, showStatus, useGlass } from "./overlay.js";
import { coverOf, hidePeek, peekOn } from "./peek.js";
import { renderTriggers, setupPicker } from "./picker.js";
import { canSend, formatCost, formatTokens, icon, info, logo, modelName, node, outOfUsage, planName, providerName, providers, refreshProviders, renderAccounts, setHistoryUsage } from "./providers.js";
import { answeredList, showQuestion } from "./questions.js";
import { canQueue, queueOf, renderQueue, setupQueue, startingMessage, takeQueues } from "./queue.js";
import { readButton, setupReading, stopReading } from "./reading.js";
import { takeReplies, withEdit } from "./replies.js";
import { askAside, hasSide, setupSide, toggleSide, updateSide } from "./side.js";
import { stepList } from "./steps.js";
import "./custom-themes.js";
import "./gallery.js";
import { closeSettings, openSettings, settingsOpen, settingsRevision, showSettings } from "./settings.js";
import { joinMessages, setupReply, splitQuote, withQuote } from "./quote.js";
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
/** What this page had before it loaded again in another language. */
const kept = JSON.parse(sessionStorage.getItem("kept") || "null");
sessionStorage.removeItem("kept");
const drafts = new Map(kept?.drafts);
let pending = kept?.pending || crypto.randomUUID();
let active = kept?.active || pending;
/** Questions that never became a thread while the user was already writing another one. */
const unsent = [];
const renewPending = () => { pending = unsent.pop() || crypto.randomUUID(); };
let imagesOnly = false;
/** Asc refuses a message with more. */
const MAX_IMAGES = 8;
/** Entries of the list. They have no messages. */
let conversations = [];
/** The messages of the open thread. */
let saved = { id: null, messages: [] };
let usage = {};
/**
 * The replies in progress by thread. Threads answer side by side, and each has one at a time.
 * `sending` marks those that this page asked for.
 */
const replies = new Map();
/** Threads where this page sent something, also when it still waits in the queue. */
const asked = new Set();
/** Asc from before this can only stop its single reply. */
let single = false;
let opened = false;
/** Threads that start here can work on the computer. In the browser they cannot. */
let canAct = false;
let snapshotSequence = 0;
const apple = navigator.platform.startsWith("Mac");

const shell = find(".shell");
const currentThread = () => conversations.find(({ id }) => id === active);
const reply = (id = active) => replies.get(id);
/** Nothing earlier in the open thread can change now. */
const isBusy = () => !!reply() || !!queueOf(active)?.messages.length;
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
  setLabel(find("#maximize"), maximized ? t("Restore") : t("Maximize"));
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

function choiceOf(id) {
  const thread = conversations.find((entry) => entry.id === id);
  return thread ? threadChoice(thread) : newChoice();
}

function draft(id = active) {
  if (!drafts.has(id)) drafts.set(id, emptyDraft(choiceOf(id)));
  return drafts.get(id);
}

/** Forgets a draft that will never be sent. One that moves elsewhere keeps its files. */
function dropDraft(id) {
  if (drafts.has(id)) discardFiles(drafts.get(id));
  drafts.delete(id);
}

/** A thread follows the defaults until the user picks a model in it. */
function followDefaults(id) {
  if (!pickHolds(draft(id)) && !reply(id)) Object.assign(draft(id), choiceOf(id));
}
document.addEventListener("defaults-changed", () => {
  followDefaults(pending);
  followDefaults(active);
  updateSend();
  if (rows.size) renderThreads();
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
  return saved.id === active ? withEdit(saved.messages, reply()?.edit) : [];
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

const lockedProvider = () => currentThread()?.provider || (reply() ? draft().provider : null);

setupPicker({
  choice: () => ({ ...draft(), provider: currentProvider() }),
  locked: lockedProvider,
  messages: savedMessages,
  choose({ provider, model, effort }) {
    Object.assign(draft(), { provider, model, effort, picked: Date.now() });
    rememberChoice({ provider, model, effort });
    showError();
    updateSend();
    prompt.focus();
  },
});
/** A thread keeps the access that it started with. A new one starts with the last pick. */
const accessOf = () => currentThread()?.access || (canAct ? draft().access || newAccess() : "chat");
setupAccess({
  state: () => ({ access: accessOf(), locked: !!currentThread() || !!reply(), available: canAct }),
  choose(access) {
    draft().access = access;
    updateSend();
    prompt.focus();
  },
});
setHistoryUsage((key) => usage[key] || {});

/** The folder of a new thread that has not begun. A thread that only chats has none. */
const newFolder = () => !currentThread() && accessOf() !== "chat" && draft().project;

/** The same provider, model and access as in the open thread, in a folder that a button chose. */
function startWith(project) {
  const { provider, access } = currentThread();
  const { model, effort } = draft();
  return { provider, model, effort, access, project };
}

/**
 * Opens a new thread that begins in a folder. It never uses `pending`, so "New thread", a capture
 * and the quick chat stay without one.
 */
function startIn(start) {
  const isUnsent = (id) => !reply(id) && !conversations.some((thread) => thread.id === id);
  const id = draftFor(drafts, start.project, isUnsent) || crypto.randomUUID();
  if (!drafts.has(id)) drafts.set(id, emptyDraft({ ...start, picked: Date.now() }));
  choose(id);
}

setupGit({
  state: () => ({ thread: currentThread(), draft: newFolder(), running: !!reply() }),
  start: (project) => startIn(startWith(project)),
  beside: (project) => ask("open_beside", { start: startWith(project) }).catch(showError),
  error: showError,
});

function showError(error = "") {
  const notice = find("#error");
  notice.textContent = told(error);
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
  setLabel(remove, t("Remove image"));
  remove.onclick = () => {
    draft().images = all.filter((_, other) => other !== index);
    updateComposer();
    prompt.focus();
  };
  return node("div", "attached", picture(source, t("Attached screenshot") + (all.length > 1 ? ` ${index + 1}` : "")), remove);
}

/** The list is replaced and never changed, so the suggestions see when it is a new one. */
function attach(image, id = active) {
  const { images } = draft(id);
  if (images.length >= MAX_IMAGES) return showError(t("One message can have up to {count} images.", { count: MAX_IMAGES }));
  draft(id).images = [...images, image];
}

/** The part of an answer that the next message replies to. */
function setQuote(quote) {
  draft().quote = quote;
  updateQuote();
  prompt.focus();
}
function updateQuote() {
  const { quote = "" } = draft();
  find("#quote").hidden = !quote;
  find("#quote blockquote").textContent = quote;
}
find("#quote button").onclick = () => setQuote("");
setupReply(messages, setQuote, hasSide ? askAside : undefined);
setupSide(() => {
  const { model, effort } = draft();
  const provider = currentProvider();
  return { id: currentThread()?.id, provider, model, effort, ready: ready(provider), running: !!reply() };
});
setupQueue({
  draft,
  provider: currentProvider,
  limits: { text: prompt.maxLength, images: MAX_IMAGES },
  changed(id) {
    if (id !== active) return;
    leaveDictation();
    showError();
    updateComposer();
    prompt.focus();
  },
  resumed(id) {
    asked.add(id);
    showError();
  },
  focus: () => prompt.focus(),
  error: showError,
});

setupEditing({
  send: askAgain,
  changed() {
    updateSend();
    renderMessages();
  },
});

/** What the editor of a question has to know about the open thread. */
const updateEditing = () => updateEditor(active, (index) => ({
  busy: isBusy(),
  ready: ready(currentProvider()),
  later: savedMessages().slice(index + 1),
  acts: accessOf() !== "chat",
}));

setupFollowup({
  thread: () => active,
  provider: currentProvider,
  answering: () => !!reply(),
  empty() {
    const { text, images, files, quote } = draft();
    return !text && !images.length && !files.length && !quote;
  },
  accept(text) {
    draft().text = text;
    updateComposer();
    prompt.focus();
  },
});

setupFiles({
  active: () => active,
  draft,
  open: choose,
  image(image, id) {
    if (draft(id).images.length >= MAX_IMAGES) return t("One message can have up to {count} images.", { count: MAX_IMAGES });
    attach(image, id);
  },
  changed(id) {
    if (id !== active) return updateSend();
    updateComposer();
    prompt.focus();
  },
});

setupLimits({
  asked(id) {
    asked.add(id);
    showError();
  },
  redraw: () => renderMessages(),
  error: showError,
});

function updateComposer() {
  const current = draft();
  prompt.value = current.text;
  updateQuote();
  const chips = draftChips(active);
  find("#attachment").hidden = !current.images.length && !chips.length;
  find("#attachment-images").replaceChildren(...current.images.map(attached), ...chips);
  updatePreview();
  resizePrompt();
  updateSend();
}

let previewed;
function updatePreview() {
  const fresh = !currentThread() && !reply();
  const { images, files } = draft();
  const shown = fresh && images.length > 0;
  find("#empty").hidden = !fresh || shown;
  find("#preview").hidden = !shown;
  showBackdrop(!overlay && fresh && !shown);
  if (overlay) prompt.placeholder = images.length > 1 ? t("Ask about these regions") : images.length ? t("Ask about this region") : t("Ask anything");
  // The same pictures stay in the page, so they do not blink. The overlay shows only the small ones.
  if (!overlay && previewed !== images) {
    previewed = images;
    find("#preview-images").replaceChildren(...images.map((image) => picture(image, t("Unsent screenshot"))));
  }
  updateSuggestions();
  const movable = shown || (fresh && files.length > 0 && !adding(active));
  find("#move").hidden = !movable || !conversations.length;
  if (movable) {
    const target = find("#target-thread");
    target.replaceChildren(new Option(t("Add to thread"), ""));
    target.options[0].disabled = true;
    for (const thread of conversations) {
      const option = new Option(thread.title, thread.id);
      option.dataset.icon = thread.provider;
      const saved = drafts.get(thread.id);
      option.disabled = !!(saved?.images.length || saved?.files.length || saved?.text);
      target.add(option);
    }
  }
}

find("#target-thread").onchange = (event) => {
  const thread = conversations.find(item => String(item.id) === event.target.value);
  if (!thread) return;
  drafts.set(thread.id, { ...draft(), ...threadChoice(thread), picked: undefined, project: undefined });
  drafts.delete(active);
  choose(thread.id);
};

/** Only an unsent screenshot in a new thread gets suggestions. */
function updateSuggestions() {
  const { images, text } = draft();
  const fresh = !currentThread() && !reply();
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
  const here = reply();
  setAnswering(replies.size > 0);
  noteDraft([...drafts.values()].some(({ text, images, files }) => text.trim() || images.length || files.length) || isEditing());
  showStatus({ running: !!here, asking: !!here?.question, name: providerName(key), title: currentThread()?.title || t("New thread") });
  renderTriggers();
  renderAccess();
  updateNotice(key);
  updateAsking();
  const send = find("#send");
  send.hidden = !!here && !canQueue();
  send.disabled = send.hidden || !ready(key) || adding(active) || (!draft().text.trim() && !draft().images.length && !draft().files.length);
  setLabel(send, here ? t("Add to queue") : t("Send"));
  send.title = here ? t("Add to queue (Enter)") : t("Send (Enter)");
  find("#cancel").hidden = !here;
  find("#composer").hidden = !!here?.question;
  showQuestion(here?.question, {
    answer: (id, answers) => ask("answer_question", { id, answers }),
    stop: stopReply,
    folder: (id) => ask("pick_folder", { id }),
  });
  updateFollowup();
  updateEditing();
  updateSide();
  renderGit();
}

function stopReply() {
  ask("cancel_message", single ? undefined : { conversationId: active }).catch(showError);
}

/** Replies that wait for the user in this window. A card shows only what was asked from it. */
const askedHere = () => [...replies.values()].filter(({ id, question }) => question && (asked.has(id) || !overlay));

function updateAsking() {
  const other = conversations.find(({ id }) => id !== active && askedHere().some((live) => live.id === id));
  const notice = find("#asking");
  notice.hidden = !other;
  if (!other) return;
  notice.querySelector("span").textContent = t("“{title}” is waiting for your answer", { title: other.title });
  notice.querySelector("button").onclick = () => choose(other.id);
}

/** One line above the composer when this provider cannot answer right now. */
function updateNotice(key) {
  const notice = find("#connection");
  const { state } = info(key);
  const spent = canSend(key) && outOfUsage(key);
  notice.hidden = state === "checking" || (canSend(key) && (!spent || (!reply() && !!limitOf(active))));
  if (notice.hidden) return;
  const other = !lockedProvider() && providers.find((item) => item !== key && canSend(item) && !outOfUsage(item));
  notice.querySelector("span").textContent = spent
    ? t("{provider} is out of usage", { provider: providerName(key) }) + (spent.reset ? " · " + t("resets {time}", { time: spent.reset }) : "")
    : `${providerName(key)} · ${planName(key)}`;
  const button = notice.querySelector("button");
  button.textContent = other ? t("Use {provider}", { provider: providerName(other) }) : spent ? t("View limits") : state === "missing" ? t("Install {provider}", { provider: providerName(key) }) : t("Manage account");
  button.onclick = () => {
    if (!other) return openSettings("models");
    Object.assign(draft(), newChoice(other), { picked: Date.now() });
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
  if (rows.size) renderThreads();
});

function choose(id, match = -1) {
  closeSettings();
  if (id !== active) leaveDictation();
  if (narrow.matches) setSidebar(false);
  find(".found")?.classList.remove("found");
  active = id;
  followDefaults(id);
  if (!reply()) showError();
  markRead();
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
  if (!formatters.has(key)) formatters.set(key, new Intl.DateTimeFormat(locale(), options));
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
  [t("Today"), (days) => days === 0],
  [t("Yesterday"), (days) => days === 1],
  [t("Last 7 days"), (days) => days < 7],
  [t("Older"), () => true],
];

const SNOOZES = [...[3, 6, 12, 24].map((count) => [count, t("{count} hours", { count })]), [168, t("{count} days", { count: 7 })]];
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

const folders = setupFolders({
  render: renderThreads, showError, confirm: confirmRemoval,
  async save(change) {
    await ask("edit_folder", { change });
    if (change.kind === "create" && !change.thread) {
      search.value = "";
      imagesOnly = false;
      find("#images-only").setAttribute("aria-pressed", "false");
    }
    await refresh();
  },
});

function threadMenu(event, thread) {
  // A reply in progress belongs to a thread that has to stay in sight.
  const running = !!reply(thread.id);
  const focusRow = () => find(`.thread[data-id="${thread.id}"]`)?.focus();
  openMenu(event, event.currentTarget, [
    { icon: "pin", label: thread.pinned ? t("Unpin") : t("Pin"), run: () => editThread({ pinned: !thread.pinned }, thread.id) },
    { icon: "rename", label: t("Rename…"), run: () => renameThread(thread) },
    ...(!find("#new-folder").hidden ? [folders.menu(thread)] : []),
    ...(asleep(thread) ? [{ icon: "up", label: t("Wake now"), run: () => editThread({ snoozeHours: 0 }, thread.id) }] : []),
    {
      icon: "snooze",
      label: t("Snooze"),
      disabled: running,
      items: [...resetItem(thread, threadChoice(thread).model), ...SNOOZES.map(([hours, label]) => ({
        label,
        note: returnLabel(now() + hours * 3600),
        run: () => editThread({ snoozeHours: hours }, thread.id),
      }))],
    },
    "line",
    { icon: "delete", label: t("Delete…"), danger: true, disabled: running, run: () => confirmDelete(thread) },
  ], focusRow);
}

const threadModel = (thread) => modelName(thread.provider, threadChoice(thread).model);

/** Takes the mark off the thread that the user has in front of them. */
function markRead() {
  const thread = currentThread();
  if (!thread?.unread || !document.hasFocus() || settingsOpen() || folded()) return false;
  // Asc confirms this with the next snapshot.
  thread.unread = false;
  ask("mark_read", { id: thread.id }).catch(console.error);
  return true;
}
const lookAgain = () => { if (markRead()) renderThreads(); };
window.addEventListener("focus", lookAgain);
document.addEventListener("settings-closed", lookAgain);

/** What the list says about a thread: the reply it waits for, how the last one ended, or a time. */
function threadState(thread) {
  const running = reply(thread.id);
  if (running) return running.question ? ["running asks", t("Question")] : ["running", t("Working")];
  if (asleep(thread)) return ["", returnLabel(thread.snoozedUntil)];
  if (thread.unread) return thread.failed ? ["running failed", t("Failed")] : ["running done", t("Done")];
  return ["", timeLabel(usedAt(thread))];
}

function threadRow(thread, hit) {
  const button = node("button", "thread");
  button.type = "button";
  button.dataset.id = thread.id;
  // The desktop window shows a card instead of a tooltip.
  if (overlay) button.title = thread.title + " · " + providerName(thread.provider);
  if (thread.id === active) button.setAttribute("aria-current", "true");
  const cover = node("span", "thread-cover", ...thread.images.slice(0, 1).map(coverOf), logo(thread.provider));
  const title = node("span", "thread-title", thread.title);
  const [state, label] = threadState(thread);
  const time = node("small", state, label);
  if (thread.snoozedUntil && !state) {
    time.prepend(icon("snooze"));
    time.classList.toggle("returned", !asleep(thread));
    time.title = asleep(thread) ? t("Snoozed until {time}", { time: returnLabel(thread.snoozedUntil) }) : t("Back from a snooze");
  }
  time.classList.add("thread-time");
  const details = node("span", "thread-details", node("span", "", threadModel(thread)));
  if (thread.imageCount) details.append(node("small", "", icon("picture"), String(thread.imageCount)));
  if (thread.fileCount) details.append(node("small", "", icon("attach"), String(thread.fileCount)));
  const queued = queueOf(thread.id)?.messages.length;
  if (queued) {
    const count = node("small", "", icon("thread"), String(queued));
    count.title = t("Queued messages");
    details.append(count);
  }
  if (thread.project?.worktree && thread.project.branch) {
    const branch = node("small", "thread-branch", icon("branch"), node("span", "", thread.project.branch));
    branch.title = t("Worktree on the branch {branch}", { branch: thread.project.branch });
    details.append(branch);
  }
  details.append(time);
  button.append(cover, title, details);
  if (hit) button.append(node("small", "thread-snippet", hit.snippet));
  button.addEventListener("click", () => choose(thread.id, hit?.index));

  const pin = node("button", "icon-button thread-pin", icon("pin"));
  pin.type = "button";
  pin.dataset.thread = thread.id;
  setLabel(pin, thread.pinned ? t("Unpin thread") : t("Pin thread"));
  pin.setAttribute("aria-pressed", String(thread.pinned));
  pin.onclick = async (event) => {
    await editThread({ pinned: !thread.pinned }, thread.id);
    // The list was drawn again. A click with the keyboard continues from the same thread.
    if (!event.detail) find(`.thread-pin[data-thread="${thread.id}"]`)?.focus();
  };
  const row = node("div", "thread-row", button, pin);
  row.dataset.key = thread.id;
  if (thread.folderId) row.dataset.folder = thread.folderId;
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
  const button = node("button", "group-label snoozed-label", `${t("Snoozed")} (${count})`, icon("next"));
  button.type = "button";
  button.dataset.key = "snoozed";
  button.setAttribute("aria-expanded", String(open));
  button.onclick = (event) => {
    showSnoozed = !open;
    renderThreads();
    if (!event.detail) find(".snoozed-label")?.focus();
  };
  return button;
}

/** Which groups are folded, and when the user removed one. This stays on the computer. */
const savedGroups = (key, none) => {
  try {
    return JSON.parse(localStorage.getItem(key)) || none;
  } catch {
    return none;
  }
};

/** What a folded group says about its threads. */
const stateOf = (threads) => groupState(threads.map(([thread]) => threadState(thread)));

function projectHeading(folder, label, threads, open) {
  const state = open ? undefined : stateOf(threads);
  const button = node("button", "group-label", icon("folder"), node("span", "", `${label} (${threads.length})`), ...(state ? [node("small", state[0], state[1])] : []), icon("next"));
  button.type = "button";
  button.title = folder;
  button.setAttribute("aria-expanded", String(open));
  const heading = node("div", "folder-group", button);
  const focus = () => [...document.querySelectorAll(".folder-group")].find((item) => item.dataset.project === folder)?.firstChild.focus();
  heading.dataset.project = folder;
  heading.dataset.key = "project-" + folder;
  button.onclick = (event) => {
    const folded = savedGroups("foldedGroups", []).filter((item) => item !== folder);
    localStorage.setItem("foldedGroups", JSON.stringify(open ? [...folded, folder] : folded));
    renderThreads();
    if (!event.detail) focus();
  };
  const removeIt = (event) => {
    localStorage.setItem("removedGroups", JSON.stringify(removeGroup(conversations, savedGroups("removedGroups", {}), folder, now())));
    renderThreads();
    if (!event?.detail) find(".thread, .group-label")?.focus();
  };
  const remove = node("button", "icon-button", icon("close"));
  remove.type = "button";
  setLabel(remove, t("Remove group. Its threads go back to the list and keep their folder."));
  remove.onclick = removeIt;
  heading.append(remove);
  const menu = (event) => openMenu(event, button, [{ icon: "close", label: t("Remove group"), note: t("Threads stay"), run: removeIt }], focus);
  heading.addEventListener("contextmenu", menu);
  if (apple) heading.addEventListener("keydown", (event) => { if (event.shiftKey && event.key === "F10") menu(event); });
  return heading;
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
  const button = node("button", "option-more", `${t("Show more")} (${hidden})`);
  button.type = "button";
  button.dataset.key = "more";
  button.onclick = () => {
    limit += MORE_ROWS;
    renderThreads();
  };
  return button;
}

/** A new thread offers the way back to the last one. */
function showLast() {
  const last = conversations.filter((thread) => !asleep(thread)).sort((a, b) => usedAt(b) - usedAt(a))[0];
  const row = find("#empty-last");
  row.hidden = !last;
  if (!last) return;
  row.querySelector("span").textContent = t("Continue “{title}”", { title: last.title });
  row.querySelector("small").textContent = timeLabel(usedAt(last));
  row.onclick = () => choose(last.id);
}

let lastFilter;
function renderThreads() {
  const query = search.value.trim().toLocaleLowerCase();
  // The list stays as it is until the messages have been searched.
  if (query && found.query !== query) return void (searching = findThreads(query));
  const nav = find("#threads");
  const today = new Date().toDateString();
  const next = new Map();
  const row = (thread, hit) => {
    const running = reply(thread.id) && (reply(thread.id).question ? "asks" : "runs");
    const key = JSON.stringify([thread, hit, threadModel(thread), thread.id === active, running, queueOf(thread.id)?.messages.length, asleep(thread), today]);
    const old = rows.get(thread.id);
    const item = old?.key === key ? old : { key, node: threadRow(thread, hit) };
    next.set(thread.id, item);
    return item.node;
  };
  const listed = new Map([t("Pinned"), ...groups.map(([label]) => label)].map((label) => [label, []]));
  const byFolder = new Map(folders.list.map(({ id }) => [id, []]));
  let count = 0;
  const snoozed = [];
  const removed = savedGroups("removedGroups", {});
  const folded = savedGroups("foldedGroups", []);
  const withGroup = shownGroups(conversations, removed);
  const projects = new Map();
  for (const thread of [...conversations].sort((a, b) => usedAt(b) - usedAt(a))) {
    if (imagesOnly && !thread.imageCount) continue;
    const hit = query ? found.hits.get(thread.id) : undefined;
    if (!hit && !thread.title.toLocaleLowerCase().includes(query)) continue;
    count++;
    if (asleep(thread)) {
      snoozed.push([thread, hit]);
      continue;
    }
    if (byFolder.has(thread.folderId)) {
      byFolder.get(thread.folderId).push([thread, hit]);
      continue;
    }
    // A folder that the user made comes before the group of the folder on the disk.
    const project = thread.project?.folder;
    if (!thread.pinned && withGroup.has(project)) {
      if (!projects.has(project)) projects.set(project, []);
      projects.get(project).push([thread, hit]);
      continue;
    }
    const days = daysAgo(usedAt(thread));
    const label = thread.pinned ? t("Pinned") : groups.find(([, fits]) => fits(days))[0];
    listed.get(label).push([thread, hit]);
  }
  // The row under the card is about to be replaced.
  hidePeek();
  const items = [];
  const appendRows = (threads) => {
    for (const [thread, hit] of threads) items.push(row(thread, hit));
  };
  let room = limit;
  let hidden = 0;
  function appendRoom(threads) {
    const shown = threads.slice(0, room);
    room -= shown.length;
    hidden += threads.length - shown.length;
    appendRows(shown);
  }
  function appendDays(label, threads) {
    if (!threads.length) return;
    if (!room) return void (hidden += threads.length);
    const heading = node("div", "group-label", label);
    heading.dataset.key = "day-" + label;
    items.push(heading);
    appendRoom(threads);
  }
  appendDays(t("Pinned"), listed.get(t("Pinned")));
  const filter = JSON.stringify([query, imagesOnly]);
  if (lastFilter !== filter) folders.filter(query || imagesOnly);
  for (const folder of folders.list) {
    const threads = byFolder.get(folder.id);
    if ((query || imagesOnly) && !threads.length) continue;
    const open = folders.isOpen(folder.id);
    items.push(folders.heading(folder, threads.length, open, open ? undefined : stateOf(threads)));
    if (!open) continue;
    // Keep a folder's pins at its top without duplicating them among global pins.
    threads.sort(([a], [b]) => Number(b.pinned) - Number(a.pinned));
    appendRows(threads.slice(0, limit));
    if (threads.length > limit) {
      const more = moreRows(threads.length - limit);
      more.dataset.key = "more-" + folder.id;
      items.push(more);
    }
  }
  const names = folderLabels([...projects.keys()]);
  for (const [project, threads] of projects) {
    const open = !!query || imagesOnly || !folded.includes(project);
    items.push(projectHeading(project, names.get(project), threads, open));
    if (open) appendRoom(threads);
  }
  for (const [label] of groups) appendDays(label, listed.get(label));
  if (hidden) items.push(moreRows(hidden));
  // A search shows what it found, also among the snoozed threads.
  const open = showSnoozed || !!query;
  if (snoozed.length) items.push(snoozedHeading(snoozed.length, open), ...(open ? snoozed.map(([thread, hit]) => row(thread, hit)) : []));
  rows = next;
  updateList(nav, items, lastFilter === filter);
  lastFilter = filter;
  waitForSnoozed();
  showLast();
  find("#results-label").textContent = query ? `${t("Results")} (${count})` : imagesOnly ? t("With screenshots") : t("Threads");
  const empty = find("#no-threads");
  empty.hidden = count > 0;
  empty.textContent = query || imagesOnly ? t("No matching threads.") : t("Your threads will appear here after you send a message.");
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
function confirmRemoval(title, note, remove) {
  find("#delete-title").textContent = title;
  find("#delete-note").textContent = note;
  find("#delete-thread").onclick = () => {
    deleteDialog.close();
    remove();
  };
  deleteDialog.showModal();
}

/** A worktree with work that exists nowhere else always stays. */
function showWorktrees(worktrees) {
  const list = (saved) => worktrees.filter((item) => item.saved === saved).map(({ path }) => path).join("\n");
  const [clean, kept] = [list(true), list(false)];
  const box = find("#clean-worktrees");
  box.hidden = !clean;
  box.querySelector("input").checked = false;
  box.querySelector("span").textContent = t("Also remove its worktree {path}. The branch stays, and files that Git ignores are deleted.", { path: clean });
  find("#kept-worktrees").hidden = !kept;
  find("#kept-worktrees").textContent = t("Its worktree has work that is saved nowhere else, so it stays in {path}", { path: kept });
  ascThemes.guard(worktrees.length > 0, "delete");
}
deleteDialog.addEventListener("close", () => {
  // The same window also asks about a folder, which has no worktrees.
  find("#clean-worktrees").hidden = find("#kept-worktrees").hidden = true;
  ascThemes.guard(false, "delete");
});

async function confirmDelete(thread) {
  const worktrees = thread.project ? await ask("thread_worktrees", { id: thread.id }).catch((error) => (showError(error), [])) : [];
  if (deleteDialog.open) return;
  showWorktrees(worktrees);
  const { title, imageCount: count, fileCount } = thread;
  const note = fileCount
    ? t("“{title}” with its screenshots and files will be removed from this computer. You cannot undo this.", { title })
    : count
    ? t("“{title}” and its {count} screenshots will be removed from this computer. You cannot undo this.", { title, count })
    : t("“{title}” will be removed from this computer. You cannot undo this.", { title });
  confirmRemoval(t("Delete thread?"), note, async () => {
    const cleanWorktrees = find("#clean-worktrees input").checked;
    try {
      await ask("delete_thread", { id: thread.id, ...(cleanWorktrees && { cleanWorktrees }) });
    } catch (error) {
      showError(error);
    }
    await refresh().catch(showError);
  });
}
find("#keep-thread").onclick = () => deleteDialog.close();

function waiting() {
  const dots = node("div", "waiting", node("i"), node("i"), node("i"));
  dots.setAttribute("aria-label", t("Waiting for {provider}", { provider: providerName(currentProvider()) }));
  return dots;
}

function duration(milliseconds) {
  const seconds = milliseconds / 1000;
  return seconds < 60 ? `${seconds.toFixed(seconds < 10 ? 1 : 0)}s` : `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s`;
}

function replyDetails(message, index) {
  const { model, usage } = message;
  const details = node("footer", "message-details", copyButton(() => message.text, t("Copy reply")), ...readButton(active, index, message.text));
  if (model) {
    const label = node("span", "", modelName(currentProvider(), model));
    label.dataset.model = model;
    details.append(label);
  }
  if (usage) {
    if (usage.durationMs) details.append(node("span", "", duration(usage.durationMs)));
    const tokens = node("span", "", t("{tokens} tokens", { tokens: formatTokens(usage.inputTokens + usage.outputTokens) }));
    const [input, cached, output] = [usage.inputTokens, usage.cachedTokens, usage.outputTokens].map((count) => count.toLocaleString(locale()));
    tokens.title = t("{input} in ({cached} cached) · {output} out", { input, cached, output });
    details.append(tokens);
    if (usage.costUsd != null) {
      const cost = node("span", "", formatCost(usage.costUsd));
      cost.title = t("Estimated at API list prices");
      details.append(cost);
    }
  }
  return details;
}

function bubble(message, index) {
  const user = message.role === "user";
  const item = node("article", `message ${user ? "user" : "assistant"}`);
  item.setAttribute("aria-label", user ? t("You") : providerName(currentProvider()));
  const pictures = message.imageIds?.map((id) => {
    const image = node("img");
    image.alt = t("Screenshot in conversation");
    image.loading = "lazy";
    if (!overlay) {
      image.title = t("View full size");
      image.onclick = () => view(id);
    }
    loadImage(id).then((source) => { if (image.isConnected) image.src = source; })
      .catch(() => { if (image.isConnected) image.replaceWith(document.createTextNode(t("Image unavailable"))); });
    return image;
  });
  if (pictures?.length) item.append(node("div", "message-images", ...pictures));
  if (message.files?.length) item.append(fileList(message.files));
  if (user) {
    const { quote, text } = splitQuote(message.text);
    if (quote) item.append(node("blockquote", "quoted", quote));
    if (text) item.append(node("div", "message-text", text));
    item.append(questionActions(active, index, message, canAct));
  } else {
    if (message.notice) item.append(node("p", "muted small", autoNotice(message.notice)));
    if (message.answers?.length) item.append(answeredList(message.answers));
    if (message.steps?.length) item.append(stepList(message.steps, message.live));
    const idle = message.live && message.question;
    item.append(node("div", "message-text markdown", ...(message.text ? markdown(message.text) : idle || message.failed ? [] : [waiting()])));
    if (!message.live) item.append(replyDetails(message, index));
  }
  if (message.failed) item.append(node("p", "failed small", user ? t("No reply. Send the question again to retry.") : message.steps?.length ? t("This reply did not finish. Changes that were already made stay.") : t("This reply did not finish.")));
  return item;
}

function toBottom() {
  messages.scrollTop = messages.scrollHeight;
  atEnd = true;
  noteScroll();
}

let drawn = { id: null, items: [] };
// A thread read to its end stays there while a reply grows and when the window, the zoom or the composer changes size.
let atEnd = true;
let lastTop = 0;
let lastEnd = 0;
const scrollEnd = () => messages.scrollHeight - messages.clientHeight;
function noteScroll() {
  lastEnd = scrollEnd();
  // macOS can pull the page past its end and lets it spring back.
  lastTop = Math.min(messages.scrollTop, lastEnd);
}
messages.addEventListener("scroll", () => {
  const { scrollTop } = messages;
  const end = scrollEnd();
  // Even the smallest move up is the user's, unless the text got shorter and the page moved with its end.
  if (scrollTop < lastTop && (end >= lastEnd || scrollTop < end - 1)) atEnd = false;
  else if (scrollTop > lastTop && end - scrollTop < 70) atEnd = true;
  noteScroll();
});
// The next piece of a reply can arrive before the page starts to move.
messages.addEventListener("wheel", (event) => {
  if (event.deltaY < 0 && !event.ctrlKey && messages.scrollTop > 0) atEnd = false;
}, { passive: true });
// The thread also opens before its pictures have a height.
const keepEnd = new ResizeObserver(() => { if (atEnd && transcript.children.length && !find(".found")) toBottom(); });
keepEnd.observe(messages);
keepEnd.observe(transcript);
keepEnd.observe(find("#queue"));
keepEnd.observe(find("#limit"));

function renderMessages() {
  if (unread()) return;
  const conversation = currentThread();
  find("#thread-actions").hidden = !conversation;
  find("#pin").setAttribute("aria-pressed", String(!!conversation?.pinned));
  setLabel(find("#pin"), conversation?.pinned ? t("Unpin thread") : t("Pin thread"));
  const live = reply();
  find("#title").textContent = conversation?.title || t("New thread");
  updatePreview();
  const same = drawn.id === active;
  const follow = !same || atEnd;
  const stored = savedMessages();
  const growingReply = live && { role: "assistant", text: live.text, answers: live.answered, steps: live.steps, notice: live.notice, question: live.question, live: true };
  const had = same ? drawn.items.filter((item) => !item.live).length : Infinity;
  const items = [...stored, ...startingMessage(active, stored), ...(live ? [growingReply] : [])].map((message, index) => {
    // The text of a live reply arrives through drawStream.
    const editor = message.role === "user" && !live && editorOf(active, index, message);
    if (editor) return { key: editor, node: editor.node };
    const key = message.live ? JSON.stringify([message.answers, message.question, message.notice]) : index + JSON.stringify(message);
    const old = same && drawn.items.find((item) => item.key === key && (!message.live || item.live === live));
    if (old) return old;
    const item = { key, live: message.live && live, node: bubble(message, index) };
    const steps = item.node.querySelector(".steps");
    if (steps && (message.live || index >= had)) steps.open = !!transcript.querySelector("#stream .steps")?.open;
    if (message.live) {
      item.node.id = "stream";
      live.shown = live.text.length;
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
  transcript.classList.toggle("busy", isBusy());
  updateEditing();
  drawSteps();
  renderQueue(active, !!live?.question);
  renderLimit(conversation, { running: !!live, resends: stored.at(-1)?.role === "user", queued: !!queueOf(active) });
  if (follow) toBottom();
  renderTimeline(active, stored);
}

/** Actions arrive often, so only their list is drawn again. */
function drawSteps() {
  const item = find("#stream");
  const steps = reply()?.steps;
  if (!item || !steps?.length) return;
  const old = item.querySelector(".steps");
  const key = JSON.stringify(steps);
  if (old?.dataset.key === key) return;
  const list = stepList(steps, true);
  list.dataset.key = key;
  list.open = !!old?.open;
  const top = old?.querySelector("ol").scrollTop;
  const hadFocus = old?.contains(document.activeElement);
  if (old) old.replaceWith(list);
  else item.querySelector(".message-text").before(list);
  list.querySelector("ol").scrollTop = top ?? 0;
  if (hadFocus) list.querySelector("summary").focus({ preventScroll: true });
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
  folders.set(state.data.folders);
  // Asc gives this title to a thread that began without a question.
  for (const thread of conversations) if (thread.title === "Screenshot") thread.title = t(thread.title);
  usage = state.data.usage;
  // The messages may have changed with the threads.
  found = { query: "", hits: new Map() };
  keepMessages(read, thread, state.messages || []);
  canAct = !!state.canAct;
  // The browser has no way to Asc for files, so it stays with images.
  takeAccess(canAct);
  const seen = new Set(askedHere().map(({ question }) => question.id));
  single = !state.running;
  const before = [...replies.values()].filter(({ sending }) => sending === undefined);
  takeReplies(replies, state);
  // A reply that is about to go away must not be read on.
  for (const { id, edit } of replies.values()) if (edit) stopReading(id, edit.index);
  takeQueues(state);
  takeLimits(state);
  // `send` does this for a reply that it waits for.
  const ended = before.filter((live) => asked.has(live.id) && replies.get(live.id) !== live);
  if (ended.length) refreshProviders([...new Set(ended.map(({ id }) => conversations.find((thread) => thread.id === id)?.provider).filter(Boolean))]);
  for (const id of asked) if (!reply(id) && !queueOf(id) && !limitOf(id)?.continuesAt) asked.delete(id);
  // Asc opens a closed window when a reply needs the user.
  if (!overlay && !opened && askedHere().length) active = askedHere()[0].id;
  if (overlay && askedHere().some(({ question }) => !seen.has(question.id))) fold(false);
  opened = true;
  if (conversations.some(thread => thread.id === pending)) renewPending();
  // The open thread can be deleted here or in the other window.
  const deleted = known.filter((id) => !currentIds().has(id));
  known = [...currentIds()];
  for (const id of deleted) {
    dropDraft(id);
    stopEditing(id);
    stopReading(id);
  }
  const closed = deleted.includes(active);
  if (closed) {
    leaveDictation();
    active = pending;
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
  markRead();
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

/** The browser takes one image at a time, as before. */
function addAll(files) {
  if (canAttach()) void addFiles(files);
  else if (files.length) void addImage(files[0]);
}

async function takeCapture() {
  const capture = await ask("take_capture");
  const requested = overlay && await ask("overlay_requested");
  const start = overlay && await ask("take_handoff");
  if (capture) {
    closeMenu();
    for (const modal of document.querySelectorAll("dialog[open]")) modal.close();
    closeSettings();
    if (!capture.add) {
      choose(pending);
      discardFiles(draft());
      Object.assign(draft(), { images: [], files: [] });
    }
    showError();
    attach(capture.image);
    updateComposer();
    prompt.focus();
  }
  if (start) {
    closeMenu();
    for (const modal of document.querySelectorAll("dialog[open]")) modal.close();
    startIn(start);
  }
  if (requested) {
    if (!capture && !start && !reply()?.question && askedHere().length) choose(askedHere()[0].id);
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
  const { text, quote, images, files, project } = handoff.draft;
  const known = conversations.some((thread) => thread.id === handoff.id);
  const id = known || project ? handoff.id : pending;
  if (text || quote || images.length || files.length || (project && !known)) {
    dropDraft(id);
    drafts.set(id, { ...handoff.draft, picked: Date.now() });
  }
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
  if (dictating() && (!reply() || canQueue())) {
    const target = active;
    await finishDictation();
    if (active !== target) return;
  }
  const current = draft();
  if ((reply() && !canQueue()) || !ready(currentProvider()) || adding(active) || (!current.text.trim() && !current.images.length && !current.files.length)) return;
  const id = active;
  const { text, images, files, quote } = current;
  const fileIds = files.map((file) => file.id);
  const key = currentProvider();
  const { model, effort, picked, project } = current;
  const folder = newFolder();
  const access = accessOf();
  drafts.set(id, { text: "", images: [], files: [], provider: key, model, effort, picked, access, project });
  showError();
  asked.add(id);
  // While a reply runs, Asc puts the message in the queue. This page then has no reply of its own.
  const live = reply() ? null : { id, text: "", answered: [], steps: [], sending: true };
  if (live) replies.set(id, live);
  // Another thread can start before Asc has saved this one.
  if (id === pending) renewPending();
  updateComposer();
  renderMessages();
  toBottom();

  try {
    await ask("send_message", { conversationId: id, request: { provider: key, text: withQuote(quote, text), images, ...(fileIds.length && { files: fileIds }), model, effort, ...(canAct && { access }), ...(folder && { project: startOf(folder, text) }) } });
  } catch (error) {
    await refresh().catch(() => {});
    const thread = conversations.find((entry) => entry.id === id);
    // The thread shows a question that failed, but not one that never got into it.
    const last = thread?.failed && (await ask("read_thread", { id }).catch(() => [])).findLast(({ role }) => role === "user");
    const kept = last && last.text === withQuote(quote, text).trim() && String((last.files || []).map((file) => file.id)) === String(fileIds);
    if (!kept) Object.assign(draft(id), joinMessages({ text, images, files, quote }, draft(id)));
    // One with a folder keeps its place, or the next new thread would get the folder.
    if (!thread && !project) {
      const next = draft(pending);
      if (next.text || next.images.length || next.files.length) unsent.push(id);
      else {
        const waits = active === pending;
        pending = id;
        if (waits) choose(id);
      }
    }
    if ((active === id && !explains(id)) || !thread) showError(error);
  } finally {
    await sent(id, live, key);
  }
}

/** A message was answered, joined the queue or failed. */
async function sent(id, live, key) {
  // The next message of the queue may already have a reply, so the snapshot decides.
  if (live) {
    live.sending = false;
    refreshProviders([key]);
  }
  asked.add(id);
  if (active === id) updateComposer();
  await refresh().catch((error) => {
    if (live && reply(id) === live) replies.delete(id);
    showError(error);
  });
}

/** Sends an edited question. Asc keeps the old messages until the model answers it. */
async function askAgain(id, editor, { text, imageIds, files }) {
  const { index, message } = editor;
  const place = { index, id: message.id ?? null, count: saved.messages.length, imageIds, files: files.map((file) => file.id) };
  const { model, effort } = draft(id);
  const key = currentProvider();
  const live = { id, text: "", answered: [], steps: [], sending: true, edit: { index, question: { role: "user", text, imageIds, files } } };
  showError();
  asked.add(id);
  replies.set(id, live);
  stopReading(id, index);
  updateSend();
  renderThreads();
  renderMessages();
  toBottom();
  prompt.focus();
  try {
    await ask("edit_message", { conversationId: id, place, text, model, effort });
  } catch (error) {
    const now = await ask("read_thread", { id }).catch(() => []);
    const accepted = now[index]?.role === "user" && now[index].id && now[index].id !== message.id;
    live.edit = accepted ? live.edit : undefined;
    await refresh().catch(() => {});
    if (!accepted) reopen(id, editor);
    if (active === id && !(accepted && explains(id))) showError(error);
  } finally {
    await sent(id, live, key);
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
    return reply() && asked.has(active) && !folded() ? fold(true) : void hide();
  }
  // Escape closes only the dialog or the screenshot that covers the settings.
  if (event.key === "Escape" && document.querySelector("dialog[open]")) return;
  if (event.key === "Escape" && settingsOpen() && event.target.id !== "shortcut") return closeSettings();
  if (document.querySelector("dialog[open]") || !(apple ? event.metaKey : event.ctrlKey) || event.altKey || event.shiftKey) return;
  switch (event.key.toLowerCase()) {
    case "k": closeSettings(); setSidebar(true); search.focus(); search.select(); break;
    case "d": if (find("#dictate").hidden || !prompt.offsetParent) return; toggleDictation(); break;
    case "n": find("#new").click(); break;
    case "w": if (!overlay) return; void hide(); break;
    case "j": if (!hasSide || settingsOpen() || !currentThread()) return; toggleSide(); break;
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
    void Promise.resolve(searching).then(() => find("#threads .thread")?.click());
  }
  if (event.key === "Escape") {
    search.value = "";
    renderThreads();
    prompt.focus();
  }
});
find("#cancel").addEventListener("click", stopReply);
for (const button of ["#attach", "#empty-attach"]) find(button).addEventListener("click", () => find("#file").click());
find("#file").addEventListener("change", (event) => {
  addAll([...event.target.files]);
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
  if (document.querySelector("dialog[open]") || settingsOpen() || event.target === search || event.target.closest?.(".editing, #side")) return;
  const image = [...(event.clipboardData?.items || [])].find((item) => item.type.startsWith("image/"))?.getAsFile();
  const files = canAttach() ? [...(event.clipboardData?.files || [])] : [];
  if (!files.length && image) files.push(image);
  if (files.length) {
    event.preventDefault();
    addAll(files);
  }
});

for (const button of ["#recapture", "#empty-capture"]) {
  find(button).addEventListener("click", () => ask("begin_capture").catch(showError));
}

if (overlay) {
  find("#show-sidebar use").setAttribute("href", "#i-thread");
  setLabel(find("#show-sidebar"), t("Threads"));
  find("#overlay-new").onclick = () => find("#new").click();
  find("#fold").onclick = () => fold(true);
  find("#unfold").onclick = () => {
    fold(false);
    lookAgain();
    prompt.focus();
  };
  for (const button of document.querySelectorAll("[data-hide]")) button.onclick = () => hide().catch(showError);
  find("#open-app").onclick = async () => {
    // The file would come to a draft that is no longer here.
    if (adding(active)) return;
    leaveDictation();
    try {
      await handOff({ id: active, draft: draft() });
      drafts.delete(active);
      choose(pending);
    } catch (error) {
      showError(error);
    }
  };
  setLabel(find("#recapture"), t("Add another region to this thread"));
  // The next chat in this card is an ordinary one again.
  await event.listen("asc:hidden", ({ payload }) => {
    if (payload !== nativeWindow.label || currentThread() || reply() || !draft().project) return;
    const { text, quote, images, files } = draft();
    const next = draft(pending);
    if (!next.text && !next.images.length && !next.files.length) Object.assign(next, { text, quote, images, files });
    drafts.delete(active);
    choose(pending);
  });
}

let drawing = 0;
let drawnAt = 0;
let growing = {};
/** Providers send text in bursts. Each frame shows a part of what waits, so it flows. */
function drawStream() {
  drawing ||= requestAnimationFrame((now) => {
    drawing = 0;
    const target = find("#stream .message-text");
    const live = reply();
    if (!target || !live?.text) return;
    if (now - drawnAt < 30) return drawStream();
    drawnAt = now;
    const waits = live.text.length - (live.shown || 0);
    live.shown = live.text.length - (waits > 4 ? Math.floor(waits * .7) : 0);
    const follow = atEnd;
    if (growing.target !== target) growing = { target, draw: growingMarkdown(target) };
    growing.draw(live.text.slice(0, live.shown));
    if (follow) toBottom();
    if (live.shown < live.text.length) drawStream();
  });
}

/** A new language needs a new page. It opens where this one was, with the unsent messages. */
function startAgain(settings) {
  leaveDictation();
  try {
    sessionStorage.setItem("kept", JSON.stringify({ drafts: [...drafts], pending, active, settings }));
  } catch {
    // Large screenshots do not fit, and losing them would be worse than an old language.
    find("#settings-result").textContent = t("Asc will use this language the next time it opens.");
    return;
  }
  location.reload();
}
document.addEventListener("open-thread", ({ detail: { id, index } }) => choose(id, index));
document.addEventListener("language-changed", () => startAgain("general"));

await setupDictation(showError);
await setupReading(leaveDictation, showError);
/** The reply that an event belongs to. One that this page does not know yet comes with a snapshot. */
function replyOf({ conversationId, run }) {
  const live = reply(conversationId);
  if (!live) return;
  live.run ??= run;
  if (live.run === run) return live;
  void refresh().catch(showError);
}
await event.listen("asc:delta", ({ payload }) => {
  const live = replyOf(payload);
  if (!live) return;
  live.text += payload.text;
  if (active === payload.conversationId) {
    drawStream();
  }
});
await event.listen("asc:step", ({ payload }) => {
  const live = replyOf(payload);
  if (!live) return;
  // One got lost while this page was opening.
  if (payload.index > live.steps.length) return void refresh().catch(showError);
  live.steps[payload.index] = payload.step;
  if (active !== payload.conversationId) return;
  const follow = atEnd;
  drawSteps();
  if (follow) toBottom();
});
// Nobody waits for the reply to a queued message, so its error comes this way.
await event.listen("asc:reply-failed", async ({ payload: { conversationId, error } }) => {
  await refresh().catch(showError);
  if (conversationId === active && !explains(conversationId)) showError(error);
});
await event.listen("asc:conversations-changed", () => refresh().catch(showError));
await event.listen("asc:capture-ready", () => takeCapture().catch(showError));
if (!overlay) await event.listen("asc:handoff", () => takeHandoff().catch(showError));
// The language was changed in another window.
await event.listen("asc:language", ({ payload }) => { if (payload !== language()) startAgain(); });
await event.listen("asc:capture-error", () => takeError().catch(showError));
// The dashboard waits below until it reaches the computer, so this comes first.
if (kept) updateComposer();
if (kept?.settings) openSettings(kept.settings);
refreshProviders();
await refresh().catch(showError);
if (kept) updateComposer();
await Promise.all([takeCapture(), takeError(), overlay || takeHandoff()]).catch(showError);
prompt.focus();
