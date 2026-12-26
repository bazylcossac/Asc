import { locale, t, told } from "./i18n.js";
import { copyButton } from "./markdown.js";

const { core, event } = window.__TAURI__;
const find = (selector) => document.querySelector(selector);
const names = { codex: "Codex", claude: "Claude Code" };
const accountNames = { codex: "ChatGPT", claude: "Claude" };
const loginCommands = { codex: "codex login", claude: "claude auth login" };
/** The official installer for this system, the same text that Asc runs. */
const installCommands = {};
const labels = {
  missing: "Not detected", signedOut: "Signed out", otherAuth: "Other login",
  unavailable: "Unavailable", checking: "Checking…", connected: "Signed in",
};
const status = new Map();
const checking = new Set();
/** What to read when an installer fails. */
const guides = { codex: "https://learn.chatgpt.com/docs/codex/cli", claude: "https://code.claude.com/docs/en/setup" };
const signingIn = new Set();
/** The latest installer output for each CLI being installed. */
const installing = new Map();
const notices = new Map();
const shownEmails = new Set();
const expandedAccounts = new Set();
let checkedAt = 0;

export const providers = Object.keys(names);
export const providerName = (key) => names[key];
export const info = (key) => status.get(key) || { state: "checking", models: [] };
export const canSend = (key) => info(key).state === "connected";
export const isChecking = () => checking.size > 0;

export function icon(name, className = "icon") {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", className);
  svg.setAttribute("aria-hidden", "true");
  const use = document.createElementNS("http://www.w3.org/2000/svg", "use");
  use.setAttribute("href", "#i-" + name);
  svg.append(use);
  return svg;
}
export const logo = (key) => icon(key, "icon logo " + key);

export function node(tag, className = "", ...children) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  item.append(...children);
  return item;
}

export function modelOf(key, id) {
  const { models = [] } = info(key);
  return id ? models.find((model) => model.id === id || model.resolved === id) : models.find((model) => model.isDefault);
}
export const modelName = (key, id) => modelOf(key, id)?.name || id || names[key];

export function effortName(effort) {
  return t(effort === "xhigh" ? "Extra high" : effort[0].toUpperCase() + effort.slice(1));
}

