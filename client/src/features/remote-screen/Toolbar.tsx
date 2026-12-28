import { Clipboard, Eye, Maximize, MousePointerClick, X } from "lucide-react";

interface Props {
  watching: boolean;
  /** Beside the picture: the icons get a label. */
  side: boolean;
  toggleControl: () => void;
  openClipboard: () => void;
  disconnect: () => void;
  /** Absent where the picture already has the whole screen. */
  enterFullscreen?: () => void;
}

export function Toolbar({
  watching,
  side,
  toggleControl,
  openClipboard,
  disconnect,
  enterFullscreen,
}: Props) {
  return (
    <div className="tools">
      <span role="status" className={watching ? "watching" : "good"}>
        {watching ? "Watching" : "In control"}
      </span>
      <button className={watching ? "take" : ""} onClick={toggleControl}>
        {watching ? <MousePointerClick /> : <Eye />}
        {watching ? "Take control" : "Watch only"}
      </button>
      <button aria-label="Clipboard" onClick={openClipboard}>
        <Clipboard />
        {side && "Clipboard"}
      </button>
      <button aria-label="Disconnect" title="Disconnect" onClick={disconnect}>
        <X />
        {side && "Disconnect"}
      </button>
      {enterFullscreen && (
        <button aria-label="Fullscreen" onClick={enterFullscreen}>
          <Maximize />
        </button>
      )}
    </div>
  );
}
