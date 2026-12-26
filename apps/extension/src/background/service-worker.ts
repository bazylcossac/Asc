import {
  parseRpcRequest,
  parseWebOrigin,
  isRecord,
  isRequestId,
  isProof,
  parsePreferences,
  DASHBOARD_PORT,
  DEFAULT_PREFERENCES,
  DESKTOP_HOST,
  DESKTOP_PORT,
  type Preferences,
} from "@asc/contracts";
import { BASE_URL } from "../lib/constants";
import { createAccountController } from "./account";
import {
  createMessageRouter,
  isContentScript,
  isDashboard,
  type MessageSender,
} from "./router";
import { createDesktop } from "./desktop";
import { createCapture } from "./capture";
import { createSettings } from "./settings";
import { createIdentityAuthorization, identityRedirectUri } from "./identity";
import { createTabPairing } from "./tab-pairing";

const WEB_ORIGIN = parseWebOrigin(
  import.meta.env.VITE_ASC_WEB_ORIGIN || "http://localhost:3000",
  true,
);

const ready = (async () => {
  await chrome.storage.local.setAccessLevel({
    accessLevel: "TRUSTED_CONTEXTS",
  });
  await chrome.storage.session.setAccessLevel({
    accessLevel: "TRUSTED_CONTEXTS",
  });
  await chrome.storage.local.remove("tokens"); // Old bearer tokens were issued by the unsafe setup flow.
})();
void ready.catch(() => undefined); // Every handler still awaits ready and fails closed.

async function notifyAccountChange() {
  void chrome.runtime
    .sendMessage({ protocolVersion: 1, type: "asc.account.changed" })
    .catch(() => undefined);
  const tabs = await chrome.tabs.query({});
  await Promise.allSettled(
    tabs
      .filter((tab) => tab.id !== undefined)
      .map((tab) =>
        chrome.tabs.sendMessage(tab.id!, {
          protocolVersion: 1,
          type: "asc.account.changed",
        }),
      ),
  );
}

const account = createAccountController({
  deviceLabel: `${navigator.userAgent.includes("Edg/") ? "Edge" : "Chrome"} on ${navigator.userAgent.includes("Windows") ? "Windows" : navigator.userAgent.includes("Mac") ? "macOS" : "Linux"}`,
  webOrigin: WEB_ORIGIN,
  apiOrigin: BASE_URL,
  redirectUri: identityRedirectUri(chrome.runtime.id, chrome.identity.getRedirectURL("callback")),
  accountChanged: async () => {
    await settings.forget();
    await notifyAccountChange();
  },
  authorize: createIdentityAuthorization(
    (options, callback) => chrome.identity.launchWebAuthFlow(options, callback),
    () => chrome.runtime.lastError?.message,
  ),
  request: (url, init) => fetch(url, init),
  getDeviceId: async () => {
    const { deviceId } = await chrome.storage.local.get("deviceId");
    if (isRequestId(deviceId)) return deviceId;
    const value = crypto.randomUUID();
    await chrome.storage.local.set({ deviceId: value });
    return value;
  },
  readRefresh: async () => {
    const { account } = await chrome.storage.local.get("account");
    if (
      !isRecord(account) ||
      !isProof(account.refreshToken) ||
      !isRequestId(account.sessionId) ||
      typeof account.accountLabel !== "string" ||
      typeof account.refreshExpiresAt !== "number"
    )
      return;
    return {
      refreshToken: account.refreshToken,
      sessionId: account.sessionId,
      accountLabel: account.accountLabel,
      refreshExpiresAt: account.refreshExpiresAt,
    };
  },
  readAccess: async () => {
    const { access } = await chrome.storage.session.get("access");
    if (
      !isRecord(access) ||
      typeof access.accessToken !== "string" ||
      !isRequestId(access.sessionId) ||
      typeof access.accountLabel !== "string" ||
      typeof access.accessExpiresAt !== "number"
    )
      return;
    return {
      accessToken: access.accessToken,
      sessionId: access.sessionId,
      accountLabel: access.accountLabel,
      accessExpiresAt: access.accessExpiresAt,
    };
  },
  writeCredentials: async (credentials) => {
    try {
      await chrome.storage.local.set({
        account: {
          refreshToken: credentials.refreshToken,
          sessionId: credentials.sessionId,
          accountLabel: credentials.accountLabel,
          refreshExpiresAt: credentials.refreshExpiresAt,
        },
      });
      await chrome.storage.session.set({
        access: {
          accessToken: credentials.accessToken,
          sessionId: credentials.sessionId,
          accountLabel: credentials.accountLabel,
          accessExpiresAt: credentials.accessExpiresAt,
        },
      });
    } catch {
      await Promise.allSettled([
        chrome.storage.local.remove("account"),
        chrome.storage.session.remove("access"),
      ]);
      throw new Error("Could not store account");
    }
  },
  clearCredentials: async () => {
    await Promise.all([
      chrome.storage.local.remove("account"),
      chrome.storage.session.remove("access"),
      settings.forget(),
    ]);
    void notifyAccountChange().catch(() => undefined);
  },
});

