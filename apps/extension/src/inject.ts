import { createRoot } from "react-dom/client";
import { createElement } from "react";
import styles from "./index.css?inline";
import App from "./App";
import { EXTENSION_MESSAGES } from "./globals/globals";
import { normalizeDeviceId } from "./lib/device";
import { connectWithSetupToken } from "./lib/connection";

(() => {
  const ascWindow = window as Window & { __ASC_OVERLAY__?: boolean };
  if (ascWindow.__ASC_OVERLAY__) return;
  ascWindow.__ASC_OVERLAY__ = true;

  const container = document.createElement("div");
  container.id = "asc-overlay-root";
  document.body.appendChild(container);

  const shadow = container.attachShadow({ mode: "open" });
  const root = document.createElement("div");
  root.className = "dark";
  shadow.appendChild(root);

  const style = document.createElement("style");
  style.textContent = styles;
  shadow.appendChild(style);

  window.addEventListener("message", async (event) => {
    if (event.source !== window || !event.data || typeof event.data !== "object") return;
    const data = event.data;

    if (data.type === EXTENSION_MESSAGES.USER.USER_SETTINGS_UPDATE) {
      chrome.runtime.sendMessage(
        { type: data.type, payload: data.payload },
        (response) => {
          if (chrome.runtime.lastError || !response?.ok) return;
          window.postMessage({
            type: EXTENSION_MESSAGES.USER.USER_SETTINGS_RESPONSE,
            payload: response.settings,
          }, window.location.origin);
        },
      );
    }

    if (data.type === EXTENSION_MESSAGES.PING_EXTENSION) {
      const { deviceId } = await chrome.storage.local.get("deviceId");
      window.postMessage({
        type: EXTENSION_MESSAGES.EXTENSION_READY,
        deviceId: normalizeDeviceId(deviceId),
      }, window.location.origin);
    }

    if (data.type === EXTENSION_MESSAGES.EXTENSION_SETUP && typeof data.setupToken === "string") {
      try {
        const result = await connectWithSetupToken(data.setupToken);
        if (result.ok) {
          window.postMessage({
            type: EXTENSION_MESSAGES.EXTENSION_PAIRED,
            deviceId: result.deviceId,
            sessionId: result.sessionId,
          }, window.location.origin);
        }
      } catch (error) {
        window.postMessage({
          type: EXTENSION_MESSAGES.EXTENSION_ERROR,
          message: error instanceof Error ? error.message : "Could not connect to Asc.",
        }, window.location.origin);
      }
    }
  });

  const reactRoot = createRoot(root);
  reactRoot.render(createElement(App));
})();
