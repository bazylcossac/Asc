import { t } from "./i18n.js";
import { fit, menuArea, overlay, roomOver } from "./overlay.js";
import { canSend, effortName, formatCost, formatTokens, icon, info, limitRows, logo, meter, modelName, modelOf, node, planName, providerName, providers } from "./providers.js";
import { onSynced, saveSetting } from "./synced.js";

const find = (selector) => document.querySelector(selector);
const popup = find("#model-popup");
const list = find("#model-list");
const search = find("#model-search");
const rail = find("#model-rail");
const savedFavorites = () => JSON.parse(localStorage.getItem("favorites") || "[]");
const favorites = new Set(savedFavorites());
let tab = "codex";
let showOlder = false;
/** The message has a choice, and so has the side question. They share the menus. */
let main;
const others = new Map();
/** The one whose menu is open or was the last. */
let host;
/** The button that opened each menu. */
const openers = new Map();

/** `options` give the current choice, the locked provider of a saved thread and a setter. */
export function setupPicker(options) {
  main = host = options;
}

/** A second place for the choice, with buttons of its own. */
export function addPicker(options, model, effort) {
  others.set(model, options).set(effort, options);
}

function place(panel, trigger) {
  panel.style.maxHeight = "none";
  const height = roomOver(trigger, 8, panel.offsetHeight);
  panel.style.maxHeight = `${height}px`;
  const box = trigger.getBoundingClientRect();
  const area = menuArea();
  panel.style.left = "0px";
  const left = panel.dataset.align === "end" ? box.right - panel.offsetWidth : box.left;
  panel.style.left = `${Math.max(area.left, Math.min(left, area.right - panel.offsetWidth))}px`;
  // The panel grows out of its trigger.
  const origin = box.left + box.width / 2 - panel.offsetLeft;
  panel.style.transformOrigin = `${origin}px 100%`;
  // The window of a card can still change its height, so its bottom is no fixed line.
  panel.style.bottom = overlay ? "auto" : `${window.innerHeight - box.top + 8}px`;
  if (overlay) panel.style.top = `${box.top - 8 - panel.offsetHeight}px`;
  fit();
}

for (const trigger of document.querySelectorAll("[popovertarget]")) {
  const panel = document.getElementById(trigger.getAttribute("popovertarget"));
  // This comes before the browser opens the menu.
  trigger.addEventListener("click", () => {
    openers.set(panel, trigger);
    host = others.get(trigger) || main;
  });
}
for (const panel of new Set([...document.querySelectorAll("[popovertarget]")].map((trigger) => document.getElementById(trigger.getAttribute("popovertarget"))))) {
  panel.addEventListener("beforetoggle", (event) => {
    const trigger = openers.get(panel);
    trigger.setAttribute("aria-expanded", String(event.newState === "open"));
    if (event.newState !== "open") return;
    if (panel === popup) {
      tab = host.choice().provider;
      showOlder = false;
      search.value = "";
      renderModels();
    }
    if (panel.id === "effort-popup") renderEfforts();
    if (panel.id === "context-popup") renderContext();
    // The toggle event can come after the first frame.
    requestAnimationFrame(() => { if (panel.matches(":popover-open")) place(panel, trigger); });
  });
  panel.addEventListener("toggle", (event) => {
    if (event.newState !== "open") return;
    if (panel === popup) search.focus();
    else panel.querySelector("[aria-checked=true]")?.focus();
  });
}
window.addEventListener("resize", () => {
  for (const panel of document.querySelectorAll("[popover]:popover-open")) {
    if (!overlay) panel.hidePopover();
    // A menu opened at the pointer has no trigger and stays where it is.
    else if (openers.has(panel)) place(panel, openers.get(panel));
  }
});

const keyOf = (provider, model) => provider + ":" + model.id;
const available = (key) => !host.locked() || host.locked() === key;

function choose(provider, model) {
  popup.hidePopover();
  const { effort } = host.choice();
  host.choose({ provider, model: model.id, effort: model.efforts.includes(effort) ? effort : null });
}

