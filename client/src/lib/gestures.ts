/**
 * Two surfaces, so no gesture has two meanings:
 * - The picture is for looking. One finger pans, two fingers zoom and pan.
 *   Only Direct Touch adds a tap that clicks.
 * - The trackpad is for acting. One finger moves the pointer, two fingers
 *   scroll or right-click. Pinching there does nothing.
 */
export interface Point {
  x: number;
  y: number;
}
type Touch = { clientX: number; clientY: number };

export function center(touches: ArrayLike<Touch>): Point {
  const list = Array.from(touches);
  return {
    x: list.reduce((sum, t) => sum + t.clientX, 0) / list.length,
    y: list.reduce((sum, t) => sum + t.clientY, 0) / list.length,
  };
}

/** Distance between the first two fingers, 0 with fewer. */
export function spread(touches: ArrayLike<Touch>): number {
  const [a, b] = Array.from(touches);
  return a && b ? Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY) : 0;
}

/**
 * What two fingers on the trackpad are doing, null while it is unclear.
 * moved is the way of their centre and stretched the change of their distance.
 */
export function twoFingers(moved: number, stretched: number): "scroll" | "pinch" | null {
  if (moved >= 5 && moved >= Math.abs(stretched)) return "scroll";
  return Math.abs(stretched) >= 8 ? "pinch" : null;
}

const MAX_ZOOM = 8;
export type Scale = "Fit" | "Fill" | "Zoom";

/** 1 shows the whole screen. Pinching below that ends in Fit. */
export function zoomBy(factor: number, ratio: number): { factor: number; mode: Scale } {
  const next = Math.min(MAX_ZOOM, Math.max(1, factor * (Number.isFinite(ratio) && ratio > 0 ? ratio : 1)));
  return { factor: next, mode: next === 1 ? "Fit" : "Zoom" };
}

export function fillFactor(frame: Point, screen: Point): number {
  const x = frame.x / screen.x,
    y = frame.y / screen.y;
  return Math.max(x, y) / Math.min(x, y);
}

export interface Axis {
  /** Length of the visible area and of the picture in it. */
  frame: number;
  picture: number;
  /** Point of interest, measured in the visible area. */
  focus: number;
}

/** Scroll position that keeps the picture under the fingers while it changes size. */
export function scrollFor(scroll: number, before: Axis, after: Axis): number {
  // A picture smaller than its frame is centred.
  const margin = (axis: Axis) => Math.max(0, (axis.frame - axis.picture) / 2);
  const part = (scroll + before.focus - margin(before)) / Math.max(1, before.picture);
  const wanted = part * after.picture + margin(after) - after.focus;
  return Math.min(Math.max(0, after.picture - after.frame), Math.max(0, wanted));
}
