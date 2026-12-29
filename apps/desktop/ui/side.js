import { addAccess, renderMode } from "./access.js";
import { inBrowser } from "./appearance.js";
import { t, told } from "./i18n.js";
import { copyButton, growingMarkdown, markdown } from "./markdown.js";
import { overlay } from "./overlay.js";
import { addPicker, renderChoice } from "./picker.js";
import { icon, node, outOfUsage, providerName, refreshProviders } from "./providers.js";
import { joinMessages, withQuote } from "./quote.js";
import { readButton, stopReading } from "./reading.js";
import { stepList } from "./steps.js";

const { core, event } = window.__TAURI__;
const find = (selector) => document.querySelector(selector);
const panel = find("#side");
const opener = find("#ask-side");
const field = find("#side-prompt");
const talk = find("#side-talk");
const list = find("#side-list");

/** Only the window of the app has the panel, not the card and not the browser. */
export const hasSide = !overlay && !inBrowser;
/** What `chat.js` knows: the open thread with the provider and model that answer in it. */
let page;
/** The open panel. Its questions are nowhere else, so they go away with it. */
let open;
/**
 * What the user picked in the panel of each thread, until Asc closes. The model follows the thread
 * before that. The access never does: a question about a word needs no computer.
 */
const picks = new Map();

function choice() {
  const { id, provider, model, effort, mayAct } = page();
  const { access = "chat", ...picked } = picks.get(id) || {};
  return { provider, model, effort, ...picked, access: mayAct ? access : "chat" };
}

function pick(change) {
  const { id } = page();
  picks.set(id, { ...picks.get(id), ...change });
  showForm();
  field.focus();
}

/** The reset time of a used-up limit arrives after the error, so this is drawn again. */
function showError(error = "", provider) {
  if (!open) return;
  open.error = [error, provider];
  const text = error && reason(error, provider);
  const notice = find("#side-error");
  // A screen reader says it once.
  if (notice.textContent !== text) notice.textContent = text;
  notice.hidden = !text;
}

function setQuote(quote = "") {
  open.quote = quote;
  find("#side-quote").hidden = !quote;
  find("#side-quote blockquote").textContent = quote;
}

function showForm() {
  const { ready, running } = page();
  // The first question decides what the model knows.
  if (!list.children.length) find("#side-running").hidden = !running;
  const picked = choice();
  renderChoice(picked, find("#side-model"), find("#side-effort"));
  renderMode(find("#side-access"), picked.access);
  find("#side-acts").hidden = picked.access === "chat";
  find("#side-stop").hidden = !open?.live;
  find("#side-send").hidden = !!open?.live;
  find("#side-send").disabled = !ready || !field.value.trim();
  field.style.height = "auto";
  field.style.height = Math.min(120, field.scrollHeight) + "px";
}

/** Changes the talk, and stays at its end unless the user scrolled up. */
function follow(change) {
  const atEnd = talk.scrollHeight - talk.scrollTop - talk.clientHeight < 40;
  change();
  if (atEnd) talk.scrollTop = talk.scrollHeight;
}

/** Opens the panel for the open thread, or goes to its field. */
export function askAside(quote) {
  const { id } = page();
  if (!id) return;
  if (!open) {
    open = { thread: id, key: crypto.randomUUID(), from: document.activeElement, count: 0 };
    field.value = "";
    setQuote();
    showError();
    list.replaceChildren();
    show(true);
  }
  if (quote) setQuote(quote);
  showForm();
  field.focus();
}

function show(shown) {
  panel.hidden = !shown;
  opener.setAttribute("aria-expanded", String(shown));
  // The sidebar's largest width depends on the room that is left.
  window.dispatchEvent(new Event("resize"));
}

/** Also stops a reply that is being written. */
export function closeSide(refocus = true) {
  if (!open) return;
  const { from, key } = open;
  open = undefined;
  stopReading(key);
  show(false);
  list.replaceChildren();
  core.invoke("close_side").catch(console.error);
  if (refocus) (from?.isConnected && from !== document.body ? from : find("#prompt")).focus();
}

export function toggleSide() {
  if (panel.contains(document.activeElement)) closeSide();
  else askAside();
}

/** The panel belongs to one thread, so another one closes it. */
export function updateSide() {
  if (!open) return;
  if (page().id !== open.thread) closeSide(false);
  else {
    showError(...open.error);
    showForm();
  }
}

function waiting(provider) {
  const dots = node("div", "waiting", node("i"), node("i"), node("i"));
  dots.setAttribute("aria-label", t("Waiting for {provider}", { provider: providerName(provider) }));
  return dots;
}

/** Shows what the model does on the computer, and leaves the list as open as it was. */
function drawSteps(live, running) {
  if (!live.steps.length) return;
  const list = stepList(live.steps, running);
  list.open = !!live.list?.open;
  if (live.list) live.list.replaceWith(list);
  else live.answer.before(list);
  live.list = list;
}

