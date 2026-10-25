import {
  createContext,
  useContext,
  useState,
  useEffect,
  useCallback,
  type PropsWithChildren,
} from "react";
import type { CapturedImage, SelectedArea } from "@/lib/types";
import { CAPTURE_TAB } from "@/globals/globals";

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

  console.log(capturedImage);

  const captureFullPageScreenshot = useCallback(async () => {
    return new Promise<void>((resolve, reject) => {
      chrome.runtime.sendMessage({ type: CAPTURE_TAB }, (response) => {
        if (!response.success) {
          console.error("Failed to capture full page screenshot");
          reject(new Error("Failed to capture screenshot"));
          return;
        }
        console.log("📸 Full page screenshot captured");
        setFullPageScreenshot(response.dataUrl);
        resolve();
      });
    });
  }, []);


  // Keyboard shortcuts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && e.key === "Enter") {
        e.preventDefault();
        setIsPopupVisible((prev) => !prev);
      }
      if (e.altKey && e.key === "v") {
        e.preventDefault();
        // Capture screenshot BEFORE showing overlay
        if (!isOverlayVisible) {
          captureFullPageScreenshot().then(() => {
            setIsOverlayVisible(true);
          });
        } else {
          setIsOverlayVisible(false);
          setSelectedArea(null);
          setCapturedImage(null);
          setFullPageScreenshot(null);
        }
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setIsPopupVisible(false);
        setIsOverlayVisible(false);
        setSelectedArea(null);
        setCapturedImage(null);
        setFullPageScreenshot(null);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOverlayVisible, captureFullPageScreenshot]);

  // Handle body overflow when area is selected
  useEffect(() => {
    if (selectedArea) {
      document.body.style.overflow = "hidden";
      document.documentElement.style.overflow = "hidden";
    } else {
      document.body.style.overflow = "";
      document.documentElement.style.overflow = "";
    }
    return () => {
      document.body.style.overflow = "";
      document.documentElement.style.overflow = "";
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