function modelRow(provider, model) {
  const current = host.choice();
  const selected = current.provider === provider && modelOf(provider, current.model) === model;
  const row = node("div", "option");
  const pick = node("button", "option-main", logo(provider), node("span", "option-name", model.name), node("span", "option-note", model.description));
  pick.type = "button";
  pick.title = model.description;
  pick.disabled = !available(provider) || !canSend(provider);
  if (!available(provider)) pick.title = t("Start a new thread to change providers.");
  pick.setAttribute("aria-pressed", String(selected));
  if (selected) pick.append(icon("check"));
  pick.onclick = () => choose(provider, model);
  const key = keyOf(provider, model);
  const starred = favorites.has(key);
  const star = node("button", "icon-button star", icon("star"));
  star.type = "button";
  star.title = starred ? t("Remove from favorites") : t("Add to favorites");
  star.setAttribute("aria-label", `${star.title}: ${model.name}`);
  star.setAttribute("aria-pressed", String(starred));
  star.onclick = () => {
    starred ? favorites.delete(key) : favorites.add(key);
    saveSetting("favorites", [...favorites]);
    renderModels();
  };
  row.append(pick, star);
  return row;
}

export function renderModels() {
  const query = search.value.trim().toLowerCase();
  rail.replaceChildren(...["favorites", ...providers].map((key) => {
    const button = node("button", "rail-button", key === "favorites" ? icon("star") : logo(key));
    button.type = "button";
    button.setAttribute("aria-pressed", String(!query && tab === key));
    const name = key === "favorites" ? t("Favorites") : providerName(key);
    button.title = key === "favorites" || available(key) ? name : `${name}. ${t("Start a new thread to change providers.")}`;
    button.setAttribute("aria-label", button.title);
    button.onclick = () => {
      tab = key;
      search.value = "";
      renderModels();
      search.focus();
    };
    return button;
  }));

  const all = providers.flatMap((key) => (info(key).models || []).map((model) => [key, model]));
  const matches = all.filter(([key, model]) => query
    ? `${model.name} ${model.resolved} ${providerName(key)}`.toLowerCase().includes(query)
    : tab === "favorites" ? favorites.has(keyOf(key, model)) : tab === key);
  const recent = query || tab === "favorites" ? matches : matches.filter(([, model]) => showOlder || !model.older);
  list.replaceChildren(...recent.map(([key, model]) => modelRow(key, model)));
  if (recent.length < matches.length || (showOlder && !query && matches.some(([, model]) => model.older))) {
    const more = node("button", "option-more", showOlder ? t("Show less") : t("Show older models"));
    more.type = "button";
    more.onclick = () => {
      showOlder = !showOlder;
      renderModels();
    };
    list.append(more);
  }
  if (!matches.length) {
    const disconnected = !query && tab !== "favorites" && !canSend(tab);
    const empty = node("div", "option-empty muted small", query ? t("No matching models.")
      : tab === "favorites" ? t("Star a model to keep it here.")
      : disconnected ? `${providerName(tab)} · ${planName(tab)}` : t("The provider did not list any models. The default is used."));
    if (disconnected) {
      const open = node("button", "button secondary", t("Connect"));
      open.type = "button";
      open.onclick = () => {
        popup.hidePopover();
        document.dispatchEvent(new CustomEvent("open-settings", { detail: "models" }));
      };
      empty.append(open);
    }
    list.append(empty);
  }
}
search.addEventListener("input", renderModels);
popup.addEventListener("keydown", (event) => {
  if (event.key === "Enter" && event.target === search) {
    event.preventDefault();
    list.querySelector(".option-main:not(:disabled)")?.click();
  }
  if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
  event.preventDefault();
  const rows = [search, ...list.querySelectorAll(".option-main:not(:disabled), .option-more")];
  const next = rows.indexOf(document.activeElement) + (event.key === "ArrowDown" ? 1 : -1);
  rows[Math.max(0, Math.min(rows.length - 1, next))].focus();
});

function renderEfforts() {
  const { provider, model, effort } = host.choice();
  const current = modelOf(provider, model);
  find("#effort-popup").replaceChildren(node("div", "popup-title", t("Reasoning effort")), ...[null, ...(current?.efforts || [])].map((level) => {
    const fallback = current?.defaultEffort;
    const row = node("button", "option-main", node("span", "option-name", level ? effortName(level) : t("Default")));
    if (!level && fallback) row.append(node("span", "option-note", effortName(fallback)));
    row.type = "button";
    row.setAttribute("role", "menuitemradio");
    row.setAttribute("aria-checked", String((effort || null) === level));
    if ((effort || null) === level) row.append(icon("check"));
    row.onclick = () => {
      find("#effort-popup").hidePopover();
      host.choose({ provider, model, effort: level });
    };
    return row;
  }));
}
for (const menu of ["#effort-popup", "#access-popup"].map(find)) {
  menu.addEventListener("keydown", (event) => {
    if (!["ArrowDown", "ArrowUp"].includes(event.key)) return;
    event.preventDefault();
    const rows = [...menu.querySelectorAll("button")];
    rows.at((rows.indexOf(document.activeElement) + (event.key === "ArrowDown" ? 1 : -1)) % rows.length).focus();
  });
}

