/**
 * Messaging layer for communication between extension and service worker
 * Provides a clean API for sending requests and handling responses
 *
 * Architecture:
 * Extension (content/popup) → Service Worker → Backend API → Service Worker → Extension
 *
 * This pattern solves CORS issues by routing all API requests through the service worker,
 * which has permissions to make cross-origin requests.
 *
 * @example
 * // Simple GET request
 * const data = await api.get('/settings/maintenance');
 *
 * @example
 * // POST request with body
 * const result = await api.post('/openrouter/describe', {
 *   dataUrl: 'data:image/png;base64,...',
 *   query: 'What is in this image?'
 * });
 *
 * @example
 * // With custom headers
 * const user = await api.get('/user/profile', {
 *   'Authorization': 'Bearer token123'
 * });
 *
 * @example
 * // With TypeScript type safety
 * interface User {
 *   id: string;
 *   name: string;
 * }
 * const user = await api.get<User>('/user/profile');
 */



// Message types for service worker communication
export const SW_MESSAGES = {
  API_REQUEST: "API_REQUEST",
  API_RESPONSE: "API_RESPONSE",
  API_ERROR: "API_ERROR",
} as const;

// Request/Response types
export type ApiMethod = "GET" | "POST" | "PUT" | "DELETE" | "PATCH";

export interface ApiRequestMessage {
  type: typeof SW_MESSAGES.API_REQUEST;
  requestId: string;
  endpoint: string;
  method: ApiMethod;
  body?: unknown;
  headers?: Record<string, string>;
}

export interface ApiResponseMessage {
  type: typeof SW_MESSAGES.API_RESPONSE;
  requestId: string;
  data: unknown;
  status: number;
  ok: boolean;
}

export interface ApiErrorMessage {
  type: typeof SW_MESSAGES.API_ERROR;
  requestId: string;
  error: string;
  status?: number;
}

type MessageFromSW = ApiResponseMessage | ApiErrorMessage;

/**
 * Send an API request through the service worker
 * @param endpoint - API endpoint (e.g., '/user/settings')
 * @param options - Request options
 * @returns Promise that resolves with the response data
 */
export async function sendApiRequest<T = unknown>(
  endpoint: string,
  options: {
    method?: ApiMethod;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
): Promise<T> {
  return new Promise((resolve, reject) => {
    const requestId = crypto.randomUUID();
    const { method = "GET", body, headers = {} } = options;

    const message: ApiRequestMessage = {
      type: SW_MESSAGES.API_REQUEST,
      requestId,
      endpoint,
      method,
      body,
      headers,
    };

    console.log("[messaging] Sending API request to SW:", method, endpoint);

    // Send message to service worker
    chrome.runtime.sendMessage(message, (response: MessageFromSW | undefined) => {
      // Check for Chrome runtime errors
      if (chrome.runtime.lastError) {
        console.error(
          "[messaging] Chrome runtime error:",
          chrome.runtime.lastError,
        );
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }

      console.log("[messaging] Received response from SW:", response);

      if (!response) {
        reject(new Error("No response from service worker"));
        return;
      }

      // Handle response
      if (response.type === SW_MESSAGES.API_RESPONSE) {
        if (response.ok) {
          console.log("[messaging] Request successful");
          resolve(response.data as T);
        } else {
          console.error(
            "[messaging] Request failed:",
            response.status,
            response.data,
          );
          reject(
            new Error(
              `API request failed with status ${response.status}: ${JSON.stringify(response.data)}`,
            ),
          );
        }
      } else if (response.type === SW_MESSAGES.API_ERROR) {
        console.error("[messaging] API error:", response.error);
        reject(new Error(response.error));
      } else {
        console.error("[messaging] Unknown response type:", response);
        reject(new Error("Unknown response type from service worker"));
      }
    });
  });
}

/**
 * Helper functions for common HTTP methods
 */
export const api = {
  /**
   * Send GET request
   */
  get: <T = unknown>(endpoint: string, headers?: Record<string, string>) =>
    sendApiRequest<T>(endpoint, { method: "GET", headers }),

  /**
   * Send POST request
   */
  post: <T = unknown>(
    endpoint: string,
    body?: unknown,
    headers?: Record<string, string>,
  ) => sendApiRequest<T>(endpoint, { method: "POST", body, headers }),

  /**
   * Send PUT request
   */
  put: <T = unknown>(
    endpoint: string,
    body?: unknown,
    headers?: Record<string, string>,
  ) => sendApiRequest<T>(endpoint, { method: "PUT", body, headers }),

  /**
   * Send PATCH request
   */
  patch: <T = unknown>(
    endpoint: string,
    body?: unknown,
    headers?: Record<string, string>,
  ) => sendApiRequest<T>(endpoint, { method: "PATCH", body, headers }),

  /**
   * Send DELETE request
   */
  delete: <T = unknown>(endpoint: string, headers?: Record<string, string>) =>
    sendApiRequest<T>(endpoint, { method: "DELETE", headers }),
};

/**
 * Type guard to check if a message is an API request
 */
export function isApiRequest(message: unknown): message is ApiRequestMessage {
  return typeof message === "object" && message !== null && "type" in message && message.type === SW_MESSAGES.API_REQUEST;
}
