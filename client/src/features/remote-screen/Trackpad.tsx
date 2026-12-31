import type { RefObject } from "react";
import { MousePointer2 } from "lucide-react";
import type { Spot } from "../../lib/remote-pointer";
import { useTrackpad } from "../../hooks/useTrackpad";

interface Props {
  host: RefObject<HTMLDivElement | null>;
  spot: RefObject<Spot>;
}

export function Trackpad({ host, spot }: Props) {
  const { pad, cursor } = useTrackpad(host, spot);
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
