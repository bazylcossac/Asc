import { createRoot } from "react-dom/client";
import { createElement } from "react";
import styles from "./index.css?inline";
import App from "./App";
import { EXTENSION_MESSAGES } from "./globals/globals";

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

  // wiadomosci nasluchujace z webapp

  window.addEventListener("message", async (e) => {
    if (e.source !== window) return;
    const data = e.data;

    if (data.type === EXTENSION_MESSAGES.USER.USER_SETTINGS_UPDATE) {
      console.log("RECIVED USER SETTINGS MESSAGE", data.payload);
      chrome.runtime.sendMessage(
        {
          type: EXTENSION_MESSAGES.USER.USER_SETTINGS_UPDATE,
          payload: data.payload,
        },
        (response) => {
          window.postMessage({
            type: EXTENSION_MESSAGES.USER.USER_SETTINGS_RESPONSE,
            payload: response.settings,
          });
        },
      );
    }

    if (data?.type === EXTENSION_MESSAGES.PING_EXTENSION) {
      const { deviceId } = await chrome.storage.local.get("deviceId");

      console.log(
        "Sending EXTENSION_READY message with deviceId:",
        /// @ts-expect-error TO FIX
        deviceId!.deviceId!,
      );

      window.postMessage(
        {
          type: EXTENSION_MESSAGES.EXTENSION_READY,
          /// @ts-expect-error TO FIX
          deviceId: deviceId!.deviceId!,
        },
        "*",
      );
    }

    if (
      data?.type === EXTENSION_MESSAGES.EXTENSION_SETUP &&
      typeof data.setupToken === "string"
    ) {
      console.log("Received setup token:", data.setupToken);
      chrome.runtime.sendMessage(
        {
          type: EXTENSION_MESSAGES.EXTENSION_SETUP,
          setupToken: data.setupToken,
        },
        (response) => {
          window.postMessage(
            {
              type: EXTENSION_MESSAGES.EXTENSION_PAIRED,
              payload: response,
            },
            "*",
          );
        },
      );
    }
  });

  // wiadomosci zwrotne do webapp  przerobic to na respoonse z chrome ruetime message

  chrome.runtime.onMessage.addListener((message) => {
    if (message.type === EXTENSION_MESSAGES.EXTENSION_PAIRED) {
      console.log("RECIVED PAIRDED MESSAGE");
      window.postMessage(
        {
          type: EXTENSION_MESSAGES.EXTENSION_PAIRED,
          sessionId: message.sessionId,
        },
        "*",
      );
    }

    if (message.type === EXTENSION_MESSAGES.EXTENSION_ERROR) {
      console.log("RECIVED EXTENSION ERROR MESSAGE", message.message);
      window.postMessage(
        { type: EXTENSION_MESSAGES.EXTENSION_ERROR, message: message.message },
        "*",
      );
    }
  });

  const reactRoot = createRoot(root);
  reactRoot.render(createElement(App));
})();