/** Adds up what the saved replies report. */
export function sumUsage(messages) {
  const sum = { replies: 0, tokens: 0, input: 0, output: 0, cost: 0, unpriced: false, last: null };
  for (const { role, usage } of messages) {
    if (role !== "assistant") continue;
    sum.replies++;
    if (!usage) continue;
    sum.input += usage.inputTokens;
    sum.output += usage.outputTokens;
    sum.tokens = sum.input + sum.output;
    sum.cost += usage.costUsd || 0;
    sum.unpriced ||= usage.costUsd == null;
    sum.last = usage;
  }
  return sum;
}

const contextPercent = (usage) => usage?.contextWindow ? Math.min(100, usage.contextTokens / usage.contextWindow * 100) : null;

function renderContext() {
  const { provider } = host.choice();
  const sum = sumUsage(host.messages());
  const percent = contextPercent(sum.last);
  const parts = [node("div", "popup-title", t("This thread"))];
  if (sum.last) {
    if (percent !== null) {
      parts.push(meter(t("Context"), percent, `${formatTokens(sum.last.contextTokens)} / ${formatTokens(sum.last.contextWindow)}`,
        percent >= 90 ? "low" : percent >= 75 ? "warn" : "", t("{percent}% used", { percent: Math.round(percent) })));
    }
    parts.push(
      node("div", "fact", node("span", "", t("Tokens")), node("span", "", t("{input} in · {output} out", { input: formatTokens(sum.input), output: formatTokens(sum.output) }))),
      node("div", "fact", node("span", "", t("Estimated cost")), node("span", "", sum.cost ? `${formatCost(sum.cost)}${sum.unpriced ? "+" : ""}` : t("Not available"))),
      node("p", "muted small", t("Estimated at API list prices. On a subscription, usage counts toward your plan limits.")),
    );
  } else {
    parts.push(node("p", "muted small", t("Context, tokens and cost appear after the first reply.")));
  }
  const limits = limitRows(provider);
  if (limits.length) parts.push(node("hr"), node("div", "popup-title", `${providerName(provider)} · ${planName(provider)}`), ...limits);
  find("#context-popup").replaceChildren(...parts);
}

function effortBars(level) {
  const count = { minimal: 1, low: 1, medium: 2, high: 3, xhigh: 4, max: 4 }[level] || 0;
  const bars = node("span", "effort-bars");
  bars.setAttribute("aria-hidden", "true");
  for (let i = 1; i <= 4; i++) {
    const bar = node("i");
    bar.style.height = `${i * 3}px`;
    if (i > count) bar.style.opacity = ".27";
    bars.append(bar);
  }
  return bars;
}

/** Shows a choice on its two buttons. */
export function renderChoice({ provider, model, effort }, models, efforts) {
  const current = modelOf(provider, model);
  models.replaceChildren(logo(provider), node("span", "", modelName(provider, model)), icon("down"));
  efforts.hidden = !current?.efforts.length;
  const level = effort || current?.defaultEffort;
  efforts.replaceChildren(effortBars(level), node("span", "", level ? effortName(level) : t("Effort")), icon("down"));
}

export function renderTriggers() {
  renderChoice(main.choice(), find("#model-trigger"), find("#effort-trigger"));
  const percent = contextPercent(sumUsage(main.messages()).last);
  const ring = find("#context-trigger");
  ring.style.setProperty("--used", percent === null ? 0 : Math.max(2, percent));
  ring.dataset.tone = percent >= 90 ? "low" : percent >= 75 ? "warn" : "";
  const label = percent === null ? t("Context and cost") : t("Context: {percent}% used", { percent: Math.round(percent) });
  ring.title = label;
  ring.setAttribute("aria-label", label);
  if (popup.matches(":popover-open")) renderModels();
}

onSynced(["favorites"], () => {
  favorites.clear();
  for (const key of savedFavorites()) favorites.add(key);
  if (popup.matches(":popover-open")) renderModels();
});
