import { fileList } from "./files.js";
import { t } from "./i18n.js";
import { copyButton } from "./markdown.js";
import { icon, node } from "./providers.js";
import { splitQuote, withQuote } from "./quote.js";
import { loadImage } from "./timeline.js";

/**
 * An earlier question of a thread, opened in its place to be asked again. The thread keeps
 * everything until Asc says that the model answers the new question.
 */
const transcript = document.querySelector("#transcript");
const prompt = document.querySelector("#prompt");
/** One open question for each thread. */
const editors = new Map();
let page;

/** `send` asks the question again, and `changed` draws the thread and the message field. */
export const setupEditing = (use) => { page = use; };
export const isEditing = () => editors.size > 0;
export const stopEditing = (id) => editors.delete(id);

/** The editor of a question. It closes when the thread has another message in its place. */
export function editorOf(id, index, message) {
  const editor = editors.get(id);
  if (editor?.index !== index) return;
  if (editor.message.id === message.id && editor.message.text === message.text) return editor;
  editors.delete(id);
}

function button(name, label, run) {
  const item = node("button", name, label);
  item.type = "button";
  item.onclick = run;
  return item;
}

/** Copy and edit, next to a question. */
export function questionActions(id, index, message, canEdit) {
  const { text } = splitQuote(message.text);
  const actions = node("div", "question-actions", ...(text ? [copyButton(() => text, t("Copy question"))] : []));
  if (canEdit) {
    const edit = button("icon-button edit-question", icon("rename"), () => open(id, index, message));
    edit.title = t("Edit question");
    edit.setAttribute("aria-label", edit.title);
    actions.append(edit);
  }
  return actions;
}

/** Something that the question keeps, with a button that takes it out. */
function attachment(editor, content, label, take) {
  const remove = button("icon-button", icon("close"), () => {
    take();
    item.remove();
    editor.update();
    editor.field.focus();
  });
  remove.title = label;
  remove.setAttribute("aria-label", label);
  const item = node("div", "attached", content, remove);
  return item;
}

function picture(id) {
  const image = node("img");
  image.alt = t("Attached screenshot");
  loadImage(id).then((source) => { image.src = source; }, () => image.replaceWith(t("Image unavailable")));
  return image;
}

function close(id, index) {
  editors.delete(id);
  page.changed();
  transcript.children[index]?.querySelector(".edit-question")?.focus({ preventScroll: true });
}

function open(id, index, message) {
  const { quote, text } = splitQuote(message.text);
  const field = node("textarea");
  field.rows = 1;
  field.value = text;
  field.maxLength = prompt.maxLength;
  field.setAttribute("aria-label", t("Edit question"));
  const note = node("p", "edit-note small");
  note.setAttribute("role", "status");
  const send = button("button primary", t("Send"), () => {
    if (send.disabled) return;
    editors.delete(id);
    const { imageIds, files } = editor;
    void page.send(id, editor, { text: withQuote(quote, field.value).trim(), imageIds, files });
  });
  const editor = {
    index,
    message,
    field,
    imageIds: message.imageIds,
    files: message.files || [],
    /** `state` says what the thread allows and what sending would take away. */
    update(state = editor.state) {
      editor.state = state;
      const { busy, ready, later, acts } = state;
      const lines = [
        // The reply to this question goes away in any case.
        later.some(({ role }) => role === "user") && t("The {count} messages after this question will be removed.", { count: later.length }),
        acts && later.length && t("Files that were already changed and commands that already ran stay as they are."),
        busy && t("Wait until the reply ends and the queue is empty."),
      ].filter(Boolean).join(" ");
      if (note.textContent !== lines) note.textContent = lines;
      note.hidden = !lines;
      send.disabled = busy || !ready || (!field.value.trim() && !editor.imageIds.length && !editor.files.length);
      field.style.height = "auto";
      field.style.height = field.scrollHeight + "px";
    },
  };
  const pictures = editor.imageIds.map((image) => attachment(editor, picture(image), t("Remove image"), () => {
    editor.imageIds = editor.imageIds.filter((other) => other !== image);
  }));
  const files = editor.files.map((file) => attachment(editor, fileList([file]), t("Remove file"), () => {
    editor.files = editor.files.filter((other) => other !== file);
  }));
  const item = editor.node = node("article", "message user editing");
  item.setAttribute("aria-label", t("Edit question"));
  if (pictures.length) item.append(node("div", "message-images", ...pictures));
  if (files.length) item.append(node("div", "message-files", ...files));
  if (quote) item.append(node("blockquote", "quoted", quote));
  item.append(field, note, node("div", "actions", button("button secondary", t("Cancel"), () => close(id, index)), send));
  field.oninput = () => editor.update();
  item.onkeydown = (event) => {
    if (event.isComposing) return;
    if (event.key === "Escape") {
      // The overlay would close with the same key.
      event.preventDefault();
      event.stopPropagation();
      close(id, index);
    } else if (event.key === "Enter" && !event.shiftKey && event.target === field) {
      event.preventDefault();
      send.click();
    }
  };
  reopen(id, editor);
  field.focus();
  field.setSelectionRange(text.length, text.length);
}

/** Also brings a question back that could not be sent. */
export function reopen(id, editor) {
  editors.set(id, editor);
  page.changed();
}

/** Tells the open editor of a thread what changed around it. */
export function updateEditor(id, state) {
  const editor = editors.get(id);
  if (editor) editor.update(state(editor.index));
}
