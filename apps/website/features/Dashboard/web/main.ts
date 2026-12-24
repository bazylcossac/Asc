import { DASHBOARD_PORT, RPC } from "@asc/contracts";
import { websiteExtensionClient } from "@/utils/extension-client";
import { accountEmail, accountSettings, setupAccount } from "./account";
import { BridgeFailure, createBridge, type PagePort } from "./bridge";
import { showConnection } from "./connect";
import { node, openPage } from "./dom";
import { createSettingsSync } from "./settings";
import { createTauri } from "./tauri";

interface PageRuntime {
  lastError?: unknown;
  connect: (extensionId: string, options: { name: string }) => PagePort;
}
const browser = (globalThis as { chrome?: { runtime?: PageRuntime } }).chrome;
const extensionId =
  document.querySelector<HTMLMetaElement>("meta[name=asc-extension]")?.content ?? "";
const extension = websiteExtensionClient(extensionId);
const openExtension = () =>
  extension(RPC.OPEN_CONNECTION, undefined, { timeoutMs: 5000 });
/** Chrome uses the new permission only after its idle worker stops, in 30 seconds. */
const WORKER_RESTART_MS = 35_000;

async function open(): Promise<PagePort> {
  const runtime = browser?.runtime;
  if (!runtime) throw new BridgeFailure(browser ? "no-extension" : "unsupported");
  await extension(RPC.HELLO, undefined, { timeoutMs: 3000 }).catch(() => {
    throw new BridgeFailure("no-extension");
  });
  const port = runtime.connect(extensionId, { name: DASHBOARD_PORT });
  // Reading the error keeps it out of the console.
  port.onDisconnect.addListener(() => void runtime.lastError);
  return port;
}

let retry: ReturnType<typeof setTimeout>;
const bridge = createBridge({
  open,
  changed(state) {
    clearTimeout(retry);
    if (state === "DESKTOP_PENDING")
      retry = setTimeout(() => void bridge.connect(), WORKER_RESTART_MS);
    if (state === "connected") sync.appArrived();
    else if (state !== "connecting") sync.appMissing();
    // While connecting, the page keeps its look.
    if (state !== "connecting")
      document.documentElement.classList.toggle("no-app", state !== "connected");
    render();
  },
  emit: (event, payload) => tauri.emit(event, payload),
});
let account: ReturnType<typeof setupAccount> | undefined;
function render() {
  showConnection(bridge.state(), {
    connect: (launch) => void bridge.connect(launch),
    openExtension: () => void openExtension().catch(() => undefined),
  });
  account?.showExtension(bridge.state());
}

const settings = location.pathname.replace(/\/$/, "").endsWith("/settings");
const sync = createSettingsSync({
  invoke: bridge.invoke,
  connected: () => bridge.state() === "connected",
  account: accountSettings,
  show: (values) => tauri.emit("asc:settings", values),
});
const tauri = createTauri(sync.invoke, {
  openLink: openPage,
  email: accountEmail,
  settings,
});
Object.assign(window, { __TAURI__: tauri.api });

// The user has signed in on the website, so the first screen of the app has nothing to offer.
localStorage.setItem("welcomed", "1");
// The browser zooms the page itself.
localStorage.removeItem("zoom");
window.addEventListener(
  "keydown",
  (event) => {
    if ((event.metaKey || event.ctrlKey) && !event.altKey && "+=-_0".includes(event.key))
      event.stopImmediatePropagation();
  },
  true,
);
window.addEventListener(
  "wheel",
  (event) => {
    if (event.ctrlKey) event.stopImmediatePropagation();
  },
  { capture: true, passive: true },
);

// Scripts of the page run before this event, so its buttons already work.
document.addEventListener("DOMContentLoaded", () => {
  account = setupAccount(openExtension);
  const { load } = account;
  for (const link of document.querySelectorAll("[data-open=account]"))
    link.addEventListener("click", () => void load());
  document.addEventListener("open-settings", (event) => {
    if ((event as CustomEvent).detail === "account") void load();
  });
  for (const theme of document.querySelectorAll("#theme-options button"))
    theme.removeAttribute("title");
  for (const [panel, text] of [
    ["#provider-defaults", "The models come from Codex and Claude Code on your computer. Connect Asc Desktop to choose them. Without it, the extension answers with Asc’s own model."],
    ["#connections, #accounts", "Codex and Claude Code run on your computer. Connect Asc Desktop to see them. The extension also works without it."],
  ])
    for (const item of document.querySelectorAll(panel))
      item.before(node("p", "muted small needs-app", text));
  if (settings) {
    void load();
    history.replaceState(null, "", "/dashboard");
  }
  render();
});
window.addEventListener("focus", () => {
  // The user may have just installed, opened or allowed something.
  if (!["connected", "connecting", "DESKTOP_PENDING"].includes(bridge.state()))
    void bridge.connect();
});
void bridge.connect();
