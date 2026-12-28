import { useRef, useEffect, type RefObject } from "react";
import { MousePointer2 } from "lucide-react";
export function Trackpad({ host }: { host: RefObject<HTMLDivElement | null> }) {
  const pad = useRef<HTMLDivElement>(null),
    cursor = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const canvas = host.current!.querySelector("canvas")!,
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
      py = 0;
    function position() {
      const rect = canvas.getBoundingClientRect(),
        frame = surface.closest(".remote")?.getBoundingClientRect() ?? rect;
      const clientX = rect.left + x * rect.width,
        clientY = rect.top + y * rect.height;
      if (cursor.current)
        cursor.current.style.transform =
          "translate(" + (clientX - frame.left) + "px," + (clientY - frame.top) + "px)";
      return { clientX, clientY, bubbles: true, cancelable: true };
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
      px = t[0].clientX;
      py = t[0].clientY;
    }
    surface.ontouchstart = (e) => {
      e.preventDefault();
      if (!fingers) {
        start = Date.now();
        travel = 0;
        secondTap = start - last < 320;
        last = 0;
      }
      if (e.touches.length > 1) secondTap = false;
      fingers = Math.max(fingers, e.touches.length);
      origin(e.touches);
    };
    surface.ontouchmove = (e) => {
      e.preventDefault();
      if (!fingers || e.touches.length !== fingers) return;
      const dx = e.touches[0].clientX - px,
        dy = e.touches[0].clientY - py;
      const dist = Math.hypot(dx, dy);
      // One finger moves the cursor at once. A second tap or a second finger may
      // wobble a little first, so that it does not turn into a drag or a scroll.
      if (!travel && dist < 5 && (secondTap || fingers === 2)) return;
      origin(e.touches);
      travel += dist;
      if (secondTap && !drag) {
        drag = true;
        mouse("mousedown");
      }
      if (fingers === 2) {
        canvas.dispatchEvent(
          new WheelEvent("wheel", { ...position(), deltaX: -dx * 3, deltaY: -dy * 3 }),
        );
        return;
      }
      const gain = 1 + Math.min(1.6, dist / 14);
      x = Math.max(0, Math.min(1, x + (dx * gain) / Math.max(1, canvas.clientWidth)));
      y = Math.max(0, Math.min(1, y + (dy * gain) / Math.max(1, canvas.clientHeight)));
      {
        const parent = host.current!.parentElement!,
          r = parent.getBoundingClientRect(),
          p = position();
        parent.scrollLeft += p.clientX - Math.max(r.left, Math.min(r.right - 12, p.clientX));
        parent.scrollTop += p.clientY - Math.max(r.top, Math.min(r.bottom - 12, p.clientY));
      }
      mouse("mousemove");
    };
    surface.ontouchend = (e) => {
      e.preventDefault();
      if (e.touches.length || !fingers) return;
      if (drag) {
        release();
        return;
      }
      if (fingers <= 2 && travel < 10 && (secondTap || Date.now() - start < 350)) {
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
    observer.observe(host.current!.parentElement!);
    const parent = host.current!.parentElement!;
    parent.addEventListener("scroll", position);
    window.addEventListener("blur", release);
    return () => {
      release();
      observer.disconnect();
      window.removeEventListener("blur", release);
      parent.removeEventListener("scroll", position);
    };
  }, []);
  return (
    <>
      <div className="cursor" ref={cursor}>
        <MousePointer2 fill="black" color="white" />
      </div>
      <div className="pad panel" ref={pad}>
        Trackpad · Tap to click
        <br />
        Two fingers to scroll or right-click
      </div>
    </>
  );
}
