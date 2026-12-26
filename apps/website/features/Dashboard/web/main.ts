import { DASHBOARD_PORT, RPC, type DashboardCommand } from "@asc/contracts";
import { LANGUAGE_COOKIE, languageCookie } from "@/lang/cookie";
import { websiteExtensionClient } from "@/utils/extension-client";
import { t } from "../../../../desktop/ui/i18n.js";
import { accountEmail, accountId, accountSettings, setupAccount } from "./account";
import { BridgeFailure, createBridge, type PagePort } from "./bridge";
import { showConnection } from "./connect";
import { node, openPage } from "./dom";
import type { ExtensionState } from "./extension";
import { askToConnect } from "./link";
import { follow, isPaired, keepFor, openLocal, smaller, takeLink } from "./local";
import { showExtensionNotice } from "./notice";
import { createSettingsSync, startTheme } from "./settings";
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

let extensionState: ExtensionState = "checking";
/** The chat can work without the extension, so the page looks for it on its own. */
async function findExtension(): Promise<ExtensionState> {
  extensionState = !browser
    ? "unsupported"
    : await extension(RPC.HELLO, undefined, { timeoutMs: 3000 }).then(
        () => "installed" as const,
        () => "missing" as const,
      );
  render();
  return extensionState;
}

/** The connector from the terminal answers. Otherwise the calls go to Asc Desktop. */
let local = false;
let stopConnector = () => {};
async function open(): Promise<PagePort> {
  const looking = findExtension();
  // Without an answer about the account, the threads of this computer stay closed.
  const user = isPaired() ? await accountId().catch(() => undefined) : undefined;
  if (user) keepFor(user);
  const connector = user ? await openLocal() : undefined;
  local = !!connector;
  if (connector) {
    stopConnector = () => connector.postMessage({ stop: true });
    return connector;
  }
  const found = await looking;
  const runtime = browser?.runtime;
  if (found !== "installed" || !runtime)
    throw new BridgeFailure(found === "unsupported" ? "unsupported" : "no-extension");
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
    if (state === "connected" && !local) sync.appArrived();
    else if (state !== "connecting") sync.appMissing();
    // While connecting, the page keeps its look.
    if (state !== "connecting") {
      document.documentElement.classList.toggle("no-app", state !== "connected");
      document.documentElement.classList.toggle("local", state === "connected" && local);
    }
    render();
  },
  emit: (event, payload) => tauri.emit(event, payload),
});
let account: ReturnType<typeof setupAccount> | undefined;
/** The page tries again on its own. Only a click shows that it does. */
let quiet = false;
function render() {
  const state = bridge.state();
  // After a lost connection to the terminal, the next attempt finds the reason.
  const lost = local && state === "DESKTOP_UNAVAILABLE";
  if (!quiet || state !== "connecting") showConnection(lost ? "connecting" : state, {
    connect(launch) {
      quiet = false;
      void bridge.connect(launch);
    },
    openExtension: () => void openExtension().catch(() => undefined),
    paired: isPaired(),
  });
  // Only Asc Desktop can capture the screen.
  const title = document.querySelector("#empty h2");
  const hint = document.querySelector("#empty p")?.firstChild;
  if (title) title.textContent = local ? t("Ask anything") : t("Ask about your screen");
  if (hint) hint.nodeValue = `${local ? t("Attach an image or paste one with") : t("Capture a region or paste an image with")} `;
  account?.showExtension(extensionState);
  account?.showComputer(local && state === "connected");
  showExtensionNotice(extensionState, () =>
    document.dispatchEvent(new CustomEvent("open-settings", { detail: "account" })),
  );
}

const settings = location.pathname.replace(/\/$/, "").endsWith("/settings");
/** The scripts of the page run before this event. An answer that comes earlier would reach nobody. */
const pageReady = new Promise<unknown>((done) =>
  document.addEventListener("DOMContentLoaded", done, { once: true }),
);

async function followLink() {
  const address = takeLink();
  if (!address) return;
  // A connection of another account is gone first, so its link has to be allowed again.
  const user = await accountId().catch(() => undefined);
  if (user) keepFor(user);
  await pageReady;
  if (await follow(address, askToConnect)) location.reload();
  else void bridge.connect();
}
void followLink();
// A link opened in this tab changes only the part after #, which loads nothing.
window.addEventListener("hashchange", () => void followLink());

const sync = createSettingsSync({
  invoke: bridge.invoke,
  connected: () => bridge.state() === "connected" && !local,
  account: accountSettings,
  show: (values) => void pageReady.then(() => tauri.emit("asc:settings", values)),
});
async function invoke(command: DashboardCommand, args?: Record<string, unknown>) {
  if (command !== "send_message" || !local) return sync.invoke(command, args);
  const request = args?.request as { images: string[] };
  const images = await Promise.all(request.images.map(smaller));
  return sync.invoke(command, { ...args, request: { ...request, images } });
}
const tauri = createTauri(invoke, {
  openLink: openPage,
  email: accountEmail,
  settings,
  picture: () => localStorage.getItem("appIcon"),
});
Object.assign(window, { __TAURI__: tauri.api });

// The website reads the language on the server, so the choice is in a cookie. The page of
// Asc Desktop looks for it in localStorage, right after this script.
const chosen = document.cookie.match(new RegExp(`(?:^|; )${LANGUAGE_COOKIE}=(\\w+)`))?.[1];
if (chosen) localStorage.setItem("language", chosen);
else localStorage.removeItem("language");
document.addEventListener("language-changed", () => {
  document.cookie = languageCookie(localStorage.getItem("language"));
});
// The user has signed in on the website, so the first screen of the app has nothing to offer.
localStorage.setItem("welcomed", "1");
startTheme(document.querySelector<HTMLMetaElement>("meta[name=asc-theme]")?.content ?? "", localStorage);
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
  account = setupAccount(openExtension, () => stopConnector());
  const { load } = account;
  for (const link of document.querySelectorAll("[data-open=account]"))
    link.addEventListener("click", () => void load());
  document.addEventListener("open-settings", (event) => {
    if ((event as CustomEvent).detail === "account") void load();
  });
  for (const theme of document.querySelectorAll("#theme-options button"))
    theme.removeAttribute("title");
  for (const [panel, text] of [
    ["#provider-defaults", t("The models come from Codex and Claude Code on your computer. Connect them in the chat to choose.")],
    ["#connections, #accounts", t("Codex and Claude Code run on your computer. Connect them in the chat to see them here.")],
  ])
    for (const item of document.querySelectorAll(panel))
      item.before(node("p", "muted small needs-app", text));
  // The picture belongs to this browser, so it can change without a connection.
  document.querySelector<HTMLFieldSetElement>("#icon-picker")!.disabled = false;
  if (settings) {
    void load();
    history.replaceState(null, "", "/dashboard");
  }
  render();
});
window.addEventListener("focus", () => {
  // The user may have just installed, opened or allowed something.
  if (["connected", "connecting", "DESKTOP_PENDING"].includes(bridge.state())) return;
  quiet = true;
  void bridge.connect();
});
void bridge.connect();
