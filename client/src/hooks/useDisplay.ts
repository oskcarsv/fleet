import { useRef, useEffect, useState, type RefObject } from "react";
import { center, fillFactor, scrollFor, spread, zoomBy, type Point, type Scale } from "../lib/gestures";

/**
 * Size and position of the remote picture: pinch to zoom, drag to pan, and
 * Fit. Touches here never reach noVNC, except one tap when direct is on.
 */
export function useDisplay(host: RefObject<HTMLDivElement | null>, connected: boolean, direct: boolean) {
  const stage = useRef<HTMLDivElement>(null),
    adjust = useRef<(value: string | number) => void>(() => {});
  const allowClick = useRef(direct);
  allowClick.current = direct;
  const [scale, setScale] = useState<Scale>("Fit");
  function nudge() {
    const canvas = host.current!.querySelector("canvas")!,
      rect = canvas.getBoundingClientRect();
    for (const delta of [2, 0])
      canvas.dispatchEvent(
        new MouseEvent("mousemove", {
          clientX: rect.left + rect.width / 2 + delta,
          clientY: rect.top + rect.height / 2,
        }),
      );
  }
  useEffect(() => {
    if (!connected) return;
    const frame = stage.current!,
      node = host.current!,
      canvas = node.querySelector("canvas")!;
    let factor = 1,
      mode: Scale = "Fit",
      // What the last layout showed, to keep the same part in view.
      shown = { frame: { x: 0, y: 0 }, picture: { x: 0, y: 0 } },
      start: Point = { x: 0, y: 0 },
      last: Point = { x: 0, y: 0 },
      pan: Point = { x: 0, y: 0 },
      gap = 0,
      tap = false;
    /** from and to are points in the frame; by default its centre stays put. */
    function layout(from?: Point, to = from) {
      const size = { x: frame.clientWidth, y: frame.clientHeight };
      if (!size.x || !size.y || !canvas.width || !canvas.height) return;
      const fit = Math.min(size.x / canvas.width, size.y / canvas.height);
      if (mode === "Fill") factor = fillFactor(size, { x: canvas.width, y: canvas.height });
      if (mode === "Fit") factor = 1;
      const picture = { x: canvas.width * fit * factor, y: canvas.height * fit * factor };
      const before = shown.picture.x ? shown : { frame: size, picture };
      const scroll = (axis: "x" | "y", position: number) =>
        scrollFor(
          position,
          {
            frame: before.frame[axis],
            picture: before.picture[axis],
            focus: from?.[axis] ?? before.frame[axis] / 2,
          },
          { frame: size[axis], picture: picture[axis], focus: to?.[axis] ?? size[axis] / 2 },
        );
      const left = scroll("x", frame.scrollLeft),
        top = scroll("y", frame.scrollTop);
      node.style.width = Math.max(size.x, picture.x) + "px";
      node.style.height = Math.max(size.y, picture.y) + "px";
      frame.scrollLeft = left;
      frame.scrollTop = top;
      shown = { frame: size, picture };
    }
    function zoom(ratio: number, from?: Point, to?: Point) {
      ({ factor, mode } = zoomBy(factor, ratio));
      setScale(mode);
      layout(from, to);
    }
    adjust.current = (v) => {
      if (typeof v === "number") return zoom(v > 0 ? 1.35 : 1 / 1.35);
      mode = v as Scale;
      setScale(mode);
      layout();
    };
    // Capture before noVNC GestureHandler on the canvas, so pinch cannot
    // generate remote wheel events and one tap produces exactly one click.
    function touch(e: TouchEvent) {
      e.preventDefault();
      e.stopPropagation();
      // A finger of the other hand on the trackpad does not count.
      const touches = Array.from(e.touches).filter((t) => frame.contains(t.target as Node));
      if (!touches.length) {
        if (tap && e.type === "touchend" && allowClick.current) {
          const rect = canvas.getBoundingClientRect();
          if (start.x >= rect.left && start.x < rect.right && start.y >= rect.top && start.y < rect.bottom) {
            const pos = { clientX: start.x, clientY: start.y, bubbles: true, cancelable: true };
            canvas.dispatchEvent(new MouseEvent("mousedown", { ...pos, buttons: 1 }));
            // noVNC's mouse capture proxy must receive the release.
            const target = "setCapture" in canvas ? canvas : window;
            target.dispatchEvent(new MouseEvent("mouseup", pos));
          }
        }
        tap = false;
        return;
      }
      const now = center(touches),
        distance = spread(touches);
      if (e.type !== "touchmove") {
        // A finger came or went: measure from here, so that nothing jumps.
        tap = e.type === "touchstart" && touches.length === 1;
        start = last = now;
        gap = distance;
        pan = { x: frame.scrollLeft, y: frame.scrollTop };
        return;
      }
      if (gap && distance) {
        const r = frame.getBoundingClientRect();
        zoom(
          distance / gap,
          { x: last.x - r.left, y: last.y - r.top },
          { x: now.x - r.left, y: now.y - r.top },
        );
        gap = distance;
      } else {
        if (Math.hypot(now.x - start.x, now.y - start.y) > 6) tap = false;
        if (tap) return;
        // From the start, because browsers round every scroll position.
        frame.scrollLeft = pan.x + start.x - now.x;
        frame.scrollTop = pan.y + start.y - now.y;
      }
      last = now;
    }
    // Browsers report a pinch on a laptop trackpad as a wheel with Ctrl.
    function wheel(e: WheelEvent) {
      if (!e.ctrlKey) return;
      e.preventDefault();
      e.stopPropagation();
      const r = frame.getBoundingClientRect();
      zoom(Math.exp(-Math.max(-50, Math.min(50, e.deltaY)) / 100), {
        x: e.clientX - r.left,
        y: e.clientY - r.top,
      });
    }
    frame.addEventListener("wheel", wheel, { capture: true, passive: false });
    const types = ["touchstart", "touchmove", "touchend", "touchcancel"] as const;
    for (const type of types) frame.addEventListener(type, touch, { capture: true, passive: false });
    const observer = new ResizeObserver(() => layout());
    observer.observe(frame);
    const resolution = new MutationObserver(() => layout());
    resolution.observe(canvas, { attributes: true, attributeFilter: ["width", "height"] });
    adjust.current("Fit");
    return () => {
      observer.disconnect();
      resolution.disconnect();
      frame.removeEventListener("wheel", wheel, true);
      for (const type of types) frame.removeEventListener(type, touch, true);
    };
  }, [connected, host]);
  return { stage, scale, zoom: (v: string | number) => adjust.current(v), nudge };
}
