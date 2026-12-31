/** Position in the remote picture, from 0 to 1 in both directions. */
export interface Spot {
  x: number;
  y: number;
}
export const middle = (): Spot => ({ x: 0.5, y: 0.5 });

export function clientPoint(canvas: HTMLCanvasElement, { x, y }: Spot) {
  const rect = canvas.getBoundingClientRect();
  return { clientX: rect.left + x * rect.width, clientY: rect.top + y * rect.height };
}

/** The spot at a point of the page, null outside of the picture. */
export function spotAt(canvas: HTMLCanvasElement, clientX: number, clientY: number): Spot | null {
  const rect = canvas.getBoundingClientRect();
  const inside = clientX >= rect.left && clientX < rect.right && clientY >= rect.top && clientY < rect.bottom;
  return inside ? { x: (clientX - rect.left) / rect.width, y: (clientY - rect.top) / rect.height } : null;
}

/** Sends one mouse event to noVNC. */
export function mouse(
  canvas: HTMLCanvasElement,
  spot: Spot,
  type: "mousedown" | "mouseup" | "mousemove",
  { button = 0, held = false } = {},
): void {
  // noVNC 1.7 captures after mousedown. Its window proxy forwards
  // mouseup to the canvas and removes the full-page capture overlay.
  const target = type === "mouseup" && !("setCapture" in canvas) ? window : canvas;
  target.dispatchEvent(
    new MouseEvent(type, {
      ...clientPoint(canvas, spot),
      bubbles: true,
      cancelable: true,
      button,
      buttons: type === "mouseup" ? 0 : button === 2 ? 2 : held || type === "mousedown" ? 1 : 0,
    }),
  );
}

/** button: 0 is the left one, 2 the right one. */
export function click(canvas: HTMLCanvasElement, spot: Spot, button = 0): void {
  mouse(canvas, spot, "mousedown", { button });
  mouse(canvas, spot, "mouseup", { button });
}
