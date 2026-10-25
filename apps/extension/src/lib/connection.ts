import { EXTENSION_MESSAGES, type ExtensionSetupResult } from "@asc/contracts";

export function connectWithSetupToken(setupToken: string): Promise<ExtensionSetupResult> {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage(
      { type: EXTENSION_MESSAGES.EXTENSION_SETUP, setupToken: setupToken.trim() },
      (response: ExtensionSetupResult | undefined) => {
        if (chrome.runtime.lastError) {
          reject(new Error(chrome.runtime.lastError.message));
        } else if (!response) {
          reject(new Error("The extension did not respond. Reload it and try again."));
        } else if (!response.ok) {
          reject(new Error(response.error));
        } else {
          resolve(response);
        }
      },
    );
  });
}
