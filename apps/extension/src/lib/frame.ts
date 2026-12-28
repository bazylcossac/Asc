import { isRecord } from "@asc/contracts";

/**
 * What the frame of Asc and the script on the visited page tell each other. The frame has the
 * origin of the extension, so the page cannot read or change what is in it. All of this goes
 * through a port of the extension, which the page cannot see.
 */
export const FRAME_PORT = "asc.frame";
export const FRAME_PATH = "/overlay.html";

/** x, y, width, height and the radius of the corners. */
export type Box = [number, number, number, number, number];

export type FrameCommand = "select-area" | "open-settings";

export type ToPage =
  | { type: "hello"; secret: string }
  /** The parts of the frame that the user sees and can click. The page keeps the rest. */
  | { type: "show"; boxes: Box[] | "all" }
  /** Hides the frame until the page is drawn without it. The answer is `hidden`. */
  | { type: "hide" }
  /** There is nothing to show, so the page gets its focus back. */
  | { type: "idle" }
  | { type: "focus" }
  | { type: "address" };

export type ToFrame =
  | { type: "command"; command: FrameCommand; scrollbar: number }
  | { type: "hidden" }
  | { type: "address"; url: string };

export function isFrameCommand(value: unknown): value is FrameCommand {
  return value === "select-area" || value === "open-settings";
}

export function isFrameUrl(value: string | undefined, extensionId: string): boolean {
  return value === `chrome-extension://${extensionId}${FRAME_PATH}`;
}

function isBox(value: unknown): value is Box {
  return (
    Array.isArray(value) &&
    value.length === 5 &&
    value.every((number) => typeof number === "number" && Number.isFinite(number))
  );
}

export function parseToPage(value: unknown): ToPage | undefined {
  if (!isRecord(value)) return;
  switch (value.type) {
    case "hello":
      return typeof value.secret === "string"
        ? { type: "hello", secret: value.secret }
        : undefined;
    case "show":
      return value.boxes === "all" ||
        (Array.isArray(value.boxes) && value.boxes.every(isBox))
        ? { type: "show", boxes: value.boxes }
        : undefined;
    case "hide":
    case "idle":
    case "focus":
    case "address":
      return { type: value.type };
  }
}

/** A `clip-path` of rounded boxes. A click outside of it reaches the page. */
export function clipPath(boxes: Box[]): string {
  const parts = boxes.map(([x, y, width, height, radius]) => {
    const r = Math.max(0, Math.min(radius, width / 2, height / 2));
    const arc = (dx: number, dy: number) => `a${r} ${r} 0 0 1 ${dx} ${dy}`;
    return (
      `M${x + r} ${y}h${width - 2 * r}${arc(r, r)}v${height - 2 * r}${arc(-r, r)}` +
      `h${2 * r - width}${arc(-r, -r)}v${2 * r - height}${arc(r, -r)}z`
    );
  });
  return `path("${parts.join("")}")`;
}
