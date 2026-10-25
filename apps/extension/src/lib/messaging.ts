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

import { BASE_URL } from "./constants";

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
    chrome.runtime.sendMessage(message, (response: MessageFromSW) => {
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
   * Send POST request with streaming response (SSE)
   */
  postStream: async (
    endpoint: string,
    body: unknown,
    onChunk: (chunk: string) => void,
    onComplete?: () => void,
    onError?: (error: Error) => void,
  ) => {
    try {
      const url = `${BASE_URL}${endpoint}`;
      console.log("[messaging] Starting stream to:", url);

      const response = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
      });

      if (!response.ok) {
        throw new Error(`Stream failed with status ${response.status}`);
      }

      const reader = response.body?.getReader();
      const decoder = new TextDecoder();

      if (!reader) {
        throw new Error("No reader available");
      }

      while (true) {
        const { done, value } = await reader.read();

        if (done) {
          console.log("[messaging] Stream complete");
          onComplete?.();
          break;
        }

        const chunk = decoder.decode(value, { stream: true });
        const lines = chunk.split("\n");

        for (const line of lines) {
          if (line.startsWith("data: ")) {
            const data = line.slice(6);
            if (data === "[DONE]") {
              continue;
            }
            try {
              const parsed = JSON.parse(data);
              const content = parsed.choices?.[0]?.delta?.content;
              if (content) {
                onChunk(content);
              }
            } catch {
              console.warn("[messaging] Failed to parse SSE data:", data);
            }
          }
        }
      }
    } catch (error) {
      console.error("[messaging] Stream error:", error);
      onError?.(error instanceof Error ? error : new Error("Stream failed"));
    }
  },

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
