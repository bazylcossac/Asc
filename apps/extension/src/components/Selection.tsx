import { useEffect, useState } from "react";
import type { Area } from "@/lib/types";
import { useAppContext } from "./Providers/AppProvider";

/** A smaller one is a click. */
const MIN_SIZE = 4;

const Selection = () => {
  const { screenshot, cancelSelection, finishSelection } = useAppContext();
  const [start, setStart] = useState<{ x: number; y: number } | null>(null);
  const [area, setArea] = useState<Area | null>(null);

  // The page still has the focus, so Escape has to be caught before it.
  useEffect(() => {
    const cancel = (event: KeyboardEvent) => {
      if (!event.isTrusted || event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      cancelSelection();
    };
    window.addEventListener("keydown", cancel, true);
    return () => window.removeEventListener("keydown", cancel, true);
  }, [cancelSelection]);

  const areaTo = (event: React.PointerEvent): Area | null => {
    if (!start) return null;
    const x = Math.max(0, Math.min(event.clientX, window.innerWidth));
    const y = Math.max(0, Math.min(event.clientY, window.innerHeight));
    return {
      x: Math.min(start.x, x),
      y: Math.min(start.y, y),
      width: Math.abs(x - start.x),
      height: Math.abs(y - start.y),
    };
  };

  return (
    <div
      className="capture-surface"
      onPointerDown={(event) => {
        if (event.button !== 0 || (event.target as Element).closest("button"))
          return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        setStart({ x: event.clientX, y: event.clientY });
      }}
      onPointerMove={(event) => {
        if (start) setArea(areaTo(event));
      }}
      onPointerCancel={() => {
        setStart(null);
        setArea(null);
      }}
      onPointerUp={(event) => {
        const selected = areaTo(event);
        setStart(null);
        setArea(null);
        if (
          event.nativeEvent.isTrusted &&
          selected &&
          selected.width >= MIN_SIZE &&
          selected.height >= MIN_SIZE
        )
          finishSelection(selected);
      }}
    >
      <img id="capture-screen" src={screenshot ?? ""} alt="" draggable={false} />
      <div id="capture-mask" />
      {area && (
        <div
          id="region"
          style={{
            left: area.x,
            top: area.y,
            width: area.width,
            height: area.height,
          }}
        />
      )}
      <div className="capture-hint">
        <span role="status">Drag to select a region</span>
        <button
          className="button secondary"
          type="button"
          onClick={cancelSelection}
        >
          Cancel <kbd>Esc</kbd>
        </button>
      </div>
    </div>
  );
};

export default Selection;
