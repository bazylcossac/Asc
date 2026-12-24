import { isRecord } from "@asc/contracts";

const FRESH_MS = 300_000;

/** The theme of the account for the window on a page. A saved one shows at once. */
export function createTheme(dependencies: {
  load: () => Promise<string | undefined>;
  read: () => Promise<unknown>;
  write: (saved: { name: string | null; at: number }) => Promise<void>;
  clear: () => Promise<void>;
}) {
  let loading: Promise<string | null> | undefined;
  let version = 0;

  const refresh = () =>
    (loading ??= (async () => {
      const started = version;
      const name = (await dependencies.load()) ?? null;
      // An account that was changed in the meantime has its own theme.
      if (started === version)
        await dependencies.write({ name, at: Date.now() });
      return name;
    })().finally(() => {
      loading = undefined;
    }));

  return {
    async read(): Promise<string | null> {
      const saved = await dependencies.read();
      if (!isRecord(saved) || typeof saved.at !== "number")
        return refresh().catch(() => null); // Signed out or offline.
      if (Date.now() - saved.at > FRESH_MS)
        void refresh().catch(() => undefined);
      return typeof saved.name === "string" ? saved.name : null;
    },
    async forget() {
      version++;
      await dependencies.clear();
    },
  };
}
