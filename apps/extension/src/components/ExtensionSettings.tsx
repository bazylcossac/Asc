import { useCallback, useEffect, useRef, useState } from "react";
import {
  DEFAULT_PREFERENCES,
  RPC,
  RpcClientError,
  sameShortcut,
  type DesktopStatus,
} from "@asc/contracts";
import { extensionRequest } from "../lib/rpc-client";

/** Chrome stops an idle worker after 30 seconds. Only a new one can use the permission. */
const WORKER_RESTART_MS = 35_000;
const NATIVE = { permissions: ["nativeMessaging" as const] };

/** Shown only on the private extension page, which alone may turn the bridge on. */
export default function ExtensionSettings() {
  const [desktop, setDesktop] = useState(DEFAULT_PREFERENCES.desktop);
  const [dashboard, setDashboard] = useState(DEFAULT_PREFERENCES.dashboard);
  const [pending, setPending] = useState(true);
  const [status, setStatus] = useState<DesktopStatus>();
  const [message, setMessage] = useState("");
  const [commands, setCommands] = useState<chrome.commands.Command[]>([]);
  const mac = navigator.userAgent.includes("Mac");

  const retry = useRef<ReturnType<typeof setTimeout>>(undefined);

  const checkDesktop = useCallback(async function check() {
    clearTimeout(retry.current);
    try {
      setStatus(await extensionRequest(RPC.DESKTOP_STATUS));
      setMessage("");
    } catch (error) {
      setStatus(undefined);
      if (error instanceof RpcClientError && error.code === "DESKTOP_PENDING") {
        // Asking sooner would keep the old worker alive.
        retry.current = setTimeout(() => void check(), WORKER_RESTART_MS);
        setMessage("Finishing setup in Chrome. This takes about half a minute.");
        return;
      }
      setMessage(
        error instanceof RpcClientError
          ? error.message
          : "Could not check Asc Desktop.",
      );
    }
  }, []);

  useEffect(() => {
    const load = async () => {
      const all = await chrome.commands.getAll();
      // Chrome also lists its own toolbar action, which has no description.
      setCommands(all.filter((command) => command.description));
      const preferences = await extensionRequest(RPC.PREFERENCES);
      setDesktop(preferences.desktop);
      setDashboard(preferences.dashboard);
      setPending(false);
      if (preferences.desktop) await checkDesktop();
    };
    const refresh = () =>
      void load().catch(() => setMessage("Could not load your settings."));
    refresh();
    // Shortcuts and the desktop app both change outside this page.
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      clearTimeout(retry.current);
    };
  }, [checkDesktop]);

  const toggle = async (enabled: boolean) => {
    setPending(true);
    setMessage("");
    clearTimeout(retry.current);
    try {
      // Chrome asks the user, so this must be the first call after the click.
      if (enabled && !(await chrome.permissions.request(NATIVE))) return;
      const next = await extensionRequest(RPC.SET_PREFERENCES, {
        desktop: enabled,
      });
      setDesktop(next.desktop);
      setDashboard(next.dashboard);
      setStatus(undefined);
      if (next.desktop) await checkDesktop();
      else await chrome.permissions.remove(NATIVE);
    } catch {
      setMessage("Could not change this setting.");
    } finally {
      setPending(false);
    }
  };

  const toggleDashboard = async (enabled: boolean) => {
    setPending(true);
    try {
      const next = await extensionRequest(RPC.SET_PREFERENCES, {
        dashboard: enabled,
      });
      setDashboard(next.dashboard);
    } catch {
      setMessage("Could not change this setting.");
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      <section className="space-y-3 border-t border-neutral-700 pt-5">
        <label className="flex items-center justify-between gap-4 font-medium">
          Send questions to Asc Desktop
          <input
            type="checkbox"
            role="switch"
            className="h-5 w-5 accent-blue-600"
            checked={desktop}
            disabled={pending}
            onChange={(event) => {
              if (event.nativeEvent.isTrusted)
                void toggle(event.target.checked);
            }}
          />
        </label>
        <p className="text-sm text-neutral-400">
          Optional. Adds Codex and Claude Code from this computer to the list
          in the question bar. New questions use the default models from its
          settings. Without it, Asc works entirely in the browser.
        </p>
        {desktop && (
          <>
            <label className="flex items-center justify-between gap-4 font-medium">
              Use Asc Desktop in the dashboard
              <input
                type="checkbox"
                role="switch"
                className="h-5 w-5 accent-blue-600"
                checked={dashboard}
                disabled={pending}
                onChange={(event) => {
                  if (event.nativeEvent.isTrusted)
                    void toggleDashboard(event.target.checked);
                }}
              />
            </label>
            <p className="text-sm text-neutral-400">
              The dashboard on the Asc website can then read and change the
              threads and screenshots saved on this computer, and ask Codex and
              Claude Code. They do not go to the Asc server.
            </p>
          </>
        )}
        {status && (
          <p role="status" className="text-sm text-green-300">
            {status.running
              ? `Asc Desktop ${status.version ?? ""} is running.`
              : "Asc Desktop is installed. It opens in the background when you ask a question."}
          </p>
        )}
        {message && (
          <p role="alert" className="text-sm text-amber-300">
            {message}
          </p>
        )}
      </section>
      <section className="space-y-3 border-t border-neutral-700 pt-5">
        <h2 className="font-medium">Keyboard shortcuts</h2>
        <ul className="space-y-2 text-sm">
          {commands.map((command) => (
            <li key={command.name}>
              <div className="flex justify-between gap-4">
                <span>{command.description}</span>
                <span>{command.shortcut || "Not set"}</span>
              </div>
              {!command.shortcut && (
                <p className="text-amber-300">
                  Another extension may already use the default. Choose a
                  shortcut below.
                </p>
              )}
              {sameShortcut(status?.shortcut, command.shortcut, mac) && (
                <p className="text-amber-300">
                  Asc Desktop uses this shortcut too and will open instead.
                  Change one of them.
                </p>
              )}
            </li>
          ))}
        </ul>
        <button
          className="rounded-lg border p-3 text-sm"
          onClick={() =>
            void chrome.tabs.create({ url: "chrome://extensions/shortcuts" })
          }
        >
          Change shortcuts
        </button>
      </section>
    </>
  );
}
