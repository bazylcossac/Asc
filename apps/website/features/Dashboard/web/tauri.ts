import { DASHBOARD_COMMANDS, type DashboardCommand } from "@asc/contracts";

type Handler = (event: { payload: unknown }) => void;
type Args = Record<string, unknown>;

/** Stands in for Tauri, so the page of Asc Desktop runs in a browser without changes. */
export function createTauri(
  invoke: (command: DashboardCommand, args?: Args) => Promise<unknown>,
  browser: {
    openLink: (url: string) => void;
    /** The email of the website account, or null when signed out. */
    email: () => Promise<string | null>;
    settings: boolean;
  },
) {
  const handlers = new Map<string, Set<Handler>>();
  let settings = browser.settings;

  /** What the browser does on its own, or what only the desktop window can do. */
  const local: Record<string, (args: Args) => unknown> = {
    open_link({ url }) {
      if (!/^https?:\/\//i.test(String(url))) throw "Asc only opens web links.";
      browser.openLink(String(url));
    },
    // Private values stay in Asc Desktop, so a copy keeps their placeholders.
    fill_secrets: ({ text }) => text,
    install_command: () => null,
    install_cli() {
      throw "Install it in Asc Desktop, under Settings → Providers.";
    },
    // The dashboard has its own sign-in. The account in Asc Desktop stays out of its reach.
    async asc_account() {
      const email = await browser.email();
      return email ? { state: "connected", email } : { state: "signedOut" };
    },
    take_handoff() {
      const handoff = settings ? { settings: "account" } : null;
      settings = false;
      return handoff;
    },
    // Asc Desktop offers its updates in its own window, and keeps the drafts of that window.
    update_status: () => ({ state: "unknown" }),
    note_draft: () => null,
    overlay_requested: () => false,
    dictation_languages: () => [],
    stop_dictation: () => null,
  };

  async function run(command: string, args: Args = {}): Promise<unknown> {
    if (Object.hasOwn(local, command)) return local[command](args);
    if (!DASHBOARD_COMMANDS.includes(command as DashboardCommand))
      throw "Change this in Asc Desktop.";
    const result = await invoke(
      command as DashboardCommand,
      Object.keys(args).length ? args : undefined,
    );
    // The microphone, a held key and Liquid Glass belong to the desktop window.
    return command === "snapshot"
      ? { ...(result as Args), canDictate: false, canHold: false, glass: false }
      : result;
  }

  return {
    emit(event: string, payload: unknown) {
      for (const handler of handlers.get(event) ?? []) handler({ payload });
    },
    api: {
      core: { invoke: run },
      event: {
        async listen(event: string, handler: Handler) {
          if (!handlers.has(event)) handlers.set(event, new Set());
          handlers.get(event)!.add(handler);
          return () => handlers.get(event)!.delete(handler);
        },
      },
      window: {
        getCurrentWindow: () => ({
          label: "main",
          isMaximized: async () => false,
        }),
      },
      webview: { getCurrentWebview: () => ({ setZoom: async () => {} }) },
    },
  };
}
