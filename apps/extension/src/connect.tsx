import { createRoot } from "react-dom/client";
import { useEffect, useState } from "react";
import { RPC, RpcClientError, type ConnectionStatus } from "@asc/contracts";
import { AUTH_FLOW_REVISION } from "./background/identity";
import { extensionRequest } from "./lib/rpc-client";
import ExtensionSettings from "./components/ExtensionSettings";
import "./index.css";

export function ConnectionPage() {
  const [connection, setConnection] = useState<ConnectionStatus>({
    connected: false,
  });
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [checking, setChecking] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const [websiteSignInReceived, setWebsiteSignInReceived] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    let checkVersion = 0;
    const websiteHint = () => {
      void chrome.storage.session
        .get("lastWebsiteSignIn")
        .then(({ lastWebsiteSignIn }) => {
          if (!controller.signal.aborted)
            setWebsiteSignInReceived(
              typeof lastWebsiteSignIn === "number" &&
                Date.now() - lastWebsiteSignIn < 300_000,
            );
        })
        .catch(() => undefined);
    };
    websiteHint();
    const check = () => {
      const version = ++checkVersion;
      void extensionRequest(RPC.CONNECTION_STATUS, undefined, {
        signal: controller.signal,
      })
        .then((result) => {
          if (!controller.signal.aborted && version === checkVersion) {
            setConnection(result);
            setChecking(false);
            setUnavailable(false);
            if (result.connected) setMessage("Account connected.");
          }
        })
        .catch(() => {
          if (!controller.signal.aborted && version === checkVersion) {
            setChecking(false);
            setUnavailable(true);
            setMessage(
              "Could not check the connection. Try again when Asc is available.",
            );
          }
        });
    };
    check();
    window.addEventListener("focus", check);
    const changed = (event: unknown, sender: chrome.runtime.MessageSender) => {
      if (
        sender.id === chrome.runtime.id &&
        event &&
        typeof event === "object" &&
        (event as { protocolVersion?: unknown }).protocolVersion === 1
      ) {
        if ((event as { type?: unknown }).type === "asc.account.changed")
          check();
        if ((event as { type?: unknown }).type === "asc.website.signed-in")
          websiteHint();
      }
    };
    chrome.runtime.onMessage.addListener(changed);
    return () => {
      controller.abort();
      window.removeEventListener("focus", check);
      chrome.runtime.onMessage.removeListener(changed);
    };
  }, []);

  const run = async (
    operation: typeof RPC.START_TAB_PAIRING | typeof RPC.DISCONNECT,
  ) => {
    if (pending) return;
    setPending(true);
    setMessage("");
    try {
      const result = await extensionRequest(operation, undefined, {
        timeoutMs: 330_000,
      });
      if ("opened" in result) {
        setMessage("Finish signing in and approve this installation in the Asc tab.");
        return;
      }
      setConnection(result);
      setUnavailable(false);
      setMessage(
        result.connected ? "Account connected." : "Account disconnected.",
      );
    } catch (error) {
      setMessage(
        error instanceof RpcClientError
          ? `${error.message} (${error.code})`
          : "Could not update connection.",
      );
    } finally {
      setPending(false);
    }
  };
  return (
    <main className="dark min-h-screen bg-neutral-950 text-white flex items-center justify-center p-6">
      <section className="w-full max-w-lg rounded-xl border border-neutral-700 p-6 space-y-5">
        <h1 className="text-2xl font-semibold">Asc account</h1>
        <p>
          {checking
            ? "Checking your sign-in…"
            : unavailable
              ? "Sign-in status is temporarily unavailable."
              : connection.connected
                ? `Connected as ${connection.accountLabel}`
                : "You are not signed in to this extension."}
        </p>
        <p className="text-sm text-neutral-400">
          Sign in on the Asc website and approve this installation. Passwords
          and setup tokens are never entered into the page you are browsing.
        </p>
        {websiteSignInReceived && !connection.connected && (
          <p className="text-sm text-blue-300">
            Continue on Asc to confirm which account to connect to this
            extension.
          </p>
        )}
        <div className="flex gap-3">
          <button
            disabled={pending || checking}
            className="rounded-lg bg-blue-600 p-3 disabled:opacity-50"
            onClick={(event) => {
              if (event.nativeEvent.isTrusted) void run(RPC.START_TAB_PAIRING);
            }}
          >
            {pending
              ? "Please wait…"
              : connection.connected
                ? "Connect another account"
                : websiteSignInReceived
                  ? "Connect this extension"
                  : "Sign in on the Asc website"}
          </button>
          {connection.connected && (
            <button
              disabled={pending}
              className="rounded-lg border p-3"
              onClick={(event) => {
                if (event.nativeEvent.isTrusted) void run(RPC.DISCONNECT);
              }}
            >
              Disconnect
            </button>
          )}
        </div>
        {connection.connected && (
          <a
            className="block underline"
            href={`${import.meta.env.VITE_ASC_WEB_ORIGIN || "http://localhost:3000"}/dashboard/settings#sessions`}
            target="_blank"
            rel="noreferrer"
          >
            Manage sessions and devices
          </a>
        )}
        {message && (
          <p role="status" className="text-sm">
            {message}
          </p>
        )}
        <ExtensionSettings />
        <p className="text-xs text-neutral-500">{AUTH_FLOW_REVISION}</p>
      </section>
    </main>
  );
}

const root = document.getElementById("root");
if (root) createRoot(root).render(<ConnectionPage />);
