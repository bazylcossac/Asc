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
  void send({ [key]: value }, false);
}

/** The app sorts the names in an object, so the same choice can have two forms. */
const plain = (value) => JSON.stringify(value?.model ? [value.model, value.effort] : value);

function receive(values) {
  const changed = Object.keys(fields).filter((key) => {
    if (!(key in values)) return false;
    const before = plain(fields[key].read());
    fields[key].write(values[key]);
    return plain(fields[key].read()) !== before;
  });
  if (changed.length) document.dispatchEvent(new CustomEvent("settings-synced", { detail: changed }));
}

let started = false;
/** Later changes come as events, so an old snapshot cannot undo a new choice. */
export function startSettings({ values }) {
  if (started) return;
  started = true;
  receive(values);
  // Until now these were only in this window.
  for (const key of Object.keys(fields)) {
    const old = fields[key].read();
    if (!(key in values) && old !== undefined) void send({ [key]: old }, true);
  }
}
void event.listen("asc:settings", ({ payload }) => receive(payload));

/** Runs `show` when one of the settings came from another window, computer or the dashboard. */
export function onSynced(keys, show) {
  document.addEventListener("settings-synced", ({ detail }) => {
    if (detail.some((key) => keys.includes(key))) show();
  });
}
