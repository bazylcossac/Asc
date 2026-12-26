import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type PropsWithChildren,
  type RefObject,
} from "react";
import { RPC, isRecord, type Place, type WindowSettings } from "@asc/contracts";
import { crop } from "@/lib/image";
import { extensionRequest } from "@/lib/rpc-client";
import type { Point } from "@/lib/placement";
import type { Area, Chat } from "@/lib/types";

/** The server accepts this many in one question. */
export const MAX_IMAGES = 4;

/** Where a card belongs. It moves up from here only while it is too tall to fit. */
export type Spot = Point & {
  region: Area;
  /** Which of the user's places the card took. It is free again once the card moves away. */
  place?: number;
};

type AppContextType = {
  theme: string;
  isSettingsOpen: boolean;
  closeSettings: () => void;
  /** The page as it was when the user started to select a region. */
  screenshot: string | null;
  /** The new region joins the given chat. Without one, the settings decide. */
  startSelection: (chatId?: string) => void;
  cancelSelection: () => void;
  finishSelection: (area: Area) => void;
  /** The cards step aside, so they are not in the screenshot. */
  isCapturing: boolean;
  cards: Chat[];
  changeChat: (id: string, change: (chat: Chat) => Partial<Chat>) => void;
  /** Brings a card in front of the others. */
  touch: (id: string) => void;
  close: (id: string) => void;
  /** The places that the user chose for new chats. Empty when Asc picks them. */
  places: Place[];
  /** Where the cards are, so a new one does not cover them. */
  spots: RefObject<Map<string, Spot>>;
};

const AppContext = createContext<AppContextType | null>(null);

const NO_PLACES: Place[] = [];
/** The settings load while the user selects. A slow server must not hold the chat back. */
const SETTINGS_WAIT_MS = 700;

const lastUsed = (cards: Chat[]) =>
  cards.reduce<Chat | undefined>(
    (last, card) => (last && last.used > card.used ? last : card),
    undefined,
  );

const nextFrame = () =>
  new Promise((resolve) => requestAnimationFrame(resolve));

export const AppProvider = ({ children }: PropsWithChildren) => {
  const [settings, setSettings] = useState<WindowSettings>({});
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [screenshot, setScreenshot] = useState<string | null>(null);
  const [isCapturing, setIsCapturing] = useState(false);
  const [cards, setCards] = useState<Chat[]>([]);
  const capturing = useRef(false);
  /** The chat whose button started the selection. */
  const target = useRef<string>(undefined);
  const loading = useRef<Promise<WindowSettings | undefined>>(undefined);
  const spots = useRef(new Map<string, Spot>());

  const loadSettings = useCallback(() => {
    loading.current = extensionRequest(RPC.SETTINGS)
      .then((result) => {
        setSettings(result);
        return result;
      })
      .catch(() => undefined); // The last known settings are fine.
  }, []);

  const changeChat = useCallback(
    (id: string, change: (chat: Chat) => Partial<Chat>) =>
      setCards((all) =>
        all.map((chat) =>
          chat.id === id ? { ...chat, ...change(chat) } : chat,
        ),
      ),
    [],
  );

  const touch = useCallback(
    (id: string) =>
      setCards((all) => {
        const last = lastUsed(all);
        if (!last || last.id === id) return all;
        return all.map((chat) =>
          chat.id === id ? { ...chat, used: last.used + 1 } : chat,
        );
      }),
    [],
  );

  const close = useCallback(
    (id: string) => setCards((all) => all.filter((chat) => chat.id !== id)),
    [],
  );

  const cancelSelection = useCallback(() => setScreenshot(null), []);

  const startSelection = useCallback(
    async (chatId?: string) => {
      if (capturing.current) return;
      capturing.current = true;
      target.current = chatId;
      setCards((all) => all.map((chat) => ({ ...chat, notice: "" })));
      setIsSettingsOpen(false);
      setIsCapturing(true);
      loadSettings();
      try {
        // The first frame hides the cards and the second one shows the page without them.
        await nextFrame();
        await nextFrame();
        setScreenshot((await extensionRequest(RPC.CAPTURE)).dataUrl);
      } catch {
        const notice = "Could not capture this page. Please try again.";
        setCards((all) => {
          const id = chatId ?? lastUsed(all)?.id;
          return all.map((chat) => (chat.id === id ? { ...chat, notice } : chat));
        });
      } finally {
        capturing.current = false;
        setIsCapturing(false);
      }
    },
    [loadSettings],
  );

  const finishSelection = useCallback(
    async (area: Area) => {
      if (!screenshot) return;
      const chatId = target.current;
      const id = crypto.randomUUID();
      setScreenshot(null);
      const [picture, fresh] = await Promise.all([
        crop(screenshot, area)
          .then((dataUrl) => ({ id, name: "Region", dataUrl }))
          .catch(() => undefined),
        Promise.race([
          loading.current,
          new Promise<undefined>((resolve) =>
            setTimeout(resolve, SETTINGS_WAIT_MS),
          ),
        ]),
      ]);
      const another = (fresh ?? settings).nextCapture === "window";
      setCards((all) => {
        const last = lastUsed(all);
        const open =
          all.find((chat) => chat.id === chatId) ?? (another ? undefined : last);
        const images = open?.images ?? [];
        const full = images.length >= MAX_IMAGES;
        const chat: Chat = {
          id: open?.id ?? id,
          region: area,
          images: picture && !full ? [...images, picture] : images,
          notice: !picture
            ? "Could not cut out this region. Please try again."
            : full
              ? `One message can have up to ${MAX_IMAGES} images.`
              : "",
          used: (last?.used ?? 0) + 1,
        };
        return open
          ? all.map((old) => (old.id === chat.id ? chat : old))
          : [...all, chat];
      });
    },
    [screenshot, settings],
  );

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
        loadSettings();
        setIsSettingsOpen((open) => !open);
      }
      if (message.command === "select-area") {
        if (screenshot) cancelSelection();
        else void startSelection();
      }
    };
    chrome.runtime.onMessage.addListener(handleCommand);
    return () => chrome.runtime.onMessage.removeListener(handleCommand);
  }, [screenshot, startSelection, cancelSelection, loadSettings]);

  return (
    <AppContext.Provider
      value={{
        theme: settings.theme ?? "dark",
        isSettingsOpen,
        closeSettings: () => setIsSettingsOpen(false),
        screenshot,
        startSelection: (chatId) => void startSelection(chatId),
        cancelSelection,
        finishSelection: (area) => void finishSelection(area),
        isCapturing,
        cards,
        changeChat,
        touch,
        close,
        places:
          settings.places && !settings.places.automatic
            ? settings.places.spots
            : NO_PLACES,
        spots,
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
