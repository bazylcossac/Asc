import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type PropsWithChildren,
} from "react";
import { RPC, isRecord } from "@asc/contracts";
import { crop } from "@/lib/image";
import { extensionRequest } from "@/lib/rpc-client";
import type { Area, Picture } from "@/lib/types";

/** The server accepts this many in one question. */
export const MAX_IMAGES = 4;

type AppContextType = {
  theme: string;
  isSettingsOpen: boolean;
  closeSettings: () => void;
  /** The page as it was when the user started to select a region. */
  screenshot: string | null;
  startSelection: () => void;
  cancelSelection: () => void;
  finishSelection: (area: Area) => void;
  /** The card is on the page. */
  isOpen: boolean;
  /** The card steps aside, so it is not in the screenshot. */
  isCapturing: boolean;
  /** The last selected region. The card opens next to it. */
  region: Area | null;
  /** Images that go with the next question. */
  images: Picture[];
  setImages: (change: (images: Picture[]) => Picture[]) => void;
  notice: string;
  setNotice: (notice: string) => void;
  close: () => void;
};

const AppContext = createContext<AppContextType | null>(null);

const nextFrame = () =>
  new Promise((resolve) => requestAnimationFrame(resolve));

export const AppProvider = ({ children }: PropsWithChildren) => {
  const [theme, setTheme] = useState("dark");
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [screenshot, setScreenshot] = useState<string | null>(null);
  const [isCapturing, setIsCapturing] = useState(false);
  const [region, setRegion] = useState<Area | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [images, setImages] = useState<Picture[]>([]);
  const [notice, setNotice] = useState("");
  const capturing = useRef(false);

  const loadTheme = useCallback(() => {
    void extensionRequest(RPC.THEME)
      .then((result) => setTheme(result.theme ?? "dark"))
      .catch(() => undefined); // The last known theme is fine.
  }, []);

  const cancelSelection = useCallback(() => setScreenshot(null), []);

  const startSelection = useCallback(async () => {
    if (capturing.current) return;
    capturing.current = true;
    setNotice("");
    setIsSettingsOpen(false);
    setIsCapturing(true);
    loadTheme();
    try {
      // The first frame hides the card and the second one shows the page without it.
      await nextFrame();
      await nextFrame();
      setScreenshot((await extensionRequest(RPC.CAPTURE)).dataUrl);
    } catch {
      setNotice("Could not capture this page. Please try again.");
    } finally {
      capturing.current = false;
      setIsCapturing(false);
    }
  }, [loadTheme]);

  const finishSelection = useCallback(
    async (area: Area) => {
      if (!screenshot) return;
      setScreenshot(null);
      try {
        const dataUrl = await crop(screenshot, area);
        setImages((all) =>
          all.length < MAX_IMAGES
            ? [...all, { id: crypto.randomUUID(), name: "Region", dataUrl }]
            : all,
        );
        if (images.length >= MAX_IMAGES)
          setNotice(`One message can have up to ${MAX_IMAGES} images.`);
      } catch {
        setNotice("Could not cut out this region. Please try again.");
      }
      setRegion(area);
      setIsOpen(true);
    },
    [screenshot, images.length],
  );

  const close = useCallback(() => {
    setIsOpen(false);
    setRegion(null);
  }, []);

  // Shortcuts come from chrome.commands, so the page never sees or competes for them.
  useEffect(() => {
    const handleCommand = (
      message: unknown,
      sender: chrome.runtime.MessageSender,
    ) => {
      if (
        sender.id !== chrome.runtime.id ||
        !isRecord(message) ||
        message.protocolVersion !== 1 ||
        message.type !== "asc.command"
      )
        return;
      if (message.command === "open-settings") {
        cancelSelection();
        loadTheme();
        setIsSettingsOpen((open) => !open);
      }
      if (message.command === "select-area") {
        if (screenshot) cancelSelection();
        else void startSelection();
      }
    };
    chrome.runtime.onMessage.addListener(handleCommand);
    return () => chrome.runtime.onMessage.removeListener(handleCommand);
  }, [screenshot, startSelection, cancelSelection, loadTheme]);

  return (
    <AppContext.Provider
      value={{
        theme,
        isSettingsOpen,
        closeSettings: () => setIsSettingsOpen(false),
        screenshot,
        startSelection: () => void startSelection(),
        cancelSelection,
        finishSelection: (area) => void finishSelection(area),
        isOpen,
        isCapturing,
        region,
        images,
        setImages,
        notice,
        setNotice,
        close,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

export const useAppContext = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error("useAppContext must be used within an AppProvider");
  }
  return context;
};
