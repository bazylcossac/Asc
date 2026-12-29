import { t, told } from "./i18n.js";
import { markdown } from "./markdown.js";
import { icon, node } from "./providers.js";

const form = document.querySelector("#question");
const apple = navigator.platform.startsWith("Mac");
/** What Asc calls a question that the model gave no name. */
const names = ["Question", "Private value"];
let card;

function button(className, label, onclick, ...children) {
  const item = node("button", className, ...children);
  item.type = "button";
  item.onclick = onclick;
  if (label) {
    item.title = label;
    item.setAttribute("aria-label", label);
  }
  return item;
}

/** What the user is asked to allow. */
const actions = {
  command: ["terminal", t("Run this command?")],
  change: ["rename", t("Make this change?")],
  read: ["search", t("Read this?")],
  web: ["open", t("Use the web for this?")],
  tool: ["settings", t("Use this tool?")],
};

const current = () => ({ question: card.pending.questions[card.index], entry: card.entries[card.index] });

function answerOf(question, { picked, text }) {
  const own = question.secret ? text : text.trim();
  if (question.multiSelect) return [...picked, ...(own ? [own] : [])];
  return own ? [own] : [...picked];
}

/** Shows the pending question instead of the composer. Typed answers survive a redraw. */
export function showQuestion(pending, actions) {
  ascThemes.guard(!!pending?.questions.some(({ approval, secret }) => approval || secret));
  form.hidden = !pending;
  if (!pending) return clear();
  if (card?.pending.id === pending.id) return;
  clear();
  card = { pending, actions, index: 0, busy: false, entries: pending.questions.map(() => ({ picked: new Set(), text: "" })) };
  draw(true);
}

function clear() {
  clearTimeout(card?.timer);
  card = undefined;
  // An emptied field also keeps the browser from offering to save a password.
  for (const input of form.querySelectorAll("input")) input.value = "";
  form.replaceChildren();
}

async function send(answers) {
  if (card.busy) return;
  const sent = card;
  sent.busy = true;
  clearTimeout(sent.timer);
  for (const control of form.querySelectorAll("button, input")) control.disabled = true;
  try {
    await sent.actions.answer(sent.pending.id, answers);
  } catch (error) {
    if (card !== sent) return;
    sent.busy = false;
    draw(true);
    form.append(node("p", "failed small", told(error)));
  }
}

function advance() {
  // Only the button itself allows an action.
  if (current().question.approval) return;
  const { question, entry } = current();
  if (!answerOf(question, entry).length) return;
  if (card.index < card.pending.questions.length - 1) {
    const inChoices = document.activeElement?.closest(".choices");
    card.index++;
    draw(inChoices ? "choices" : true);
  } else {
    void send(card.pending.questions.map((item, index) => answerOf(item, card.entries[index])));
  }
}

function pick(index) {
  const { question, entry } = current();
  const option = question.options[index];
  if (!option || card.busy) return;
  const { picked } = entry;
  clearTimeout(card.timer);
  if (question.multiSelect) {
    if (!picked.delete(option.label)) picked.add(option.label);
  } else {
    picked.clear();
    picked.add(option.label);
    entry.text = "";
    form.querySelector(".own-answer").value = "";
    card.timer = setTimeout(advance, 200);
  }
  update();
}

function update() {
  const { question, entry } = current();
  for (const [index, row] of form.querySelectorAll(".choice").entries()) {
    const chosen = entry.picked.has(question.options[index].label) && (question.multiSelect || !entry.text.trim());
    row.setAttribute("aria-pressed", String(chosen));
  }
  form.querySelector("[type=submit]").disabled = !answerOf(question, entry).length;
}

/** A click meant for the previous action must not allow this one. */
const READ_MS = 1000;

/** Turns `allow` on once the user had time to read and has seen the end of the action. */
function allowAfterReading(allow, code, hint) {
  const shown = card;
  let waited = false;
  let seen = false;
  const look = () => {
    if (card !== shown || !code.isConnected || !code.clientHeight) return;
    // The time counts from the moment when the action is on the screen.
    shown.timer ??= setTimeout(() => { waited = true; look(); }, READ_MS);
    seen ||= code.scrollHeight - code.clientHeight - code.scrollTop < 8;
    hint.hidden = seen;
    if (!shown.busy) allow.disabled = !waited || !seen;
  };
  code.onscroll = look;
  new ResizeObserver(look).observe(code);
}

/** One action that waits for a yes. Enter does nothing here, because it could belong to a message in progress. */
function drawApproval({ action, detail, folder, reason, review }) {
  const [symbol, title] = actions[action];
  const lines = detail.split("\n").map((line) => {
    const sign = action === "change" && { "+": "added", "-": "removed" }[line[0]];
    return node("span", sign || "", line + "\n");
  });
  const code = node("pre", "approval-detail", ...lines);
  code.tabIndex = 0;
  code.setAttribute("aria-label", title);
  const body = node("div", "question-body", code);
  if (folder) body.append(node("div", "muted small", t("Folder: {folder}", { folder })));
  if (reason) body.append(node("div", "muted small", t("The model says: {reason}", { reason })));
  if (review) body.append(node("div", "muted small", t("The reviewer says: {reason}", { reason: review })));
  const hint = node("div", "muted small", t("Scroll to the end to allow this."));
  hint.hidden = true;
  body.append(hint);
  const allow = button("button primary", "", () => send([["allow"]]), t("Allow"));
  allow.disabled = true;
  const buttons = node("div", "question-actions",
    button("button", "", card.actions.stop, t("Stop")),
    button("button", "", () => send(null), t("Don’t allow")),
    allow);
  form.replaceChildren(node("div", "question-head", icon(symbol), node("strong", "", title)), body, node("div", "question-foot", buttons));
  form.classList.remove("secret");
  form.classList.add("approval");
  clearTimeout(card.timer);
  card.timer = undefined;
  allowAfterReading(allow, code, hint);
  if (!document.querySelector("dialog[open]")) code.focus({ preventScroll: true });
}