const tabPairing = createTabPairing({
  webOrigin: WEB_ORIGIN,
  redirectUri: identityRedirectUri(chrome.runtime.id, chrome.identity.getRedirectURL("callback")),
  read: async () => (await chrome.storage.session.get("pairingAttempt")).pairingAttempt,
  write: async (attempt) => { await chrome.storage.session.set({ pairingAttempt: attempt }); },
  clear: async () => { await chrome.storage.session.remove("pairingAttempt"); },
  createTab: async () => {
    const tab = await chrome.tabs.create({ url: "about:blank", active: true });
    if (tab.id === undefined) throw new Error("Could not open authorization tab");
    return tab.id;
  },
  navigateTab: async (id, url) => { await chrome.tabs.update(id, { url, active: true }); },
  closeTab: async (id) => { await chrome.tabs.remove(id); },
  complete: account.completePairing,
  busy: account.isPairing,
});

chrome.tabs.onRemoved.addListener((tabId) => {
  void ready.then(() => tabPairing.tabClosed(tabId)).catch(() => undefined);
});

const capture = createCapture(
  (id) => chrome.tabs.get(id),
  (windowId) =>
    new Promise((resolve, reject) => {
      chrome.tabs.captureVisibleTab(windowId, { format: "png" }, (dataUrl) => {
        if (chrome.runtime.lastError || !dataUrl)
          reject(new Error("Capture failed"));
        else resolve(dataUrl);
      });
    }),
  (tabId, windowId, invalidate) => {
    const activated = (info: chrome.tabs.OnActivatedInfo) => {
      if (info.windowId === windowId) invalidate();
    };
    const updated = (id: number, change: chrome.tabs.OnUpdatedInfo) => {
      if (
        id === tabId &&
        (change.url !== undefined || change.status === "loading")
      )
        invalidate();
    };
    const removed = (id: number) => {
      if (id === tabId) invalidate();
    };
    chrome.tabs.onActivated.addListener(activated);
    chrome.tabs.onUpdated.addListener(updated);
    chrome.tabs.onRemoved.addListener(removed);
    return () => {
      chrome.tabs.onActivated.removeListener(activated);
      chrome.tabs.onUpdated.removeListener(updated);
      chrome.tabs.onRemoved.removeListener(removed);
    };
  },
);

async function readPreferences(): Promise<Preferences> {
  const { preferences } = await chrome.storage.local.get("preferences");
  const saved = parsePreferences(preferences);
  // The permission can also be revoked from Chrome's own extension settings.
  const allowed =
    saved?.desktop &&
    (await chrome.permissions.contains({ permissions: ["nativeMessaging"] }));
  return allowed ? saved : DEFAULT_PREFERENCES;
}

const desktop = createDesktop({
  enabled: async () => (await readPreferences()).desktop,
  dashboardEnabled: async () => {
    await ready;
    return (await readPreferences()).dashboard;
  },
  connect: () =>
    typeof chrome.runtime.connectNative === "function"
      ? () => chrome.runtime.connectNative(DESKTOP_HOST)
      : undefined,
  lastError: () => chrome.runtime.lastError?.message,
});

