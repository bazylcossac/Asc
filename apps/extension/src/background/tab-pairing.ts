import { hasOnlyKeys, hashProof, isProof, isRecord, pairingCallbackCode, parseWebOrigin, randomProof } from "@asc/contracts";
import { OperationError, type MessageSender } from "./router";

export interface TabPairingAttempt {
  state: string;
  verifier: string;
  redirectUri: string;
  tabId: number;
  createdAt: number;
}

export interface TabPairingDependencies {
  webOrigin: string;
  redirectUri: string;
  read: () => Promise<unknown>;
  write: (attempt: TabPairingAttempt) => Promise<void>;
  clear: () => Promise<void>;
  createTab: () => Promise<number>;
  navigateTab: (tabId: number, url: string) => Promise<void>;
  closeTab: (tabId: number) => Promise<void>;
  complete: (redirectUrl: string, verifier: string, state: string) => Promise<unknown>;
  busy: () => boolean;
  now?: () => number;
}

const ATTEMPT_TTL = 5 * 60_000;

/** No open Promise/timer survives login: session storage owns the short-lived attempt. */
export function createTabPairing(dependencies: TabPairingDependencies) {
  const origin = parseWebOrigin(dependencies.webOrigin, true);
  const now = dependencies.now ?? Date.now;
  let processing = false;

  function attempt(value: unknown): TabPairingAttempt | undefined {
    if (!isRecord(value) || !hasOnlyKeys(value, ["state", "verifier", "redirectUri", "tabId", "createdAt"]) ||
      !isProof(value.state) || !isProof(value.verifier) || value.redirectUri !== dependencies.redirectUri ||
      typeof value.tabId !== "number" || !Number.isSafeInteger(value.tabId) || value.tabId < 0 ||
      typeof value.createdAt !== "number" || !Number.isSafeInteger(value.createdAt) || value.createdAt > now() || now() - value.createdAt >= ATTEMPT_TTL) return;
    return value as unknown as TabPairingAttempt;
  }

  async function start(): Promise<{ opened: true }> {
    if (processing || dependencies.busy()) throw new OperationError("BUSY");
    processing = true;
    let tabId: number | undefined;
    try {
      const verifier = randomProof();
      const state = randomProof();
      const authorization = new URL("/connect", origin);
      authorization.searchParams.set("state", state);
      authorization.searchParams.set("codeChallenge", await hashProof(verifier));
      authorization.searchParams.set("redirectUri", dependencies.redirectUri);
      authorization.searchParams.set("transport", "tab");
      // Bind the attempt before navigating. A fast page must not race tab creation.
      tabId = await dependencies.createTab();
      if (!Number.isSafeInteger(tabId) || tabId < 0) throw new Error("Invalid tab");
      await dependencies.write({ state, verifier, redirectUri: dependencies.redirectUri, tabId, createdAt: now() });
      await dependencies.navigateTab(tabId, authorization.href);
      return { opened: true };
    } catch {
      await dependencies.clear().catch(() => undefined);
      if (tabId !== undefined) await dependencies.closeTab(tabId).catch(() => undefined);
      throw new OperationError("AUTH_WINDOW_FAILED");
    } finally { processing = false; }
  }

  async function complete(redirectUrl: string, sender: MessageSender): Promise<void> {
    if (processing || dependencies.busy()) throw new OperationError("BUSY");
    processing = true;
    try {
      const current = attempt(await dependencies.read());
      let senderUrl: URL;
      try { senderUrl = new URL(sender.url ?? ""); }
      catch { throw new OperationError("FORBIDDEN"); }
      if (!current || sender.id !== undefined || sender.frameId !== 0 ||
        sender.tab?.id !== current.tabId || senderUrl.origin !== origin || senderUrl.pathname !== "/connect" ||
        (sender.origin !== undefined && sender.origin !== origin) ||
        !pairingCallbackCode(redirectUrl, current.redirectUri, current.state)) {
        throw new OperationError("CALLBACK_REJECTED");
      }
      // Consume before the network operation, including across worker restarts.
      // A failed/uncertain exchange requires a fresh user-initiated attempt.
      await dependencies.clear();
      await dependencies.complete(redirectUrl, current.verifier, current.state);
    } finally { processing = false; }
  }

  async function tabClosed(tabId: number) {
    if (processing) return;
    // Hold the same guard across the read/clear so an older close cannot clear a new attempt.
    processing = true;
    try {
      const current = await dependencies.read();
      if (isRecord(current) && current.tabId === tabId) await dependencies.clear();
    } finally { processing = false; }
  }

  async function cancel() {
    if (processing) throw new OperationError("BUSY");
    processing = true;
    try { await dependencies.clear(); }
    finally { processing = false; }
  }

  const hasPending = async () => !!attempt(await dependencies.read());
  return { start, complete, tabClosed, cancel, hasPending };
}
