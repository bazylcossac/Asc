import { openMenu } from "./menu.js";
import { effortName, icon, info, logo, modelOf, node, planName, providerName, providers } from "./providers.js";
import { onSynced, saveSetting } from "./synced.js";

const panel = document.querySelector("#provider-defaults");
const read = (key) => JSON.parse(localStorage.getItem(key) || "null");
/** The model that every new thread of this provider starts with. Without one it is the last used. */
const fixed = (provider) => read("default:" + provider);

/** What a new thread starts with. The windows share it. */
export function newChoice(provider = localStorage.getItem("provider")) {
  if (!providers.includes(provider)) provider = providers[0];
  const { model, effort } = fixed(provider) || read("choice:" + provider) || {};
  // An updated CLI can drop a model. The provider's own default always works.
  const gone = model && info(provider).models?.length && !modelOf(provider, model);
  return { provider, model: !gone && model || null, effort: !gone && effort || null };
}

/** Remembers the last pick in a thread. */
export function rememberChoice({ provider, model, effort }) {
  localStorage.setItem("provider", provider);
  localStorage.setItem("choice:" + provider, JSON.stringify({ model, effort }));
}

const idOf = (provider) => "default-" + provider;
const focusTrigger = (provider) => document.getElementById(idOf(provider))?.focus();

function save(provider, choice) {
  saveSetting("model:" + provider, choice);
  showDefaults();
  focusTrigger(provider);
}

function showDefaults() {
  renderDefaults();
  document.dispatchEvent(new Event("defaults-changed"));
}

/** A model opens its reasoning levels, and the level completes the choice. */
function modelItem(provider, model, saved) {
  const checked = !!saved && modelOf(provider, saved.model) === model;
  const item = { icon: provider, label: model.name, checked };
  const pick = (effort) => save(provider, { model: model.id, effort });
  if (!model.efforts.length) return { ...item, run: () => pick(null) };
  const level = (label, effort, note) => ({ label, note, checked: checked && (saved.effort || null) === effort, run: () => pick(effort) });
  return { ...item, items: [
    level("Default", null, model.defaultEffort && effortName(model.defaultEffort)),
    ...model.efforts.map((effort) => level(effortName(effort), effort)),
  ] };
}

function openModels(event, provider) {
  const { models } = info(provider);
  const saved = fixed(provider);
  const items = (older) => models.filter((model) => !!model.older === older).map((model) => modelItem(provider, model, saved));
  const older = items(true);
  openMenu(event, event.currentTarget, [
    { icon: "refresh", label: "Last used", checked: !saved, run: () => save(provider, null) },
    "line",
    ...items(false),
    ...(older.length ? ["line", ...older] : []),
  ], () => focusTrigger(provider), `${providerName(provider)} models`);
}

function providerRow(provider) {
  const { models = [], state } = info(provider);
  const name = node("strong", "", providerName(provider));
  if (!models.length && state !== "checking") {
    const open = node("button", "button secondary", "Connect");
    open.type = "button";
    open.onclick = () => document.dispatchEvent(new CustomEvent("open-settings", { detail: "providers" }));
    return node("div", "setting", node("span", "", name, node("span", "", state === "connected" ? "The CLI did not list any models." : planName(provider))), open);
  }
  const saved = fixed(provider);
  const model = saved && modelOf(provider, saved.model);
  const effort = saved?.effort || model?.defaultEffort;
  const label = !saved ? "Last used" : model?.name || saved.model + (models.length ? " (unavailable)" : "");
  const button = node("button", "model-select", logo(provider), node("span", "option-name", label),
    ...(model && effort ? [node("span", "model-effort", effortName(effort))] : []), icon("down"));
  button.type = "button";
  button.id = idOf(provider);
  button.disabled = !models.length;
  button.setAttribute("aria-haspopup", "menu");
  button.setAttribute("aria-label", `${providerName(provider)} default model: ${label}${model && effort ? ", " + effortName(effort) : ""}`);
  button.onclick = (event) => openModels(event, provider);
  return node("div", "setting", name, button);
}

export function renderDefaults() {
  const next = node("div", "", ...providers.map(providerRow));
  // A check without news changes nothing, so the focus stays.
  if (!panel.firstElementChild?.isEqualNode(next)) panel.replaceChildren(next);
}

onSynced(providers.map((provider) => "model:" + provider), showDefaults);
document.addEventListener("providers-changed", renderDefaults);
renderDefaults();
