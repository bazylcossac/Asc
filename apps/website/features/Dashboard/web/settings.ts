import type { AccountSettings, DashboardCommand } from "@asc/contracts";

/** What Asc Desktop keeps: the settings, and which of them changed since the last exchange. */
interface Synced {
  values: AccountSettings;
  pending: string[];
}
interface Snapshot {
  /** The app has an account of its own and exchanges the settings with it. */
  accountSyncs: boolean;
  data: { settings: { synced: Synced } };
}
type Invoke = (
  command: DashboardCommand,
  args?: Record<string, unknown>,
) => Promise<unknown>;

const READ_AGAIN_MS = 300_000;

/**
 * Takes the theme that came with the page, before it shows anything. Only a new value counts:
 * an Asc Desktop with another account has a theme of its own, which must not change at every start.
 */
export function startTheme(theme: string, storage: Pick<Storage, "getItem" | "setItem">) {
  if (!theme || storage.getItem("accountTheme") === theme) return;
  storage.setItem("accountTheme", theme);
  storage.setItem("theme", theme);
}

/**
 * Keeps the settings in the website's account. Without Asc Desktop the page uses the account
 * directly. With a signed-out app it exchanges them, by the rules of `synced.rs`: the last
 * change of each setting wins.
 */
export function createSettingsSync(dependencies: {
  invoke: Invoke;
  /** Asc Desktop answers. The connector keeps no settings, so it does not count. */
  connected: () => boolean;
  /** Reads the account's settings, or changes them and returns all. */
  account: (change?: AccountSettings) => Promise<AccountSettings>;
  show: (values: AccountSettings) => void;
}) {
  const { invoke, connected, account, show } = dependencies;
  let appSyncs = true;
  let started = false;
  let readAt = -Infinity;
  /** Changed while the app was away. It gets them when it comes back. */
  let missed: AccountSettings = {};
  let queue = Promise.resolve();

  function later(work: () => Promise<unknown>) {
    queue = queue
      .then(work)
      .then(() => undefined)
      .catch((error) => console.warn("Could not sync the settings:", error));
  }

  function exchange({ values, pending }: Synced) {
    if (appSyncs) return;
    // After an error the changes stay marked in the app and go with the next exchange.
    later(async () => {
      const saved = await account();
      const sent: AccountSettings = Object.fromEntries(
        Object.entries(values).filter(
          ([key]) => pending.includes(key) || !(key in saved),
        ),
      );
      const merged = Object.keys(sent).length ? await account(sent) : saved;
      await invoke("merge_settings", { values: merged, sent });
    });
  }

  return {
    async invoke(command: DashboardCommand, args?: Record<string, unknown>) {
      if (command === "save_settings" && !connected()) {
        const values = args?.values as AccountSettings;
        if (args?.adopted) {
          // These come from an earlier visit in this browser. The account's win over them.
          const saved = await account();
          const isNew = ([key]: [string, unknown]) => !(key in saved);
          const added = Object.fromEntries(Object.entries(values).filter(isNew));
          const all = Object.keys(added).length ? await account(added) : saved;
          return { values: all, pending: [] } satisfies Synced;
        }
        missed = { ...missed, ...values };
        return { values: await account(values), pending: [] } satisfies Synced;
      }
      const result = await invoke(command, args);
      if (command === "save_settings") exchange(result as Synced);
      if (command === "snapshot") {
        const state = result as Snapshot;
        const first = !started || (appSyncs && !state.accountSyncs);
        started = true;
        appSyncs = state.accountSyncs;
        if (first) exchange(state.data.settings.synced);
      }
      return result;
    },
    /** The app is here. This goes before the page reads its settings. */
    appArrived() {
      if (!Object.keys(missed).length) return;
      const values = missed;
      missed = {};
      later(() => invoke("save_settings", { values, adopted: false }));
    },
    /** The app is closed, not allowed or not installed, which is fine for the settings. */
    appMissing() {
      if (Date.now() - readAt < READ_AGAIN_MS) return;
      readAt = Date.now();
      later(async () => show({ ...(await account()), ...missed }));
    },
    settled: () => queue,
  };
}
