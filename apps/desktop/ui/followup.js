/**
 * One predicted next question in the empty message field. Asc offers it after a reply, and this
 * page asks for it only while the user can see the thread and has not written anything.
 */
import { canSend, isChecking, outOfUsage, refreshProviders } from "./providers.js";

const { core, event } = window.__TAURI__;
const field = document.querySelector("#prompt");
const area = document.querySelector("#followup");
/** The last reply of the open thread: first offered, then `asked`, and in the end with a `text`. */
let current = null;
let page;

/** The choice stays on this computer. A server from before it would refuse it with every other setting. */
export const predicting = () => localStorage.getItem("followup") !== "off";
export function setPredicting(on) {
  localStorage.setItem("followup", on ? "on" : "off");
  updateFollowup();
}

/** The settings, a question of the model and a folded card cover the field. */
const covered = () => !field.offsetParent;

function draw() {
  const show = !!current?.text;
  area.hidden = !show;
  if (show) area.querySelector("span").textContent = current.text;
  if (show) field.setAttribute("aria-describedby", "followup-text");
  else field.removeAttribute("aria-describedby");
}

function forget() {
  const { id, asked, text } = current;
  current = null;
  if (asked && !text) core.invoke("stop_followup", { conversationId: id }).catch(console.error);
}

async function request() {
  const asked = current;
  asked.asked = true;
  try {
    // Asc knows better whether this window is in sight. A later focus tries again.
    if (!await core.invoke("suggest_followup", { conversationId: asked.id })) asked.asked = false;
    else if (current === asked && !asked.text) current = null;
  } catch (error) {
    console.warn("No next question:", error);
    if (current === asked) current = null;
  }
}

/** Runs after every change of the thread, the draft, the reply or the providers. */
export function updateFollowup() {
  if (current) {
    const { id, asked, text } = current;
    const answering = page.answering();
    if (!predicting() || id !== page.thread() || !page.empty() || (answering && (asked || text))) forget();
    else if (!asked && !text && !answering && !covered() && !isChecking() && canSend(page.provider()) && !outOfUsage(page.provider())) void request();
  }
  draw();
}

function accept() {
  const { text } = current;
  current = null;
  draw();
  page.accept(text);
}

/** `thread`, `provider`, `answering` and `empty` describe the open thread and its draft, and `accept` fills the field. */
export function setupFollowup(use) {
  page = use;
  area.querySelector("button").onclick = accept;
  // Before the overlay, which switches cards with Tab.
  document.addEventListener("keydown", (event) => {
    if (event.key !== "Tab" || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey || event.isComposing) return;
    // A dictation fills the field on its own.
    if (!current?.text || field.readOnly || covered() || !event.target.matches("body, #prompt") || document.querySelector("[popover]:popover-open, dialog[open]")) return;
    event.preventDefault();
    accept();
  }, true);
  void event.listen("asc:followup", ({ payload: { conversationId: id, text } }) => {
    if (!predicting() || id !== page.thread() || !page.empty()) return;
    if (text) {
      if (page.answering()) return;
      current = { id, text };
    } else {
      current = { id };
      // This reply may have used up the limit.
      refreshProviders([page.provider()]);
    }
    updateFollowup();
  });
  window.addEventListener("focus", updateFollowup);
  // Another window changed the choice.
  window.addEventListener("storage", (event) => { if (event.key === "followup") updateFollowup(); });
  // The field can be seen again.
  new ResizeObserver(updateFollowup).observe(field);
}
