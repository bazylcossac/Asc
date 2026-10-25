import type { SelectionBox } from "@/lib/types";
import { useState, useRef } from "react";
import { useAppContext } from "./Providers/AppProvider";

const Overlay = () => {
  const { setIsOverlayVisible, handleAreaSelected } = useAppContext();
  const [isSelecting, setIsSelecting] = useState(false);
  const [selection, setSelection] = useState<SelectionBox | null>(null);
  const overlayRef = useRef<HTMLDivElement>(null);

  const handleMouseDown = (e: React.MouseEvent) => {
    if (e.target !== overlayRef.current) return;

    setIsSelecting(true);
    setSelection({
      startX: e.clientX,
      startY: e.clientY,
      currentX: e.clientX,
      currentY: e.clientY,
    });
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isSelecting || !selection) return;

    setSelection({
      ...selection,
      currentX: e.clientX,
      currentY: e.clientY,
    });
  };

  const handleMouseUp = () => {
    if (!isSelecting || !selection) return;

    setIsSelecting(false);

    const x = Math.min(selection.startX, selection.currentX);
    const y = Math.min(selection.startY, selection.currentY);
    const width = Math.abs(selection.currentX - selection.startX);
    const height = Math.abs(selection.currentY - selection.startY);

    if (width > 10 && height > 10) {
      handleAreaSelected({ x, y, width, height });
    }

    setSelection(null);
  };

  const getSelectionStyle = () => {
    if (!selection) return {};

    const x = Math.min(selection.startX, selection.currentX);
    const y = Math.min(selection.startY, selection.currentY);
    const width = Math.abs(selection.currentX - selection.startX);
    const height = Math.abs(selection.currentY - selection.startY);

    return {
      left: `${x}px`,
      top: `${y}px`,
      width: `${width}px`,
      height: `${height}px`,
    };
  };

  return (
    <>
      <div
        ref={overlayRef}
        className="bg-black/70 h-screen w-screen fixed top-0 left-0 z-[9999]"
        style={{ cursor: "crosshair" }}
        onClick={(e) => {
          if (e.target === overlayRef.current && !isSelecting) {
            setIsOverlayVisible(false);
          }
        }}
        onMouseDown={handleMouseDown}
        onMouseMove={handleMouseMove}
        onMouseUp={handleMouseUp}
      ></div>

      {selection && (
        <div
          className="fixed pointer-events-none z-[10000]"
          style={{
            ...getSelectionStyle(),
          }}
        >
          <div className="absolute inset-0" style={{ padding: "2.5px" }}>
            <div
              className="absolute inset-0 rounded-[12px] shadow-[0_0_20px_rgba(124,131,255,0.35),0_0_10px_rgba(94,230,255,0.25)]"
              style={{
                background:
                  "linear-gradient(120deg, rgba(124,131,255,0.5), rgba(94,230,255,0.5), rgba(124,247,197,0.5))",
              }}
            />
            <div
              className="absolute inset-[2.5px] rounded-[9.5px] bg-transparent"
              style={{
                backdropFilter: "blur(0px)",
              }}
            />
          </div>
          <div className="absolute -bottom-6 left-0 text-xs text-white bg-gradient-to-r from-indigo-500 to-cyan-500 px-2.5 py-1 rounded-md font-semibold shadow-lg">
            {Math.abs(selection.currentX - selection.startX)} ×{" "}
            {Math.abs(selection.currentY - selection.startY)}
          </div>
        </div>
      )}
    </>
  );
};

export default Overlay;
