import type { ReactNode } from "react";
import { Minus, Plus } from "lucide-react";
import type { Scale } from "../../lib/gestures";

interface Props {
  scale: Scale;
  /** Fit or Fill, or a step in or out. */
  zoom: (to: "Fit" | "Fill" | 1 | -1) => void;
  children?: ReactNode;
}

export function ZoomBar({ scale, zoom, children }: Props) {
  return (
    <div className="zoom">
      <button aria-pressed={scale === "Fit"} onClick={() => zoom("Fit")}>
        Fit
      </button>
      <button aria-pressed={scale === "Fill"} onClick={() => zoom("Fill")}>
        Fill
      </button>
      <button aria-label="Zoom out" onClick={() => zoom(-1)}>
        <Minus />
      </button>
      <button aria-label="Zoom in" onClick={() => zoom(1)}>
        <Plus />
      </button>
      {children}
    </div>
  );
}
