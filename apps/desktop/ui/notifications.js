/** The switches for notifications, and which thread this window shows. Rust sends them. */
import { t, told } from "./i18n.js";

const { core } = window.__TAURI__;
const ask = (name, args) => core.invoke(name, args);
const find = (selector) => document.querySelector(selector);
const replies = find("#notify-replies");
const questions = find("#notify-questions");
const blocked = find("#notify-blocked");
const result = find("#notify-result");
const platform = navigator.platform;

let open = null;
let covered = false;
let reported = null;
/** Asc does not notify about the thread that the user has in front of them. */
export function noteThread(id = open) {
  open = id;
  const shown = covered ? null : open;
  if (shown === reported) return;
  reported = shown;
  ask("view_thread", { thread: shown }).catch(console.error);
}

const place = platform.startsWith("Mac")
  ? t("macOS blocks notifications from Asc. Allow them in System Settings → Notifications → Asc Desktop.")
  : platform.startsWith("Win")
    ? t("Windows blocks notifications from Asc. Allow them in Settings → System → Notifications.")
    : t("Your system does not show notifications from Asc. Check its notification settings.");
function showPermission(permission) {
  blocked.hidden = permission !== "blocked" || !(replies.checked || questions.checked);
  find("#notify-place").textContent = blocked.hidden ? "" : place;
  // Linux has no common address for these settings.
  find("#notify-open").hidden = !/^(Mac|Win)/.test(platform);
}
const checkPermission = () => ask("notification_permission").then(showPermission).catch(console.error);

let saving = 0;
export function showNotifications(choice) {
  if (saving || !choice) return;
  replies.checked = choice.replies;
  questions.checked = choice.questions;
}

async function save(event) {
  result.textContent = "";
  saving++;
  try {
    showPermission(await ask("set_notifications", { choice: { replies: replies.checked, questions: questions.checked } }));
  } catch (error) {
    event.target.checked = !event.target.checked;
    result.textContent = told(error);
  } finally {
    saving--;
  }
}
replies.addEventListener("change", save);
questions.addEventListener("change", save);
find("#notify-open").onclick = () => ask("open_notification_settings").catch((error) => { result.textContent = told(error); });

let inGeneral = false;
document.addEventListener("settings-opened", ({ detail }) => {
  covered = true;
  noteThread();
  inGeneral = detail === "general";
  result.textContent = "";
  if (inGeneral) void checkPermission();
});
document.addEventListener("settings-closed", () => {
  covered = inGeneral = false;
  noteThread();
});
// The user comes back from the settings of the system.
window.addEventListener("focus", () => { if (inGeneral) void checkPermission(); });