/** Draws the text that a reply has so far, once in a frame. */
function draw(live) {
  live.frame ||= requestAnimationFrame(() => {
    live.frame = 0;
    if (open?.live !== live) return;
    follow(() => {
      // The CLI can begin its text again.
      if (!live.text.startsWith(live.drawn)) {
        live.answer.replaceChildren();
        live.grow = growingMarkdown(live.answer);
      }
      live.grow(live.text);
      live.drawn = live.text;
    });
  });
}

function reason(error, provider) {
  const text = String(error);
  if (text !== "The usage limit is used up.") return told(text);
  const reset = outOfUsage(provider)?.reset;
  return t("{provider} is out of usage", { provider: providerName(provider) }) + (reset ? " · " + t("resets {time}", { time: reset }) : "");
}

async function send() {
  const { ready } = page();
  const { provider, model, effort, access } = choice();
  const text = field.value.trim();
  if (!open || open.live || !ready || !text) return;
  const here = open;
  const { quote, thread: conversationId } = here;
  const answer = node("div", "message-text markdown", waiting(provider));
  const question = node("article", "message user enter", ...(quote ? [node("blockquote", "quoted", quote)] : []), node("div", "message-text", text));
  question.setAttribute("aria-label", t("You"));
  const reply = node("article", "message assistant", answer);
  reply.setAttribute("aria-label", providerName(provider));
  const live = here.live = { id: crypto.randomUUID(), text: "", drawn: "", steps: [], answer, grow: growingMarkdown(answer) };
  field.value = "";
  setQuote();
  showError();
  list.append(question, reply);
  talk.scrollTop = talk.scrollHeight;
  showForm();

  try {
    const { text: whole, steps } = await core.invoke("ask_side", { conversationId, id: live.id, text: withQuote(quote, text), model, effort, access });
    if (open !== here) return;
    follow(() => {
      live.steps = steps;
      drawSteps(live);
      answer.replaceChildren(...markdown(whole));
      reply.append(node("footer", "message-details", copyButton(() => whole, t("Copy reply")), ...readButton(here.key, here.count++, whole)));
    });
  } catch (error) {
    if (open !== here) return;
    if (live.text || live.steps.length) follow(() => {
      // The program stopped its commands before it ended.
      live.steps = live.steps.map((step) => step.outcome === "running" ? { ...step, outcome: "stopped" } : step);
      drawSteps(live);
      answer.replaceChildren(...markdown(live.text));
      reply.append(node("p", "failed small", live.steps.length ? t("This reply did not finish. Changes that were already made stay.") : t("This reply did not finish.")));
    });
    else {
      // The question comes back in front of what was written in the meantime.
      question.remove();
      reply.remove();
      const joined = joinMessages({ text, quote, images: [] }, { text: field.value, quote: here.quote, images: [] });
      field.value = joined.text;
      setQuote(joined.quote);
    }
    if (String(error) !== "Response cancelled.") showError(error, provider);
  } finally {
    // The question used the plan.
    refreshProviders([provider]);
    if (open === here) {
      here.live = undefined;
      showForm();
    }
  }
}

export function setupSide(state) {
  page = state;
  opener.hidden = !hasSide;
  if (!hasSide) return;
  addPicker({
    choice,
    locked: () => page().provider,
    choose: ({ model, effort }) => pick({ model, effort }),
  }, find("#side-model"), find("#side-effort"));
  addAccess({
    // The modes that ask need a thread for their questions.
    state: () => ({
      access: choice().access,
      only: ["chat", "full"],
      refused: page().mayAct ? "" : t("This thread has messages from the browser, so a side question in it cannot get full access."),
    }),
    choose: (access) => pick({ access }),
  }, find("#side-access"));
  opener.title = `${t("Ask on the side")} (${document.body.classList.contains("apple") ? "⌘" : "Ctrl+"}J)`;
  opener.onclick = () => open ? closeSide() : askAside();
  // The focus stays in the message, so it comes back there.
  opener.onmousedown = (event) => event.preventDefault();
  find("#side-close").onclick = () => closeSide();
  find("#side-stop").onclick = () => {
    core.invoke("stop_side").catch(showError);
    field.focus();
  };
  find("#side-quote button").onclick = () => {
    setQuote();
    field.focus();
  };
  find("#side-form").onsubmit = (event) => {
    event.preventDefault();
    void send();
  };
  field.oninput = showForm;
  field.onkeydown = (event) => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    void send();
  };
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape" || event.isComposing || !open || !panel.offsetParent) return;
    // Other fields have their own use for this key.
    if (event.target !== document.body && !panel.contains(event.target)) return;
    if (document.querySelector("[popover]:popover-open, dialog[open]")) return;
    event.preventDefault();
    closeSide();
  });
  // A page that loaded again has lost its panel.
  core.invoke("close_side").catch(console.error);
  void event.listen("asc:side", ({ payload: { id, text, steps } }) => {
    // The panel closed before Asc began to answer.
    if (!open) return void core.invoke("close_side").catch(console.error);
    if (open.live?.id !== id) return;
    if (steps) follow(() => {
      open.live.steps = steps;
      drawSteps(open.live, true);
    });
    if (text === undefined) return;
    open.live.text = text;
    draw(open.live);
  });
}
