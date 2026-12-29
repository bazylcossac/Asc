import type { MessageSender } from "./router";
import { OperationError } from "./router";

interface Tab {
  id?: number;
  windowId: number;
  active: boolean;
  url?: string;
}
export function createCapture(
  getTab: (id: number) => Promise<Tab>,
  captureWindow: (windowId: number) => Promise<string>,
  watch?: (
    tabId: number,
    windowId: number,
    invalidate: () => void,
  ) => () => void,
) {
  return async (sender: MessageSender): Promise<string> => {
    if (typeof sender.tab?.id !== "number")
      throw new OperationError("FORBIDDEN");
    let invalidated = false;
    const stop = watch?.(sender.tab.id, sender.tab.windowId!, () => {
      invalidated = true;
    });
    try {
      const matches = (tab: Tab) =>
        tab.id === sender.tab?.id &&
        tab.windowId === sender.tab?.windowId &&
        tab.active &&
        !!tab.url &&
        tab.url === sender.tab.url;
      const before = await getTab(sender.tab.id);
      if (!matches(before)) throw new OperationError("FORBIDDEN");
      const image = await captureWindow(before.windowId);
      if (!matches(await getTab(sender.tab.id)) || invalidated)
        throw new OperationError("FORBIDDEN");
      return image;
    } finally {
      stop?.();
    }
  };
}
