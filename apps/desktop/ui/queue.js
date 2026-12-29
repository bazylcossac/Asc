import { fileList, MAX_FILES } from "./files.js";
import { t } from "./i18n.js";
import { icon, modelName, node } from "./providers.js";
import { joinMessages, splitQuote } from "./quote.js";
import { loadImage } from "./timeline.js";

/** Messages that wait for the reply of their thread. Asc keeps them and sends them on its own. */
const { core } = window.__TAURI__;
const area = document.querySelector("#queue");
/** By thread. A page without them, as in the browser, sends one message at a time. */
let queues;
let page;
let drawn = { id: null, items: new Map() };

/** `draft` gives the draft of a thread, and `changed` shows it after a message came back to it. */
export const setupQueue = (use) => { page = use; };
export const takeQueues = (state) => { queues = state.queues; };
export const canQueue = () => !!queues;
export const queueOf = (id) => queues?.[id];

/** The queued message whose turn has begun, as a message of the thread that does not have it yet. */
export function startingMessage(id, saved) {
  const first = queueOf(id)?.messages[0];
  if (!first?.starting || saved.some((message) => message.id === first.id)) return [];
  return [{ role: "user", text: first.text, imageIds: first.imageIds, files: first.files }];
}

async function edit(id, message) {
  const back = splitQuote(message.text);
  const joined = joinMessages({ ...back, images: message.imageIds, files: message.files }, page.draft(id));
  if (joined.text.length > page.limits.text || joined.images.length > page.limits.images || joined.files.length > MAX_FILES) {
    throw t("Send or shorten the message you are writing first.");
  }
  const { images, files, model, effort } = await core.invoke("edit_queued", { conversationId: id, id: message.id });
  const draft = page.draft(id);
  const empty = !draft.text.trim() && !draft.images.length && !draft.files.length && !draft.quote;
  Object.assign(draft, joinMessages({ ...back, images, files }, draft), empty && { model, effort, picked: Date.now() });
  page.changed(id);
}

function action(label, run) {
  const button = node("button", "queued-action", label);
  button.type = "button";
  let busy = false;
  button.onclick = async () => {
    // A second click must not reach a message that is already gone.
    if (busy) return;
    busy = true;
    try {
      await run();
    } catch (error) {
      page.error(error);
    }
    busy = false;
  };
  return button;
}

function entry(id, message, asking) {
  const { quote, text } = splitQuote(message.text);
  const bubble = node("article", "message user queued");
  bubble.setAttribute("aria-label", t("Queued message"));
  if (message.imageIds.length) {
    bubble.append(node("div", "message-images", ...message.imageIds.map((image) => {
      const picture = node("img");
      picture.alt = t("Attached screenshot");
      loadImage(image).then((source) => { picture.src = source; }, () => picture.replaceWith(t("Image unavailable")));
      return picture;
    })));
  }
  if (message.files.length) bubble.append(fileList(message.files));
  if (quote) bubble.append(node("blockquote", "quoted", quote));
  if (text) bubble.append(node("div", "message-text", text));
  const details = node("footer", "queued-details", icon("snooze"), node("span", "", t("Waiting")));
  if (message.model) {
    const model = node("span", "", modelName(page.provider(), message.model));
    model.dataset.model = message.model;
    details.append(model);
  }
  const back = action(t("Edit"), () => edit(id, message));
  // The question of the model covers the message field.
  back.disabled = asking;
  details.append(back, action(t("Remove"), () => core.invoke("remove_queued", { conversationId: id, id: message.id })));
  return node("div", "queued-item", bubble, details);
}

/** Draws what waits at the end of the open thread. */
export function renderQueue(id, asking) {
  const queue = queueOf(id);
  const waiting = queue?.messages.filter(({ starting }) => !starting) || [];
  const same = drawn.id === id;
  const items = new Map();
  for (const message of waiting) {
    const key = JSON.stringify([message, asking]);
    const old = same && drawn.items.get(message.id);
    const item = old?.key === key ? old : { key, node: entry(id, message, asking) };
    if (same && !old) item.node.classList.add("enter");
    items.set(message.id, item);
  }
  drawn = { id, items };
  const nodes = [...items.values()].map((item) => item.node);
  if (waiting.length && queue.paused) {
    const old = same && area.querySelector(".queue-paused");
    const resume = action(t("Resume"), () => {
      page.resumed(id);
      return core.invoke("resume_queue", { conversationId: id });
    });
    resume.className = "button secondary";
    const line = old || node("div", "notice queue-paused", node("span", "", t("The queue is paused")), resume);
    line.setAttribute("role", "status");
    nodes.unshift(line);
  }
  const hadFocus = area.contains(document.activeElement);
  // Unchanged messages stay in the page, so their pictures do not blink.
  for (const child of [...area.children]) if (!nodes.includes(child)) child.remove();
  for (const [index, item] of nodes.entries()) if (area.children[index] !== item) area.insertBefore(item, area.children[index] || null);
  area.hidden = !nodes.length;
  if (hadFocus && !area.contains(document.activeElement)) page.focus();
}
