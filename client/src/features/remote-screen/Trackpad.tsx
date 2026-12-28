import type { RefObject } from "react";
import { MousePointer2 } from "lucide-react";
import { useTrackpad } from "../../hooks/useTrackpad";

export function Trackpad({ host }: { host: RefObject<HTMLDivElement | null> }) {
  const { pad, cursor } = useTrackpad(host);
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
