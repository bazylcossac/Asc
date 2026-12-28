import Card from "./components/Card";
import { Symbols } from "./components/Icon";
import { useEffect } from "react";
import type { Box } from "./lib/frame";
import { page } from "./lib/page";
import { AccountProvider } from "./components/Providers/AccountProvider";
import { AppProvider, useAppContext } from "./components/Providers/AppProvider";
import { ChatProvider } from "./components/Providers/ChatProvider";
import Selection from "./components/Selection";
import Settings from "./components/Settings";

/** Room for the shadow around a card. */
const EDGE = 14;

function visibleBoxes(): Box[] {
  const parts = document.querySelectorAll(
    ".asc-root :is(.shell, .pill, :popover-open)",
  );
  return [...parts]
    .map((part) => part.getBoundingClientRect())
    .filter(({ width, height }) => width && height)
    .map(({ x, y, width, height }) => [
      x - EDGE,
      y - EDGE,
      width + 2 * EDGE,
      height + 2 * EDGE,
      18 + EDGE,
    ]);
}

/** The frame covers the whole page, so it shows only the cards and leaves the rest to the page. */
function useClip() {
  const { screenshot, isCapturing, isSettingsOpen, cards } = useAppContext();
  const isEmpty = !cards.length && !isSettingsOpen;
  const isSelecting = !!screenshot;
  useEffect(() => {
    if (isCapturing) return;
    if (isSelecting) return page.show("all");
    if (isEmpty) return page.idle();
    let last = "";
    let frame = 0;
    const follow = () => {
      const boxes = visibleBoxes();
      const next = JSON.stringify(boxes);
      if (next !== last) page.show(boxes);
      last = next;
      frame = requestAnimationFrame(follow);
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, [isCapturing, isSelecting, isEmpty]);
  useEffect(() => {
    if (isSelecting || isSettingsOpen) page.focus();
  }, [isSelecting, isSettingsOpen]);
}

function Windows() {
  const { theme, screenshot, isSettingsOpen, cards } = useAppContext();
  useClip();
  return (
    <div className="asc-root overlay" data-theme={theme}>
      <Symbols />
      <AccountProvider>
        {cards.map((chat) => (
          <ChatProvider key={chat.id} chat={chat}>
            <Card chat={chat} />
          </ChatProvider>
        ))}
        {isSettingsOpen && <Settings />}
      </AccountProvider>
      {screenshot && <Selection />}
    </div>
  );
}

const App = () => (
  <AppProvider>
    <Windows />
  </AppProvider>
);

export default App;
