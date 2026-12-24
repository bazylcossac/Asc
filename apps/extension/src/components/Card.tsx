import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { beside, covers, inside, WIDTH, type Point } from "@/lib/placement";
import type { Area } from "@/lib/types";
import Composer from "./Composer";
import { Brand, IconButton } from "./Icon";
import Messages from "./Messages";
import { useAppContext } from "./Providers/AppProvider";
import { useChat } from "./Providers/ChatProvider";

const view = () => ({
  width: document.documentElement.clientWidth || window.innerWidth,
  height: window.innerHeight,
});
const sizeOf = (card: HTMLElement) => ({
  width: card.offsetWidth,
  height: card.offsetHeight,
});

function put(card: HTMLElement | null, spot: Point | null) {
  if (!card || !spot) return;
  const { x, y } = inside(spot, sizeOf(card), view());
  card.style.left = `${x}px`;
  card.style.top = `${y}px`;
}

/** The chat as a card over the page, like the one of Asc Desktop over other apps. */
const Card = ({ region }: { region: Area }) => {
  const { screenshot, isCapturing, close: closeCard } = useAppContext();
  const { messages, isPending, threadKey, newThread } = useChat();
  const [folded, setFolded] = useState(false);
  /** A reply came while the card was folded. */
  const [ready, setReady] = useState(false);
  const [wasPending, setWasPending] = useState(isPending);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  /** Where the card belongs. It moves up from here only while it is too tall to fit. */
  const spot = useRef<Point>(null);
  const away = !!screenshot || isCapturing;

  const close = () => {
    newThread();
    closeCard();
  };

  if (wasPending !== isPending) {
    setWasPending(isPending);
    setReady(!isPending && folded);
  }

  useLayoutEffect(() => {
    const card = box.current;
    if (!card) return;
    const size = sizeOf(card);
    // An open card stays, unless the new region is under it.
    const shown = card.getBoundingClientRect();
    if (!spot.current || covers(shown, size, region))
      spot.current = beside(region, { ...size, width: WIDTH }, view());
    put(card, spot.current);
  }, [region]);

  useEffect(() => {
    const fit = () => put(box.current, spot.current);
    const observer = new ResizeObserver(fit);
    if (box.current) observer.observe(box.current);
    window.addEventListener("resize", fit);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, []);

  useEffect(() => {
    if (!away && !folded) input.current?.focus({ preventScroll: true });
  }, [away, folded, region, threadKey]);

  const fold = (value: boolean) => {
    const before = box.current?.offsetWidth ?? 0;
    setFolded(value);
    setReady(false);
    // The right edge stays, so the button that folds the card also unfolds it.
    requestAnimationFrame(() => {
      if (!box.current || !spot.current) return;
      const shown = box.current.getBoundingClientRect();
      spot.current = {
        x: shown.left + before - shown.width,
        y: value ? shown.top : spot.current.y,
      };
      put(box.current, spot.current);
    });
  };

  // Escape belongs to the page unless the focus is in the card.
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      const root = box.current?.getRootNode();
      if (
        !event.isTrusted ||
        event.isComposing ||
        event.key !== "Escape" ||
        !(root instanceof ShadowRoot) ||
        event.target !== root.host ||
        root.querySelector("[popover]:popover-open")
      )
        return;
      event.preventDefault();
      event.stopImmediatePropagation();
      // A reply stays in sight as a small bar.
      if (isPending && !folded) fold(true);
      else close();
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  });

  const drag = (event: React.PointerEvent<HTMLElement>) => {
    const card = box.current;
    if (
      !card ||
      event.button !== 0 ||
      (event.target as Element).closest("button")
    )
      return;
    const from = card.getBoundingClientRect();
    const offset = { x: event.clientX - from.left, y: event.clientY - from.top };
    const handle = event.currentTarget;
    handle.setPointerCapture(event.pointerId);
    const move = (next: PointerEvent) => {
      spot.current = { x: next.clientX - offset.x, y: next.clientY - offset.y };
      put(card, spot.current);
    };
    const end = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", move);
      // Dragging past the edge must not count when the card gets smaller later.
      const { left, top } = card.getBoundingClientRect();
      spot.current = { x: left, y: top };
    };
    handle.addEventListener("pointermove", move);
    // A quick drag can end before the page hears about its last move.
    handle.addEventListener("pointerup", move);
    handle.addEventListener("lostpointercapture", end, { once: true });
  };

  const title = messages[0]?.text || "New thread";
  const name = messages.at(-1)?.name;
  return (
    <div
      ref={box}
      className={`card-place${folded ? " overlay folded" : ""}`}
      style={{ visibility: away ? "hidden" : "visible" }}
    >
      <div
        className="pill"
        data-state={isPending ? "working" : ready ? "ready" : ""}
        onPointerDown={drag}
      >
        <Brand />
        <button
          id="unfold"
          type="button"
          title="Show chat"
          onClick={() => fold(false)}
        >
          <i />
          <span role="status">
            {isPending ? `${name} is answering…` : ready ? "Reply ready" : title}
          </span>
        </button>
        <IconButton icon="close" label="Close" title="Close (Esc)" onClick={close} />
      </div>
      <div className="shell collapsed" role="dialog" aria-label="Asc">
        <header className="titlebar" onPointerDown={drag}>
          <Brand />
          <h1 title={title}>{title}</h1>
          <div className="drag-space" />
          <div className="overlay-buttons">
            <IconButton icon="new" label="New thread" onClick={newThread} />
            <IconButton
              icon="min"
              label="Fold into a small bar"
              onClick={() => fold(true)}
            />
            <IconButton
              icon="close"
              label="Close"
              title="Close (Esc)"
              onClick={close}
            />
          </div>
        </header>
        <main className="workspace">
          <Messages />
          <Composer key={threadKey} inputRef={input} />
        </main>
      </div>
    </div>
  );
};

export default Card;
