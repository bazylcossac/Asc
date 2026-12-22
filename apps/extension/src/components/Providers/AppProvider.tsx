import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  type PropsWithChildren,
} from "react";
import type { CapturedImage, SelectedArea } from "@/lib/types";
import { RPC, isRecord } from "@asc/contracts";
import { extensionRequest } from "@/lib/rpc-client";

type AppContextType = {
  isPopupVisible: boolean;
  setIsPopupVisible: (value: boolean) => void;
  isOverlayVisible: boolean;
  setIsOverlayVisible: (value: boolean) => void;
  selectedArea: SelectedArea | null;
  setSelectedArea: (area: SelectedArea | null) => void;
  isCapturing: boolean;
  setIsCapturing: (value: boolean) => void;
  capturedImage: CapturedImage | null;
  setCapturedImage: (image: CapturedImage | null) => void;
  handleAreaSelected: (area: SelectedArea) => void;
  captureSelectedArea: (area: SelectedArea) => Promise<void>;
  /** Changes when the user closes Asc, so the next selection starts a new conversation. */
  conversationKey: number;
  close: () => void;
};

const AppContext = createContext<AppContextType | null>(null);

export const AppProvider = ({ children }: PropsWithChildren) => {
  const [isPopupVisible, setIsPopupVisible] = useState(false);
  const [isOverlayVisible, setIsOverlayVisible] = useState(false);
  const [selectedArea, setSelectedArea] = useState<SelectedArea | null>(null);
  const [isCapturing, setIsCapturing] = useState(false);
  const [capturedImage, setCapturedImage] = useState<CapturedImage | null>(
    null,
  );
  const [fullPageScreenshot, setFullPageScreenshot] = useState<string | null>(
    null,
  );

  const [conversationKey, setConversationKey] = useState(0);

  const captureFullPageScreenshot = useCallback(async () => {
    const response = await extensionRequest(RPC.CAPTURE);
    setFullPageScreenshot(response.dataUrl);
  }, []);

  const close = useCallback(() => {
    setIsPopupVisible(false);
    setIsOverlayVisible(false);
    setSelectedArea(null);
    setCapturedImage(null);
    setFullPageScreenshot(null);
    setConversationKey((key) => key + 1);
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
      if (message.command === "open-settings")
        setIsPopupVisible((prev) => !prev);
      if (message.command === "select-area") {
        if (isOverlayVisible) return close();
        // Capture the page before the overlay covers it.
        captureFullPageScreenshot()
          .then(() => setIsOverlayVisible(true))
          .catch(() => setFullPageScreenshot(null));
      }
    };
    chrome.runtime.onMessage.addListener(handleCommand);
    return () => chrome.runtime.onMessage.removeListener(handleCommand);
  }, [isOverlayVisible, captureFullPageScreenshot, close]);

  // Escape belongs to the page unless Asc is open.
  const isOpen = isPopupVisible || isOverlayVisible;
  useEffect(() => {
    if (!isOpen) return;
    const handleEscape = (event: KeyboardEvent) => {
      if (!event.isTrusted || event.isComposing || event.key !== "Escape")
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      close();
    };
    window.addEventListener("keydown", handleEscape, true);
    return () => window.removeEventListener("keydown", handleEscape, true);
  }, [isOpen, close]);

  // Handle body overflow when area is selected
  useEffect(() => {
    const bodyOverflow = document.body.style.overflow;
    const rootOverflow = document.documentElement.style.overflow;
    if (selectedArea) {
      document.body.style.overflow = "hidden";
      document.documentElement.style.overflow = "hidden";
    }
    return () => {
      document.body.style.overflow = bodyOverflow;
      document.documentElement.style.overflow = rootOverflow;
    };
  }, [selectedArea]);

  const handleAreaSelected = (area: SelectedArea) => {
    setSelectedArea(area);
    captureSelectedArea(area);
  };

  const captureSelectedArea = async (area: SelectedArea) => {
    setIsCapturing(true);

    try {
      if (!fullPageScreenshot) {
        console.error("No full page screenshot available");
        setIsCapturing(false);
        return;
      }

      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement("canvas");
        canvas.width = area.width;
        canvas.height = area.height;
        const ctx = canvas.getContext("2d");

        if (!ctx) {
          console.error("Ayy.. could not get canvas context");
          setIsCapturing(false);
          return;
        }

        const dpr = window.devicePixelRatio || 1;

        ctx.drawImage(
          img,
          area.x * dpr,
          area.y * dpr,
          area.width * dpr,
          area.height * dpr,
          0,
          0,
          area.width,
          area.height,
        );

        canvas.toBlob((blob) => {
          if (blob) {
            const dataUrl = canvas.toDataURL("image/png");
            const fileName = `screenshot-${Date.now()}.png`;

            setCapturedImage({
              dataUrl,
              blob,
              fileName,
            });
          } else {
            console.error("Ayy.. could not create blob");
          }
          setIsCapturing(false);
        }, "image/png");
      };

      img.onerror = () => {
        console.error("Ayy.. could not load captured image");
        setIsCapturing(false);
      };

      img.src = fullPageScreenshot;
    } catch (error) {
      console.error("Ayy.. failed to capture area:", error);
      alert("Screenshot capture failed. Please try again.");
      setIsCapturing(false);
    }
  };

  return (
    <AppContext.Provider
      value={{
        isPopupVisible,
        setIsPopupVisible,
        isOverlayVisible,
        setIsOverlayVisible,
        selectedArea,
        setSelectedArea,
        isCapturing,
        setIsCapturing,
        capturedImage,
        setCapturedImage,
        handleAreaSelected,
        captureSelectedArea,
        conversationKey,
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
