import { t } from "./i18n.js";
import { openMenu } from "./menu.js";
import { effortName, icon, info, logo, modelOf, node, planName, providerName, providers } from "./providers.js";
import { onSynced, saveSetting } from "./synced.js";

const panel = document.querySelector("#provider-defaults");
const read = (key) => JSON.parse(localStorage.getItem(key) || "null");
/** The model that every new thread of this provider starts with. Without one it is the last used. */
const fixed = (provider) => read("default:" + provider);
/** When this default was last set. The newest decision about a model wins. */
const since = (provider) => read("default-since:" + provider) || 0;
const setNow = (provider) => localStorage.setItem("default-since:" + provider, Date.now());

/** What a new thread starts with. The windows share it. */
export function newChoice(provider = localStorage.getItem("provider")) {
  if (!providers.includes(provider)) provider = providers[0];
  const { model, effort } = fixed(provider) || read("choice:" + provider) || {};
  // An updated CLI can drop a model. The provider's own default always works.
  const gone = model && info(provider).models?.length && !modelOf(provider, model);
  return { provider, model: !gone && model || null, effort: !gone && effort || null };
}

/** A saved thread keeps its model until a newer default is set for its provider. */
export function threadChoice({ provider, model, effort, updatedAt }) {
  const newer = fixed(provider) && Math.floor(since(provider) / 1000) > (updatedAt || 0) && newChoice(provider);
  return newer?.model ? newer : { provider, model: model || null, effort: effort || null };
}

/** `picked` is the time of a pick in a thread. A default that was set later replaces it. */
export const pickHolds = ({ provider, picked }) => !!picked && picked >= since(provider);

/** Remembers the last pick in a thread. */
export function rememberChoice({ provider, model, effort }) {
  localStorage.setItem("provider", provider);
  localStorage.setItem("choice:" + provider, JSON.stringify({ model, effort }));
}

const idOf = (provider) => "default-" + provider;
const focusTrigger = (provider) => document.getElementById(idOf(provider))?.focus();

function save(provider, choice) {
  saveSetting("model:" + provider, choice);
  setNow(provider);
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
    level(t("Default"), null, model.defaultEffort && effortName(model.defaultEffort)),
    ...model.efforts.map((effort) => level(effortName(effort), effort)),
  ] };
}

function openModels(event, provider) {
  const { models } = info(provider);
  const saved = fixed(provider);
  const items = (older) => models.filter((model) => !!model.older === older).map((model) => modelItem(provider, model, saved));
  const older = items(true);
  openMenu(event, event.currentTarget, [
    { icon: "refresh", label: t("Last used"), checked: !saved, run: () => save(provider, null) },
    "line",
    ...items(false),
    ...(older.length ? ["line", ...older] : []),
  ], () => focusTrigger(provider), t("{provider} models", { provider: providerName(provider) }));
}

function providerRow(provider) {
  const { models = [], state } = info(provider);
  const name = node("strong", "", providerName(provider));
  if (!models.length && state !== "checking") {
    const open = node("button", "button secondary", t("Connect"));
    open.type = "button";
    open.onclick = () => document.dispatchEvent(new CustomEvent("open-settings", { detail: "providers" }));
    return node("div", "setting", node("span", "", name, node("span", "", state === "connected" ? t("The CLI did not list any models.") : planName(provider))), open);
  }
  const saved = fixed(provider);
  const model = saved && modelOf(provider, saved.model);
  const effort = saved?.effort || model?.defaultEffort;
  const label = !saved ? t("Last used") : model?.name || (models.length ? t("{model} (unavailable)", { model: saved.model }) : saved.model);
  const button = node("button", "model-select", logo(provider), node("span", "option-name", label),
    ...(model && effort ? [node("span", "model-effort", effortName(effort))] : []), icon("down"));
  button.type = "button";
  button.id = idOf(provider);
  button.disabled = !models.length;
  button.setAttribute("aria-haspopup", "menu");
  button.setAttribute("aria-label", `${t("{provider} default model", { provider: providerName(provider) })}: ${label}${model && effort ? ", " + effortName(effort) : ""}`);
  button.onclick = (event) => openModels(event, provider);
  return node("div", "setting", name, button);
}

export function renderDefaults() {
  const next = node("div", "", ...providers.map(providerRow));
  // A check without news changes nothing, so the focus stays.
  if (!panel.firstElementChild?.isEqualNode(next)) panel.replaceChildren(next);
}

onSynced(providers.map((provider) => "model:" + provider), (news) => {
  for (const provider of providers) if (news.includes("model:" + provider)) setNow(provider);
  showDefaults();
});
document.addEventListener("providers-changed", renderDefaults);
renderDefaults();
