import type { Area } from "./types";

/** The same numbers as in `overlay.rs` of Asc Desktop. */
export const WIDTH = 440;
const GAP = 4;
const REPLY_HEIGHT = 380;
/** Room for the shadow. In the app it is a part of the window. */
const EDGE = 14;

export interface Size {
  width: number;
  height: number;
}
export interface Point {
  x: number;
  y: number;
}

const clamp = (value: number, low: number, high: number) =>
  Math.max(low, Math.min(value, high));

/** Keeps the card in sight when it grows or the window shrinks. */
export function inside(point: Point, card: Size, view: Size): Point {
  return {
    x: clamp(point.x, EDGE, Math.max(EDGE, view.width - EDGE - card.width)),
    y: clamp(point.y, EDGE, Math.max(EDGE, view.height - EDGE - card.height)),
  };
}

/** The side of the region with room for the card, or the corner farthest from the region. */
export function beside(region: Area, card: Size, view: Size): Point {
  const gap = GAP + EDGE;
  const right = region.x + region.width;
  const bottom = region.y + region.height;
  let point: Point;
  if (right + gap + card.width + EDGE <= view.width)
    point = { x: right + gap, y: region.y };
  else if (region.x - gap - card.width >= EDGE)
    point = { x: region.x - gap - card.width, y: region.y };
  else if (bottom + gap + REPLY_HEIGHT + EDGE <= view.height)
    point = { x: region.x, y: bottom + gap };
  else
    point = {
      x: region.x + region.width / 2 > view.width / 2 ? 0 : view.width,
      y: region.y + region.height / 2 > view.height / 2 ? 0 : view.height,
    };
  return inside(point, card, view);
}

export function covers(point: Point, card: Size, region: Area): boolean {
  return (
    point.x < region.x + region.width &&
    point.x + card.width > region.x &&
    point.y < region.y + region.height &&
    point.y + card.height > region.y
  );
}
