// FUNCTIONS SHOULD BE USED IN USEEFFECT FOR CLEANUP PURPOSES

type ExtensionMessage = {
  type?: string;
  message?: string;
  deviceId?: string;
  payload?: unknown;
};

export type MessageHandler<T = ExtensionMessage> = (data: T, event: MessageEvent) => void;

export type ListenForMessageOptions<T = ExtensionMessage> = {
  messageType: string;
  onMessage: MessageHandler<T>;
  onError?: (error: Error) => void;
  timeout?: number;
  onTimeout?: () => void;
  checkOrigin?: boolean;
  customOrigin?: string;
  filter?: (data: T) => boolean;
};

export type PostMessageOptions = {
  messageType: string;
  payload?: Record<string, unknown>;
  targetOrigin?: string;
  targetWindow?: Window;
};

export const sendMessage = ({
  messageType,
  payload = {},
  targetOrigin = "*",
  targetWindow = window,
}: PostMessageOptions): void => {
  try {
    const message = {
      type: messageType,
      ...payload,
    };
    targetWindow.postMessage(message, targetOrigin);
  } catch (error) {
    console.error(`Failed to send message of type ${messageType}:`, error);
    throw error;
  }
};

export const listenForMessage = <T = ExtensionMessage>({
  messageType,
  onMessage,
  onError,
  timeout,
  onTimeout,
  checkOrigin = true,
  customOrigin,
  filter,
}: ListenForMessageOptions<T>): (() => void) => {
  let timeoutId: NodeJS.Timeout | null = null;

  const handleMessage = (event: MessageEvent) => {
    try {
      const expectedOrigin = customOrigin || window.location.origin;
      if (checkOrigin && event.origin !== expectedOrigin) {
        return;
      }
      if (event.data?.type !== messageType) {
        return;
      }

      if (filter && !filter(event.data)) {
        return;
      }

      if (timeoutId) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }

      onMessage(event.data, event);
    } catch (error) {
      const err = error instanceof Error ? error : new Error(String(error));
      console.error(`Error handling message of type ${messageType}:`, err);
      onError?.(err);
    }
  };

  if (timeout && timeout > 0) {
    timeoutId = setTimeout(() => {
      onTimeout?.();
      cleanup();
    }, timeout);
  }

  window.addEventListener("message", handleMessage);

  const cleanup = () => {
    window.removeEventListener("message", handleMessage);
    if (timeoutId) {
      clearTimeout(timeoutId);
      timeoutId = null;
    }
  };

  return cleanup;
};

export const sendMessageAndWaitForResponse = <T = ExtensionMessage>({
  sendMessage: sendOptions,
  waitForMessage: listenOptions,
  timeout = 5000,
}: {
  sendMessage: PostMessageOptions;
  waitForMessage: Omit<
    ListenForMessageOptions<T>,
    "onMessage" | "timeout" | "onTimeout"
  >;
  timeout?: number;
}): Promise<T> => {
  return new Promise((resolve, reject) => {
    const cleanup = listenForMessage({
      ...listenOptions,
      onMessage: (data) => {
        resolve(data);
        cleanup();
      },
      timeout,
      onTimeout: () => {
        reject(
          new Error(
            `Timeout waiting for message: ${listenOptions.messageType}`,
          ),
        );
      },
      onError: (error) => {
        reject(error);
      },
    });

    try {
      sendMessage(sendOptions);
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
};

export const createMessageListener = <T = ExtensionMessage>(
  options: ListenForMessageOptions<T>,
): (() => void) => {
  return listenForMessage(options);
};
