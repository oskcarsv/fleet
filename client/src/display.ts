import { useRef, useEffect, useState, type RefObject } from "react";
export function useDisplay(host: RefObject<HTMLDivElement | null>, connected: boolean, direct: boolean) {
  const stage = useRef<HTMLDivElement>(null),
    adjust = useRef((v: string | number) => {});
  const allowClick = useRef(direct);
  allowClick.current = direct;
  const [scale, setScale] = useState("Fit");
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
      mode = "Fit",
      startX = 0,
      startY = 0,
      distance = 0,
      panX = 0,
      panY = 0,
      tap = false;
    function layout(x = frame.clientWidth / 2, y = frame.clientHeight / 2) {
      const w = frame.clientWidth,
        h = frame.clientHeight;
      if (!w || !h || !canvas.width || !canvas.height) return;
      const ratioX = (frame.scrollLeft + x) / Math.max(node.offsetWidth, 1),
        ratioY = (frame.scrollTop + y) / Math.max(node.offsetHeight, 1);
      const fit = Math.min(w / canvas.width, h / canvas.height);
      if (mode === "Fill") factor = Math.max(w / canvas.width, h / canvas.height) / fit;
      if (mode === "Fit") factor = 1;
      node.style.width = Math.max(w, canvas.width * fit * factor) + "px";
      node.style.height = Math.max(h, canvas.height * fit * factor) + "px";
      frame.scrollLeft = node.offsetWidth * ratioX - x;
      frame.scrollTop = node.offsetHeight * ratioY - y;
    }
    function change(v: string | number, x?: number, y?: number) {
      if (typeof v === "string") mode = v;
      else {
        factor = Math.min(8, Math.max(1, factor * v));
        mode = factor === 1 ? "Fit" : "Zoom";
      }
      setScale(mode);
      layout(x, y);
    }
    adjust.current = (v) => change(typeof v === "number" ? (v > 0 ? 1.35 : 1 / 1.35) : v);
    // Capture before noVNC GestureHandler on the canvas, so pinch cannot
    // generate remote wheel events and one tap produces exactly one click.
    function touch(e: TouchEvent) {
      e.preventDefault();
      e.stopPropagation();
      const [one, two] = Array.from(e.touches);
      if (!one) {
        if (tap && e.type === "touchend" && allowClick.current) {
          const rect = canvas.getBoundingClientRect();
          if (startX >= rect.left && startX < rect.right && startY >= rect.top && startY < rect.bottom) {
            const pos = { clientX: startX, clientY: startY, bubbles: true, cancelable: true };
            canvas.dispatchEvent(new MouseEvent("mousedown", { ...pos, buttons: 1 }));
            // noVNC's mouse capture proxy must receive the release.
            const target = "setCapture" in canvas ? canvas : window;
            target.dispatchEvent(new MouseEvent("mouseup", pos));
          }
        }
        tap = false;
        return;
      }
      const gap = two ? Math.hypot(one.clientX - two.clientX, one.clientY - two.clientY) : 0;
      if (e.type === "touchstart" || e.type === "touchend") {
        startX = one.clientX;
        startY = one.clientY;
        distance = gap;
        panX = frame.scrollLeft;
        panY = frame.scrollTop;
        tap = !two && e.type === "touchstart";
        return;
      }
      if (two && distance) {
        const r = frame.getBoundingClientRect();
        change(
          gap / distance,
          (one.clientX + two.clientX) / 2 - r.left,
          (one.clientY + two.clientY) / 2 - r.top,
        );
        distance = gap;
        return;
      }
      const dx = startX - one.clientX,
        dy = startY - one.clientY;
      if (Math.hypot(dx, dy) > 6) tap = false;
      if (!tap) {
        frame.scrollLeft = panX + dx;
        frame.scrollTop = panY + dy;
      }
    }
    const types = ["touchstart", "touchmove", "touchend", "touchcancel"] as const;
    for (const type of types) frame.addEventListener(type, touch, { capture: true, passive: false });
    const observer = new ResizeObserver(() => layout());
    observer.observe(frame);
    const resolution = new MutationObserver(() => layout());
    resolution.observe(canvas, { attributes: true, attributeFilter: ["width", "height"] });
    change("Fit");
    return () => {
      observer.disconnect();
      resolution.disconnect();
      for (const type of types) frame.removeEventListener(type, touch, true);
    };
  }, [connected, host]);
  return { stage, scale, zoom: (v: string | number) => adjust.current(v), nudge };
}