function draw(focus) {
  const { questions } = card.pending;
  const { question, entry } = current();
  if (question.approval) return drawApproval(question.approval);
  form.classList.remove("approval");
  const { secret } = question;
  const last = card.index === questions.length - 1;

  const head = node("div", "question-head", icon(secret ? "key" : "question"), node("strong", "", names.includes(question.header) ? t(question.header) : question.header || t("Question")));
  if (secret) {
    head.append(node("span", "private", icon("shield"), t("Hidden from the model")));
  } else {
    if (questions.length > 1) head.append(node("span", "muted small", `${card.index + 1}/${questions.length}`));
    head.append(button("icon-button", t("Skip without answering"), () => send(null), icon("close")));
  }

  const body = node("div", "question-body");
  // The reason for a private value stays plain text, so it cannot hide a link.
  body.append(node("div", secret ? "muted" : "markdown", ...(secret ? [question.question] : markdown(question.question))));
  if (secret) body.append(node("p", "muted small", t("Asc keeps the value until you quit and fills it in when you copy code from the reply.")));
  if (question.options.length) {
    const rows = question.options.map((option, index) => {
      const text = node("span", "", node("strong", "", option.label));
      if (option.description && option.description !== option.label) text.append(node("small", "", option.description));
      const row = button("choice", "", () => pick(index), node("i", question.multiSelect ? "box" : "dot"), text);
      if (index < 9) row.append(node("kbd", "", String(index + 1)));
      return row;
    });
    const group = node("div", "choices", ...rows);
    group.setAttribute("role", "group");
    group.setAttribute("aria-label", question.question);
    body.append(group);
  }

  const input = node("input", "own-answer");
  input.type = secret ? "password" : "text";
  input.autocomplete = "off";
  input.spellcheck = !secret;
  input.maxLength = 4000;
  input.value = entry.text;
  input.placeholder = secret ? t("Paste or type the value") : question.options.length ? t("Or type your own answer") : t("Type your answer");
  input.setAttribute("aria-label", secret ? question.header : t("Your own answer"));
  input.oninput = () => {
    clearTimeout(card.timer);
    entry.text = input.value;
    update();
  };
  const field = node("div", "own-field", input);
  if (secret) {
    const eye = button("icon-button", t("Show value"), () => {
      const show = input.type === "password";
      input.type = show ? "text" : "password";
      eye.replaceChildren(icon(show ? "eye-off" : "eye"));
      eye.title = show ? t("Hide value") : t("Show value");
      eye.setAttribute("aria-label", eye.title);
      input.focus();
    }, icon("eye"));
    field.append(eye);
  }

  const actions = node("div", "question-actions");
  if (card.index) actions.append(button("button", "", () => { clearTimeout(card.timer); card.index--; draw(true); }, t("Back")));
  if (secret) actions.append(button("button", "", () => send(null), t("Decline")));
  else actions.append(button("button", "", card.actions.stop, t("Stop")));
  const submit = node("button", "button primary", secret ? t("Save securely") : last ? t("Send") : t("Next"));
  submit.type = "submit";
  actions.append(submit);

  form.replaceChildren(head, body, node("div", "question-foot", field, actions));
  form.classList.toggle("secret", secret);
  form.style.setProperty("--alt", apple ? '"⌥"' : '"Alt "');
  update();
  if (focus && !document.querySelector("dialog[open]")) {
    // Keys typed while a question appears must not pick an option, so focus starts in the field.
    const inChoices = focus === "choices" && form.querySelector(".choice[aria-pressed=true], .choice");
    (inChoices || input).focus({ preventScroll: true });
  }
}

form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (!card || card.busy) return;
  clearTimeout(card.timer);
  advance();
});

document.addEventListener("keydown", (event) => {
  if (!card || current().question.approval || !form.offsetParent || event.ctrlKey || event.metaKey || event.repeat || document.querySelector("dialog[open], [popover]:popover-open")) return;
  const { target } = event;
  const own = form.querySelector(".own-answer");
  const typing = target.matches("input, textarea, select");
  // A bare digit types in the answer field, so Alt selects there.
  if (typing ? target === own && event.altKey : !event.altKey) {
    const digit = Number(/^(?:Digit|Numpad)([1-9])$/.exec(event.code)?.[1]);
    if (digit && digit <= current().question.options.length) {
      event.preventDefault();
      return pick(digit - 1);
    }
  }
  if (!typing && !event.altKey && event.key.length === 1 && event.key !== " ") own.focus();
});

/** Questions already answered in this reply. */
export function answeredList(items) {
  return node("ul", "answered", ...items.map(({ question, answer }) =>
    node("li", "", node("span", "", question), node("strong", answer == null ? "muted" : "", answer == null ? t("Skipped") : ["Saved privately", "Allowed", "Not allowed"].includes(answer) ? t(answer) : answer))));
}
