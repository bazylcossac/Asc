import { CAPTURE_TAB, EXTENSION_MESSAGES } from "../globals/globals";
import { BASE_URL } from "../lib/constants";
import { setupConnection } from "./setup-connection";
import {
  isApiRequest,
  SW_MESSAGES,
  type ApiResponseMessage,
  type ApiErrorMessage,
} from "../lib/messaging";

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  console.log("[sw] message:", message?.type);

  // Handle API requests through service worker (bypasses CORS)
  if (isApiRequest(message)) {
    console.log("[sw] Handling API request:", message.endpoint, message.method);
    (async () => {
      try {
        const { requestId, endpoint, method, body, headers = {} } = message;

        // Build full URL
        const url = `${BASE_URL}${endpoint}`;
        console.log("[sw] Full URL:", url);

        // Prepare fetch options
        const fetchOptions: RequestInit = {
          method,
          headers: {
            "Content-Type": "application/json",
            ...headers,
          },
        };

        // Add body for methods that support it
        if (body && ["POST", "PUT", "PATCH"].includes(method)) {
          fetchOptions.body = JSON.stringify(body);
          // Log dataUrl if present (for debugging images)
          if (typeof body === "object" && "dataUrl" in body && body.dataUrl) {
            console.log("[sw] Captured image (click to view):", body.dataUrl);
          }
        }

        console.log("[sw] Making fetch request...");
        // Make the request
        const response = await fetch(url, fetchOptions);
        console.log("[sw] Response status:", response.status, response.ok);
        const data = await response.json();

        // Send response back to extension
        const responseMessage: ApiResponseMessage = {
          type: SW_MESSAGES.API_RESPONSE,
          requestId,
          data,
          status: response.status,
          ok: response.ok,
        };

        console.log("[sw] Sending response back to extension");
        sendResponse(responseMessage);
      } catch (error) {
        console.error("[sw] Error handling API request:", error);
        // Send error back to extension
        const errorMessage: ApiErrorMessage = {
          type: SW_MESSAGES.API_ERROR,
          requestId: message.requestId,
          error: error instanceof Error ? error.message : "Unknown error",
        };

        sendResponse(errorMessage);
      }
    })();

    return true; // Keep the message channel open for async response
  }

  if (message.type === CAPTURE_TAB) {
    chrome.tabs.captureVisibleTab({ format: "png" }, (dataUrl) => {
      if (chrome.runtime.lastError) {
        console.error("Capture failed:", chrome.runtime.lastError);
        sendResponse({
          success: false,
          error: chrome.runtime.lastError.message,
        });
      } else {
        sendResponse({ success: true, dataUrl });
      }
    });

    return true;
  }

  if (message.type === EXTENSION_MESSAGES.USER.USER_SETTINGS_UPDATE) {
    (async () => {
      try {
        const stored = await chrome.storage.local.get("settings");
        const settings = typeof stored.settings === "object" && stored.settings !== null
          ? stored.settings
          : {};
        await chrome.storage.local.set({
          settings: { ...settings, ...message.payload },
        });

        const updatedSettings = await chrome.storage.local.get("settings");

        console.log("UPDATED SETTINGS SAVED:", updatedSettings);

        sendResponse({ ok: true, settings: updatedSettings, error: null });
      } catch (error) {
        console.error("Failed to save user settings:", error);
        sendResponse({ ok: false, error: "Storage save failed" });
      }
    })();

    return true;
  }

  if (message.type === EXTENSION_MESSAGES.EXTENSION_SETUP) {
    void setupConnection(typeof message.setupToken === "string" ? message.setupToken : "", {
      baseUrl: BASE_URL,
      getStored: () => chrome.storage.local.get(["deviceId", "settings"]),
      saveStored: (items) => chrome.storage.local.set(items),
      request: fetch,
      createDeviceId: () => crypto.randomUUID(),
    }).then(sendResponse).catch((error: unknown) => {
      sendResponse({
        ok: false,
        error: error instanceof Error ? error.message : "Could not connect to Asc.",
      });
    });
    return true;
  }
});
