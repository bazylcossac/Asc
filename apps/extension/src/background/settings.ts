import {
  isRecord,
  knownAccountSettings,
  type WindowSettings,
} from "@asc/contracts";

/** The same capture asks more than once. */
const FRESH_MS = 5000;
/** The user is selecting a region meanwhile, so a slow server must not hold the chat back. */
const WAIT_MS = 3000;

/** What the account says about the window on a page. The saved copy also works offline. */
export function createSettings(dependencies: {
  /** All settings of the account, as the server sent them. */
  load: () => Promise<unknown>;
  read: () => Promise<unknown>;
  write: (saved: { values: WindowSettings; at: number }) => Promise<void>;
  clear: () => Promise<void>;
  waitMs?: number;
}) {
  let loading: Promise<WindowSettings> | undefined;
  let version = 0;

  const refresh = () =>
    (loading ??= (async () => {
      const started = version;
      const { theme, nextCapture, places } = knownAccountSettings(
        await dependencies.load(),
      );
      const values: WindowSettings = JSON.parse(
        JSON.stringify({ theme, nextCapture, places }),
      );
      // An account that was changed in the meantime has its own settings.
      if (started === version)
        await dependencies.write({ values, at: Date.now() });
      return values;
    })().finally(() => {
      loading = undefined;
    }));

  return {
    async read(): Promise<WindowSettings> {
      const saved = await dependencies.read();
      const known = isRecord(saved) && typeof saved.at === "number";
      const values = known ? knownAccountSettings(saved.values) : {};
      if (known && Math.abs(Date.now() - (saved.at as number)) < FRESH_MS)
        return values;
      // Signed out, offline or slow.
      return Promise.race([
        refresh().catch(() => values),
        new Promise<WindowSettings>((resolve) =>
          setTimeout(resolve, dependencies.waitMs ?? WAIT_MS, values),
        ),
      ]);
    },
    async forget() {
      version++;
      await dependencies.clear();
    },
  };
}
