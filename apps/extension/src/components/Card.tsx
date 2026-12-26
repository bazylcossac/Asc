import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  apart,
  beside,
  chosen,
  covers,
  inside,
  WIDTH,
  type Point,
} from "@/lib/placement";
import type { Chat } from "@/lib/types";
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

function put(card: HTMLElement | null, spot: Point | undefined) {
  if (!card || !spot) return;
  const { x, y } = inside(spot, sizeOf(card), view());
  card.style.left = `${x}px`;
  card.style.top = `${y}px`;
}

/** The chat as a card over the page, like the one of Asc Desktop over other apps. */
const Card = ({ chat }: { chat: Chat }) => {
  const { id, region, used } = chat;
  const { screenshot, isCapturing, cards, touch, places, spots, ...app } =
    useAppContext();
  const { messages, isPending, threadKey, newThread } = useChat();
  const [folded, setFolded] = useState(false);
  /** A reply came while the card was folded. */
  const [ready, setReady] = useState(false);
  const [wasPending, setWasPending] = useState(isPending);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const away = !!screenshot || isCapturing;
  const close = () => app.close(id);

  /** The user or the fold button moves the card. */
  const moveTo = (point: Point, place?: number) => {
    spots.current.set(id, { ...point, region, place });
    put(box.current, spots.current.get(id));
  };

  if (wasPending !== isPending) {
    setWasPending(isPending);
    setReady(!isPending && folded);
  }

  useLayoutEffect(() => {
    const card = box.current;
    const all = spots.current;
    const old = all.get(id);
    if (!card || old?.region === region) return;
    const size = { ...sizeOf(card), width: WIDTH };
    const others = [...all].filter(([other]) => other !== id);
    const place = places.findIndex((_, index) =>
      others.every(([, other]) => other.place !== index),
    );
    // An open card stays, unless the new region is under it. A chosen place always stays.
    const stays =
      old &&
      (places.length ||
        !covers(card.getBoundingClientRect(), sizeOf(card), region));
    if (stays) all.set(id, { ...old, region });
    else {
      const point =
        // When all places are taken, the card lies a step away from the last one.
        places.length
          ? chosen(places.at(place)!, view())
          : beside(region, size, view());
      const points = others.map(([, other]) => other);
      all.set(id, {
        ...apart(point, points, size, view()),
        region,
        place: place < 0 ? undefined : place,
      });
    }
    put(card, all.get(id));
  }, [id, region, places, spots]);

  useEffect(() => {
    const all = spots.current;
    const fit = () => put(box.current, all.get(id));
    const observer = new ResizeObserver(fit);
    if (box.current) observer.observe(box.current);
    window.addEventListener("resize", fit);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", fit);
      all.delete(id);
    };
  }, [id, spots]);

  /** Only the card used last takes the keyboard back after a capture. */
  const takeFocus = useEffectEvent(() => {
    if (cards.every((other) => other.used <= used))
      input.current?.focus({ preventScroll: true });
  });
  useEffect(() => {
    if (!away && !folded) takeFocus();
  }, [away, folded, region, threadKey]);

  const fold = (value: boolean) => {
    const before = box.current?.offsetWidth ?? 0;
    setFolded(value);
    setReady(false);
    // The right edge stays, so the button that folds the card also unfolds it.
    requestAnimationFrame(() => {
      const spot = spots.current.get(id);
      if (!box.current || !spot) return;
      const shown = box.current.getBoundingClientRect();
      moveTo(
        {
          x: shown.left + before - shown.width,
          y: value ? shown.top : spot.y,
        },
        spot.place,
      );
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
        !box.current?.contains(root.activeElement) ||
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
    let moved = false;
    const move = (next: PointerEvent) => {
      const point = { x: next.clientX - offset.x, y: next.clientY - offset.y };
      // A click on the title bar leaves the card in its place.
      if (!moved && Math.hypot(point.x - from.left, point.y - from.top) < 2)
        return;
      moved = true;
      moveTo(point);
    };
    const end = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", move);
      if (!moved) return;
      // Dragging past the edge must not count when the card gets smaller later.
      const { left, top } = card.getBoundingClientRect();
      moveTo({ x: left, y: top });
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
      style={{ visibility: away ? "hidden" : "visible", zIndex: used }}
      onPointerDownCapture={() => touch(id)}
      onFocusCapture={() => touch(id)}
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
          <Messages onReply={() => input.current?.focus()} />
          <Composer key={threadKey} inputRef={input} />
        </main>
      </div>
    </div>
  );
};

export default Card;
