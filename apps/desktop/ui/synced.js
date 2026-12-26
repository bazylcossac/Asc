/**
 * Settings that follow the Asc account. The app keeps them and exchanges them with the server.
 * localStorage has the copy that the page reads, so a window opens in the right theme at once.
 */
const { core, event } = window.__TAURI__;

const text = (name) => localStorage.getItem(name) ?? undefined;
const json = (name) => ({
  read: () => text(name) && JSON.parse(text(name)),
  write: (value) => value === null ? localStorage.removeItem(name) : localStorage.setItem(name, JSON.stringify(value)),
});
const fields = {
  // Null means the last used model.
  "model:codex": json("default:codex"),
  "model:claude": json("default:claude"),
  favorites: json("favorites"),
  places: json("places"),
  nextCapture: { read: () => text("nextCapture"), write: (value) => localStorage.setItem("nextCapture", value) },
  theme: { read: () => text("theme"), write: (value) => localStorage.setItem("theme", value) },
  suggestions: {
    read: () => text("suggestions") && text("suggestions") !== "off",
    write: (value) => localStorage.setItem("suggestions", value ? "on" : "off"),
  },
};

const send = (values, adopted) => core.invoke("save_settings", { values, adopted })
  .catch((error) => console.error("Could not save the settings:", error));

export function saveSetting(key, value) {
  fields[key].write(value);
  look(key);
  void send({ [key]: value }, false);
}

/** The app and the server sort the names in an object, so the same choice can have two forms. */
const plain = (value) => JSON.stringify(value, (_, part) =>
  part && typeof part === "object" && !Array.isArray(part) ? Object.entries(part).sort(([a], [b]) => a < b ? -1 : 1) : part);

/** What this window shows. Another window may have changed localStorage before its event came. */
const seen = new Map();
const look = (key) => seen.set(key, plain(fields[key].read()));
Object.keys(fields).forEach(look);

let started = false;
function receive(values, first = false) {
  const changed = [];
  const news = [];
  for (const key of Object.keys(fields)) {
    if (!(key in values)) continue;
    const before = seen.get(key);
    fields[key].write(values[key]);
    look(key);
    if (seen.get(key) === before) continue;
    changed.push(key);
    // A page that opens for the first time only catches up with older choices.
    if (!first || before !== undefined) news.push(key);
  }
  if (changed.length) document.dispatchEvent(new CustomEvent("settings-synced", { detail: { changed, news } }));
}

/** Later changes come as events, so an old snapshot cannot undo a new choice. */
export function startSettings({ values }, { nextCapture } = {}) {
  if (started) return;
  started = true;
  receive(values, true);
  // An older version of the app kept this one apart. "add" is the default anyway.
  if (nextCapture === "window" && !fields.nextCapture.read()) fields.nextCapture.write(nextCapture);
  // Until now these were only in this window.
  for (const key of Object.keys(fields)) {
    const old = fields[key].read();
    if (!(key in values) && old !== undefined) void send({ [key]: old }, true);
  }
}
void event.listen("asc:settings", ({ payload }) => receive(payload));

/** Runs `show` when one of the settings came from another window, computer or the dashboard. It gets the keys that were just changed there. */
export function onSynced(keys, show) {
  document.addEventListener("settings-synced", ({ detail: { changed, news } }) => {
    if (changed.some((key) => keys.includes(key))) show(news);
  });
}