const settings = createSettings({
  load: async () => {
    const response = await account.authenticatedRequest("/user/settings");
    if (!response.ok) throw new Error("Request failed");
    return (await response.json())?.settings;
  },
  read: async () => (await chrome.storage.local.get("settings")).settings,
  write: (saved) => chrome.storage.local.set({ settings: saved }),
  // Version 0.6.0 kept only the theme.
  clear: () => chrome.storage.local.remove(["settings", "theme"]),
});

const router = createMessageRouter(
  {
    extensionId: chrome.runtime.id,
    webOrigin: WEB_ORIGIN,
    version: chrome.runtime.getManifest().version,
  },
  {
    ready,
    openConnection: () => chrome.runtime.openOptionsPage(),
    websiteSignedIn: async () => {
      // Deduplicate OAuth callbacks across tabs and worker restarts. No credentials
      // or account identifiers are accepted from the website notification.
      const { lastWebsiteSignIn } =
        await chrome.storage.session.get("lastWebsiteSignIn");
      if (
        typeof lastWebsiteSignIn === "number" &&
        Date.now() - lastWebsiteSignIn < 10_000
      )
        return;
      await chrome.storage.session.set({ lastWebsiteSignIn: Date.now() });
      void chrome.runtime
        .sendMessage({ protocolVersion: 1, type: "asc.website.signed-in" })
        .catch(() => undefined);
      if (!account.isPairing() && !(await tabPairing.hasPending()))
        await chrome.runtime.openOptionsPage();
    },
    startPairing: async () => {
      await tabPairing.cancel();
      return account.startPairing();
    },
    startTabPairing: tabPairing.start,
    completePairing: tabPairing.complete,
    connectionStatus: account.status,
    disconnect: async () => {
      await tabPairing.cancel();
      await account.disconnect();
    },
    capture,
    describe: async (body) => {
      const response = await account.authenticatedRequest(
        "/openrouter/describe",
        body,
      );
      if (!response.ok) throw new Error("Request failed");
      return response.json();
    },
    preferences: readPreferences,
    setPreferences: async (change) => {
      const next = { ...(await readPreferences()), ...change };
      if (!next.desktop) {
        next.provider = "asc";
        next.dashboard = false;
      }
      await chrome.storage.local.set({ preferences: next });
      if (!next.dashboard) desktop.closeDashboards();
      return readPreferences();
    },
    desktopStatus: desktop.status,
    settings: settings.read,
    maintenance: async () => {
      const response = await fetch(`${BASE_URL}/settings/maintenance`, {
        cache: "no-store",
        credentials: "omit",
        redirect: "error",
        signal: AbortSignal.timeout(5000),
      });
      if (!response.ok) throw new Error("Request failed");
      return response.json();
    },
  },
);

function register(handler: typeof router.internal) {
  return (
    message: unknown,
    sender: chrome.runtime.MessageSender,
    sendResponse: (response: unknown) => void,
  ) => {
    if (!parseRpcRequest(message)) return false;
    void handler(message, sender as MessageSender)
      .then((response) => {
        if (response) sendResponse(response);
      })
      .catch(() => undefined); // Never forward raw exceptions, credentials or response bodies.
    return true;
  };
}
chrome.runtime.onMessage.addListener(register(router.internal));
chrome.runtime.onMessageExternal.addListener(register(router.external));
chrome.runtime.onConnect.addListener((port) => {
  if (port.name !== DESKTOP_PORT) return;
  if (!isContentScript(port.sender as MessageSender, chrome.runtime.id))
    return port.disconnect();
  desktop.answer(port);
});
chrome.runtime.onConnectExternal.addListener((port) => {
  if (
    port.name !== DASHBOARD_PORT ||
    !isDashboard(port.sender as MessageSender, WEB_ORIGIN)
  )
    return port.disconnect();
  desktop.dashboard(port);
});
// Chrome owns these shortcuts, so users can change them and conflicts stay unassigned.
chrome.commands.onCommand.addListener((command, tab) => {
  if (tab?.id === undefined) return;
  void chrome.tabs
    .sendMessage(
      tab.id,
      { protocolVersion: 1, type: "asc.command", command },
      { frameId: 0 },
    )
    .catch(() => undefined); // Chrome pages and tabs opened before installation have no Asc UI.
});
chrome.action.onClicked.addListener(() => {
  void chrome.runtime.openOptionsPage();
});
