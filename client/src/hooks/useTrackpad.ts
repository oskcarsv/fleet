import { useEffect, useRef, type RefObject } from "react";
import { center, spread, twoFingers } from "../lib/gestures";

/**
 * Turns touches on the pad into mouse events on noVNC's canvas: drag to move,
 * tap to click, double tap to double-click or drag, two fingers to scroll or
 * right-click.
 */
export function useTrackpad(host: RefObject<HTMLDivElement | null>) {
  const pad = useRef<HTMLDivElement>(null),
    cursor = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const canvas = host.current!.querySelector("canvas")!,
      stage = host.current!.parentElement!,
      surface = pad.current!;
    let x = 0.5,
      y = 0.5,
      start = 0,
      last = 0,
      fingers = 0,
      travel = 0,
      drag = false,
      secondTap = false,
      px = 0,
      py = 0,
      gap = 0,
      pair: ReturnType<typeof twoFingers> = null;
    function position() {
      const rect = canvas.getBoundingClientRect(),
        frame = surface.closest(".remote")?.getBoundingClientRect() ?? rect;
      const clientX = rect.left + x * rect.width,
        clientY = rect.top + y * rect.height;
      if (cursor.current) {
        const view = stage.getBoundingClientRect();
        cursor.current.style.transform =
          "translate(" + (clientX - frame.left) + "px," + (clientY - frame.top) + "px)";
        // Panning the zoomed picture can leave the pointer behind.
        cursor.current.style.visibility =
          clientX >= view.left - 1 &&
          clientX <= view.right &&
          clientY >= view.top - 1 &&
          clientY <= view.bottom
            ? ""
            : "hidden";
      }
      return { clientX, clientY, bubbles: true, cancelable: true };
    }
    /** Scrolls the zoomed picture just enough to keep the pointer in view. */
    function follow() {
      const view = stage.getBoundingClientRect(),
        p = position();
      stage.scrollLeft += p.clientX - Math.max(view.left, Math.min(view.right - 12, p.clientX));
      stage.scrollTop += p.clientY - Math.max(view.top, Math.min(view.bottom - 12, p.clientY));
    }
    function mouse(type: string, button = 0) {
      // noVNC 1.7 captures after mousedown. Its window proxy forwards
      // mouseup to the canvas and removes the full-page capture overlay.
      const target = type === "mouseup" && !("setCapture" in canvas) ? window : canvas;
      target.dispatchEvent(
        new MouseEvent(type, {
          ...position(),
          button,
          buttons: type === "mouseup" ? 0 : button === 2 ? 2 : drag || type === "mousedown" ? 1 : 0,
        }),
      );
    }
    function release() {
      if (drag) mouse("mouseup");
      drag = false;
      fingers = 0;
      last = 0;
    }
    function origin(t: TouchList) {
      ({ x: px, y: py } = center(t));
    }
    surface.ontouchstart = (e) => {
      e.preventDefault();
      if (!fingers) {
        start = Date.now();
        travel = 0;
        pair = null;
        secondTap = start - last < 320;
        last = 0;
      }
      if (e.targetTouches.length > 1) secondTap = false;
      fingers = Math.max(fingers, e.targetTouches.length);
      gap = spread(e.targetTouches);
      origin(e.targetTouches);
    };
    surface.ontouchmove = (e) => {
      e.preventDefault();
      if (!fingers || e.targetTouches.length !== fingers) return;
      const now = center(e.targetTouches),
        dx = now.x - px,
        dy = now.y - py;
      const dist = Math.hypot(dx, dy);
      if (fingers > 1) {
        // Zooming belongs to the picture, so a pinch here does nothing at all.
        if (fingers === 2) pair ??= twoFingers(dist, spread(e.targetTouches) - gap);
        if (pair !== "scroll") return;
      }
      // One finger moves the cursor at once. A second tap may wobble a little
      // first, so that it does not turn into a drag.
      if (!travel && dist < 5 && secondTap) return;
      origin(e.targetTouches);
      travel += dist;
      if (secondTap && !drag) {
        drag = true;
        mouse("mousedown");
      }
      if (fingers === 2) {
        canvas.dispatchEvent(new WheelEvent("wheel", { ...position(), deltaX: -dx * 3, deltaY: -dy * 3 }));
        return;
      }
      const gain = 1 + Math.min(1.6, dist / 14);
      x = Math.max(0, Math.min(1, x + (dx * gain) / Math.max(1, canvas.clientWidth)));
      y = Math.max(0, Math.min(1, y + (dy * gain) / Math.max(1, canvas.clientHeight)));
      follow();
      mouse("mousemove");
    };
    surface.ontouchend = (e) => {
      e.preventDefault();
      if (e.targetTouches.length || !fingers) return;
      if (drag) {
        release();
        return;
      }
      if (fingers <= 2 && travel < 10 && !pair && (secondTap || Date.now() - start < 350)) {
        const button = fingers === 2 ? 2 : 0;
        mouse("mousedown", button);
        mouse("mouseup", button);
        last = button || secondTap ? 0 : Date.now();
      } else last = 0;
      fingers = 0;
    };
    surface.ontouchcancel = release;
    const observer = new ResizeObserver(position);
    observer.observe(canvas);
    observer.observe(stage);
    stage.addEventListener("scroll", position);
    window.addEventListener("blur", release);
    return () => {
      release();
      observer.disconnect();
      window.removeEventListener("blur", release);
      stage.removeEventListener("scroll", position);
    };
  }, []);
  return { pad, cursor };
}
