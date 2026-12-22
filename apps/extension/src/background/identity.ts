import { getRedirectExtensionId, isExtensionId } from "@asc/contracts";
import { OperationError } from "./router";

export const AUTH_FLOW_REVISION = "auth-20261029-6-tab";

type LaunchWebAuthFlow = (
  options: { url: string; interactive: true },
  callback: (response?: string) => void,
) => void;

/** Read lastError inside the callback; return only allowlisted, non-sensitive errors. */
export function createIdentityAuthorization(
  launch: LaunchWebAuthFlow,
  lastError: () => string | undefined,
) {
  return (url: string): Promise<string> => new Promise((resolve, reject) => {
    try {
      launch({ url, interactive: true }, (response) => {
        const error = lastError();
        if (error) {
          const code = error === "The user did not approve access."
            ? "AUTH_WINDOW_CLOSED"
            : error === "Authorization page could not be loaded."
              ? "AUTH_WINDOW_LOAD_FAILED"
              : "AUTH_WINDOW_FAILED";
          reject(new OperationError(code));
        } else if (typeof response !== "string" || !response) {
          reject(new OperationError("AUTH_WINDOW_FAILED"));
        } else {
          resolve(response);
        }
      });
    } catch {
      reject(new OperationError("AUTH_WINDOW_FAILED"));
    }
  });
}

/**
 * Chromium's native web-auth flow intercepts chromiumapp.org. Some Chromium
 * forks substitute the hostname in the JavaScript getRedirectURL binding only.
 * Validate the browser's result, then use the native callback for our own ID.
 */
export function identityRedirectUri(extensionId: string, browserRedirect: string): string {
  if (!isExtensionId(extensionId) || getRedirectExtensionId(browserRedirect) !== extensionId)
    throw new Error("Unsupported extension callback");
  return `https://${extensionId}.chromiumapp.org/callback`;
}
