import { locale, t, told } from "./i18n.js";
import { icon, info, modelOf, node, providerName } from "./providers.js";
import { longestLimit, resetOf } from "./resets.js";

/** Threads whose last reply ended because of a limit. Asc keeps them and goes on with them. */
const { core } = window.__TAURI__;
const area = document.querySelector("#limit");
/** By thread. A page in the browser has none of this. */
let limits;
let page;
let timer;
const now = () => Date.now() / 1000;

export const setupLimits = (use) => { page = use; };
export const takeLimits = (state) => { limits = state.limits; };
export const limitOf = (id) => limits?.[id];
/** The line in the thread says it all, unless only the error of the provider tells what to do. */
export const explains = (id) => !!(limitOf(id)?.resetsAt || limitOf(id)?.continuesAt);

/** The hour, with the day when it is not today, and with the date when the day could be this one too. */
function timeOf(seconds) {
  const time = new Date(seconds * 1000);
  const today = time.toDateString() === new Date().toDateString();
  const date = seconds - now() > 6 * 86400 && { day: "numeric", month: "short" };
  return time.toLocaleString(locale(), { hour: "2-digit", minute: "2-digit", ...(!today && { weekday: "short", ...date }) });
}

/** When the thread can go on: after the used up limits of its model, as far as they are known. */
function resetFor({ id, provider }, model) {
  const { id: name = model, resolved, name: title } = modelOf(provider, model) || {};
  const longest = longestLimit(provider, info(provider).limits || [], [name, resolved, title], now());
  return Math.max(longest ? resetOf(longest) : 0, limitOf(id)?.resetsAt || 0);
}

const snooze = (id, reset) => core.invoke("snooze_until_reset", { conversationId: id, reset: Math.ceil(reset) });

/** The first choice of the snooze menu while a limit is used up. */
export function resetItem(thread, model) {
  const reset = limits ? resetFor(thread, model) : 0;
  if (reset <= now()) return [];
  return [{ label: t("Until the limit resets"), note: timeOf(reset), run: () => snooze(thread.id, reset).catch(page.error) }];
}

function action(label, run, title = "") {
  const button = node("button", "button secondary", label);
  button.type = "button";
  button.title = title;
  button.onclick = async () => {
    button.disabled = true;
    try {
      await run();
    } catch (error) {
      page.error(error);
    }
    button.disabled = false;
  };
  return button;
}

/** What Asc says about the limit, and what the user can do. */
function parts(thread, { limit, resetsAt, continuesAt, gaveUp }, { resends, queued }) {
  const { id, provider } = thread;
  const invoke = (command) => () => {
    page.asked(id);
    return core.invoke(command, { conversationId: id });
  };
  const waits = resetsAt > now();
  const name = limit && limit.split(" · ").map(told).join(" · ");
  const lines = [];
  if (resetsAt && !waits && !continuesAt) lines.push(t("The limit has reset"));
  else lines.push([t("{provider} is out of usage", { provider: providerName(provider) }), name, waits && t("resets {time}", { time: timeOf(resetsAt) })].filter(Boolean).join(" · "));
  if (gaveUp) lines.push(t("Asc tried several times and stopped."));
  else if (!resetsAt && !continuesAt) lines.push(t("{provider} does not say when the limit resets.", { provider: providerName(provider) }));
  if (continuesAt) {
    lines.push(continuesAt <= now() ? t("Asc continues in a moment.")
      : queued ? t("Asc continues at {time}, and then the queue goes on.", { time: timeOf(continuesAt) })
      : t("Asc continues at {time}.", { time: timeOf(continuesAt) }));
  }
  const buttons = [];
  if (waits && !(thread.snoozedUntil > now())) buttons.push(action(t("Snooze until reset"), () => snooze(id, resetsAt)));
  const how = resends ? t("Asc sends your question again.") : t("Asc asks the model to continue where it stopped.");
  if (continuesAt) buttons.push(action(t("Cancel"), invoke("cancel_continue"), t("Do not continue by itself")));
  else if (resetsAt) buttons.push(action(waits ? t("Continue at reset") : t("Continue now"), invoke("continue_at_reset"), how));
  return { lines, buttons };
}

/** Draws the line under the open thread. `state` is what the page knows about its messages. */
export function renderLimit(thread, state) {
  clearTimeout(timer);
  const limit = thread && !state.running && limitOf(thread.id);
  area.hidden = !limit;
  if (!limit) return void area.replaceChildren();
  const { lines, buttons } = parts(thread, limit, state);
  const key = JSON.stringify([thread.id, lines, buttons.map(({ textContent, title }) => [textContent, title])]);
  // The same line stays, so a screen reader reads it once and a button keeps the focus.
  if (area.dataset.key !== key || !area.children.length) {
    area.dataset.key = key;
    const text = node("div", "limit-text", ...lines.map((line) => node("span", "", line)));
    area.replaceChildren(node("div", "notice", icon("snooze"), text, node("div", "limit-actions", ...buttons)));
  }
  // Timers stop while the computer sleeps, so this looks at least every minute.
  const next = [limit.resetsAt, limit.continuesAt].filter((time) => time > now()).sort((a, b) => a - b)[0];
  if (next) timer = setTimeout(() => page.redraw(), Math.min(60_000, (next - now()) * 1000 + 50));
}