export function planName(key) {
  const { state, plan } = info(key);
  if (state !== "connected" || !plan) return t(labels[state]);
  return plan.replace(/[_-]/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function formatTokens(count) {
  if (count < 1000) return String(count);
  if (count < 999_500) return (count / 1000).toFixed(count < 9950 ? 1 : 0).replace(".0", "") + "k";
  return (count / 1e6).toFixed(1).replace(".0", "") + "M";
}
export function formatCost(cost) {
  if (cost > 0 && cost < 0.01) return "<$0.01";
  return "≈ $" + cost.toFixed(2);
}

const resetTime = (limit) => typeof limit.resetsAt === "number" ? limit.resetsAt * 1000 : Date.parse(limit.resetsAt);
// A window that has already reset since the last check is full again.
const percentLeft = (limit) => resetTime(limit) <= Date.now() ? 100 : Math.round(Math.max(0, 100 - limit.usedPercent));
const tone = (left) => left <= 10 ? "low" : left <= 25 ? "warn" : "";

function resetsIn(limit) {
  const minutes = Math.ceil((resetTime(limit) - Date.now()) / 60_000);
  if (!(minutes > 0)) return "";
  if (minutes < 60) return t("Resets in {minutes}m", { minutes });
  if (minutes < 1440) return t("Resets in {hours}h {minutes}m", { hours: Math.floor(minutes / 60), minutes: minutes % 60 });
  return t("Resets in {days}d {hours}h", { days: Math.floor(minutes / 1440), hours: Math.floor(minutes % 1440 / 60) });
}

/** The label, hairline and value row shared by limits and the context window. */
export function meter(label, percent, value, state = "", title = "") {
  const fill = node("span");
  fill.style.width = `${Math.min(100, percent)}%`;
  const row = node("div", "meter " + state, node("span", "meter-label", label), node("span", "track", fill), node("span", "meter-value", value));
  row.title = title;
  return row;
}

/** The app names a limit in English, sometimes with a model: "Weekly · Opus". */
const limitName = ({ label }) => label.split(" · ").map(told).join(" · ");
const leftText = (left) => t("{percent}% left", { percent: left });

export function limitRows(key) {
  return (info(key).limits || []).map((limit) => {
    const left = percentLeft(limit);
    return meter(limitName(limit), left, leftText(left), tone(left), resetsIn(limit));
  });
}

/** Set when the plan has nothing left, with the time it comes back if known. */
export function outOfUsage(key) {
  const { limits, exhausted } = info(key);
  const spent = (limits || []).filter((limit) => percentLeft(limit) === 0);
  if (!spent.length && !(exhausted && !limits?.length)) return null;
  // Every spent window has to reset before the plan works again.
  const last = Math.max(...spent.map(resetTime));
  return { reset: Number.isFinite(last) ? new Date(last).toLocaleString(locale(), {
    hour: "2-digit", minute: "2-digit", ...(last - Date.now() > 43_200_000 ? { weekday: "short", day: "numeric", month: "short" } : {}),
  }) : "" };
}

function limitDetail(limit) {
  const left = percentLeft(limit);
  const row = meter(limitName(limit), left, leftText(left), tone(left));
  const remaining = resetTime(limit) - Date.now();
  if (limit.windowMinutes && remaining > 0) {
    const mark = node("i");
    mark.style.left = `${Math.min(100, remaining / limit.windowMinutes / 600)}%`;
    row.querySelector(".track").append(mark);
    mark.title = t("The line shows where even spending would be.");
  }
  row.append(node("span", "meter-reset", resetsIn(limit)));
  return row;
}

let historyUsage = () => ({ replies: 0, tokens: 0, cost: 0, unpriced: false });
export function setHistoryUsage(read) {
  historyUsage = read;
}

function accountDetails(key, line) {
  const { version, email } = info(key);
  const details = node("div", "account-details", line);
  details.id = "details-" + key;
  details.hidden = !expandedAccounts.has(key);
  if (email) {
    const reveal = node("button", "email");
    reveal.type = "button";
    function showEmail(shown) {
      reveal.textContent = shown ? email : t("Show account");
      reveal.setAttribute("aria-label", shown ? t("Hide {email}", { email }) : t("Show account"));
      reveal.classList.toggle("hidden-email", !shown);
    }
    showEmail(shownEmails.has(key));
    reveal.onclick = () => {
      if (shownEmails.has(key)) shownEmails.delete(key);
      else shownEmails.add(key);
      showEmail(shownEmails.has(key));
    };
    line.append(reveal);
  }
  if (version) line.append(node("code", "", "CLI v" + version));
  const { replies, tokens, cost, unpriced } = historyUsage(key);
  if (replies) {
    const totals = node("div", "totals", node("span", "", t("On this device")),
      node("span", "", t("{count} replies", { count: replies })));
    if (tokens) totals.append(node("span", "", t("{tokens} tokens", { tokens: formatTokens(tokens) })));
    if (cost) totals.append(node("span", "", formatCost(cost) + (unpriced ? "+" : "")));
    details.append(totals);
    if (cost) details.append(node("p", "muted", t("Cost estimated at API list prices.")));
  }
  return details;
}

/** The way around when Asc cannot connect the CLI on its own. */
function otherWay(key, state) {
  const again = node("button", "button", checking.has(key) ? t("Checking…") : t("Check again"));
  again.type = "button";
  again.disabled = checking.has(key);
  again.onclick = () => refreshProviders([key]);
  if (state !== "missing") {
    return node("div", "command muted small", node("span", "", t("Or run") + " ", node("code", "", loginCommands[key])),
      copyButton(() => loginCommands[key], t("Copy command")), again);
  }
  const guide = node("button", "button", t("Install guide"));
  guide.type = "button";
  guide.onclick = () => core.invoke("open_link", { url: guides[key] }).catch(console.error);
  return node("div", "command muted small", installCommands[key]
    ? node("span", "", t("Runs the official installer") + " ", node("code", "", installCommands[key]))
    : node("span", "", t("Already installed it?")), ...(notices.has(key) ? [guide] : []), again);
}

/** What the installer or the sign-in reports right now. */
const progress = (key) => installing.get(key) || (signingIn.has(key) ? t("Finish signing in in your browser.") : notices.get(key));

/** The one action that makes a CLI usable: installing it or signing in. */
function setupButtons(key, look = "primary") {
  const { state } = info(key);
  if (!["missing", "signedOut", "otherAuth", "unavailable"].includes(state)) return [];
  const missing = state === "missing";
  const busy = (missing ? installing : signingIn).has(key);
  const text = missing ? busy ? t("Installing…") : t("Install") : busy ? t("Waiting…") : t("Sign in");
  const button = node("button", "button " + look, text);
  button.type = "button";
  if (!missing) button.dataset.login = key;
  button.setAttribute("aria-label", `${text}: ${names[key]}`);
  button.disabled = busy;
  button.onclick = () => missing ? install(key) : signIn(key);
  return [button];
}

/** The short form of an account card, for the sign-in screen. */
export function setupRow(key) {
  const { state } = info(key);
  const plan = planName(key);
  const ready = plan === t(labels.connected) ? t("Ready") : `${t("Ready")} · ${plan}`;
  const note = node("p", "note", progress(key) || (state === "connected" ? ready : plan));
  note.setAttribute("role", "status");
  const row = node("div", "setup-row", logo(key), node("div", "", node("strong", "", names[key]), note), ...setupButtons(key, "secondary"));
  row.dataset.provider = key;
  row.dataset.state = state;
  return row;
}

/** Shows how a provider is connected, and with `usage` also what is left of its plan. */
function accountCard(key, usage) {
  const { state, version, plan, limits } = info(key);
  const card = node("section", "card account-card");
  card.dataset.provider = key;
  card.dataset.state = state;
  const title = node("div", "account-title", node("strong", "", names[key]));
  if (state === "connected" && plan) title.append(node("span", "muted", planName(key)));
  if (state !== "connected" && version) title.append(node("code", "", "v" + version));
  const line = node("div", "status", {
    checking: t("Checking the local CLI…"),
    signedOut: t("Sign in with your {account} account.", { account: accountNames[key] }),
    otherAuth: t("The CLI uses another login, such as an API key. Sign in with {account} to use your plan.", { account: accountNames[key] }),
    missing: t("{provider} was not detected on this computer.", { provider: names[key] }),
    unavailable: t("Could not check {provider}. Update the CLI and check again.", { provider: names[key] }),
    connected: t("Signed in with {account}", { account: accountNames[key] }),
  }[state]);
  const identity = node("div", "", title);
  if (state !== "connected" || !usage) identity.append(line);
  const head = node("div", "account-head", logo(key), identity);
  head.append(...setupButtons(key));
  card.append(head);
  const note = progress(key);
  if (note) {
    const text = node("p", "muted small note", note);
    text.setAttribute("role", "status");
    card.append(text);
  }
  if (["missing", "signedOut", "otherAuth", "unavailable"].includes(state) && !installing.has(key)) {
    card.append(otherWay(key, state));
  }
  if (state === "connected" && usage) {
    card.append(limits?.length
      ? node("div", "limits", ...limits.map(limitDetail))
      : node("p", "muted small", t("{provider} did not report limits. Update the CLI and check again.", { provider: names[key] })));
    const details = accountDetails(key, line);
    const toggle = node("button", "button details-toggle", t("Details"), icon("down"));
    toggle.type = "button";
    toggle.setAttribute("aria-label", `${t("Details")}: ${names[key]}`);
    toggle.setAttribute("aria-controls", details.id);
    toggle.setAttribute("aria-expanded", String(!details.hidden));
    toggle.onclick = () => {
      details.hidden = !details.hidden;
      if (details.hidden) expandedAccounts.delete(key);
      else expandedAccounts.add(key);
      toggle.setAttribute("aria-expanded", String(!details.hidden));
    };
    head.append(toggle);
    card.append(details);
  }
  return card;
}

export function renderAccounts() {
  find("#accounts").replaceChildren(...providers.map((key) => accountCard(key, true)));
  find("#connections").replaceChildren(...providers.map((key) => accountCard(key, false)));
  const refresh = find("#refresh");
  refresh.disabled = isChecking();
  const time = checkedAt && new Date(checkedAt).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit" });
  refresh.title = isChecking() ? t("Checking…") : t("Refresh limits") + (time ? " · " + t("Checked at {time}", { time }) : "");
  refresh.setAttribute("aria-label", refresh.title);
}

function render() {
  renderAccounts();
  document.dispatchEvent(new Event("providers-changed"));
}

async function check(key) {
  if (checking.has(key)) return;
  checking.add(key);
  render();
  try {
    status.set(key, await core.invoke("provider_status", { provider: key }));
  } catch {
    status.set(key, { state: "unavailable", models: [] });
  }
  if (canSend(key)) notices.delete(key);
  checking.delete(key);
  checkedAt = Date.now();
  render();
}

export function refreshProviders(keys = providers) {
  for (const key of keys) void check(key);
}

async function connect(key, step, command) {
  step.add(key);
  notices.delete(key);
  render();
  try {
    await core.invoke(command, { provider: key });
  } catch (error) {
    notices.set(key, told(error));
  } finally {
    step.delete(key);
    await check(key);
  }
}
const signIn = (key) => connect(key, signingIn, "sign_in");

async function install(key) {
  installing.set(key, t("Downloading the installer…"));
  notices.delete(key);
  render();
  try {
    await core.invoke("install_cli", { provider: key });
  } catch (error) {
    notices.set(key, told(error));
  } finally {
    installing.delete(key);
    await check(key);
  }
}

for (const key of providers) {
  core.invoke("install_command", { provider: key }).then((command) => {
    installCommands[key] = command;
    renderAccounts();
  });
}
void event.listen("asc:install", ({ payload: { provider, line } }) => {
  if (!installing.has(provider)) return;
  installing.set(provider, line);
  for (const note of document.querySelectorAll(`[data-provider=${provider}] .note`)) note.textContent = line;
});
find("#refresh").addEventListener("click", () => refreshProviders());
// Limits change outside Asc too. Returning to the window picks that up.
window.addEventListener("focus", () => {
  if (checkedAt && Date.now() - checkedAt > 300_000) refreshProviders();
});
