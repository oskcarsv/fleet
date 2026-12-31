import { useEffect, useRef, useState, type PointerEvent, type RefObject } from "react";
import { GripVertical, MousePointerClick } from "lucide-react";
import { click, type Spot } from "../../lib/remote-pointer";

const DOUBLE_MS = 80;
const TAP_PX = 6;
const CORNER: Spot = { x: 1, y: 1 };
const clamp = (n: number) => Math.max(0, Math.min(1, n));

function storedPlace(): Spot {
  const [x, y] = String(localStorage.fleetClickPlace).split(",").map(Number);
  return Number.isFinite(x) && Number.isFinite(y) ? { x: clamp(x!), y: clamp(y!) } : CORNER;
}

interface Props {
  host: RefObject<HTMLDivElement | null>;
  /** Where the pointer is. */
  spot: RefObject<Spot>;
}

/** Mouse buttons that float over the picture. The handle moves them, and a tap on it folds them away. */
export function ClickBar({ host, spot }: Props) {
  const bar = useRef<HTMLDivElement>(null),
    drag = useRef<{ x: number; y: number; from: Spot; to?: Spot }>(undefined),
    dragged = useRef(false),
    second = useRef<ReturnType<typeof setTimeout>>(undefined);
  const [open, setOpen] = useState(() => localStorage.fleetClickBar !== "closed"),
    /** Share of the free space to its left and above it, so that it always stays inside. */
    [place, setPlace] = useState(storedPlace);
  useEffect(() => () => clearTimeout(second.current), []);

  function press(button: number, times = 1) {
    const canvas = host.current?.querySelector("canvas");
    if (!canvas) return;
    // Both clicks go to the same place, and none follows a newer one.
    const at = spot.current;
    clearTimeout(second.current);
    click(canvas, at, button);
    if (times > 1)
      second.current = setTimeout(() => canvas.isConnected && click(canvas, at, button), DOUBLE_MS);
  }
  function grab(e: PointerEvent) {
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, from: place };
    dragged.current = false;
  }
  function move(e: PointerEvent) {
    const start = drag.current,
      area = bar.current?.parentElement;
    if (!start || !area) return;
    const dx = e.clientX - start.x,
      dy = e.clientY - start.y;
    if (!start.to && Math.hypot(dx, dy) < TAP_PX) return;
    dragged.current = true;
    start.to = {
      x: clamp(start.from.x + dx / Math.max(1, area.clientWidth - bar.current!.offsetWidth)),
      y: clamp(start.from.y + dy / Math.max(1, area.clientHeight - bar.current!.offsetHeight)),
    };
    setPlace(start.to);
  }
  function letGo() {
    const to = drag.current?.to;
    if (to) localStorage.fleetClickPlace = `${to.x},${to.y}`;
    drag.current = undefined;
  }
  function cancel() {
    letGo();
    dragged.current = false; // No click follows.
  }
  function fold() {
    if (dragged.current) {
      dragged.current = false;
      return;
    }
    localStorage.fleetClickBar = open ? "closed" : "open";
    setOpen(!open);
  }
  return (
    <div
      className="clicks"
      role="group"
      aria-label="Mouse buttons"
      ref={bar}
      style={{
        left: place.x * 100 + "%",
        top: place.y * 100 + "%",
        transform: `translate(${-place.x * 100}%, ${-place.y * 100}%)`,
      }}
    >
      <button
        className="handle"
        aria-label={open ? "Hide mouse buttons" : "Show mouse buttons"}
        aria-expanded={open}
        title="Drag to move, tap to fold"
        onPointerDown={grab}
        onPointerMove={move}
        onPointerUp={letGo}
        onPointerCancel={cancel}
        onClick={fold}
      >
        {open ? <GripVertical /> : <MousePointerClick />}
      </button>
      {open && (
        <>
          <button onClick={() => press(0)}>Click</button>
          <button onClick={() => press(0, 2)}>Double-click</button>
          <button onClick={() => press(2)}>Right-click</button>
        </>
      )}
    </div>
  );
}
