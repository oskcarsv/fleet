import { Clipboard, Eye, Keyboard, Maximize, MousePointerClick, X } from "lucide-react";

interface Props {
  watching: boolean;
  /** Beside the picture: the icons get a label. */
  side: boolean;
  toggleControl: () => void;
  captured: boolean;
  /** Absent on touch devices and while watching. */
  toggleCapture?: () => void;
  openClipboard: () => void;
  disconnect: () => void;
  /** Absent where the picture already has the whole screen. */
  enterFullscreen?: () => void;
}

export function Toolbar({
  watching,
  side,
  toggleControl,
  captured,
  toggleCapture,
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
      {toggleCapture && (
        <button
          title="Full screen, with shortcuts such as ⌘W and ⌘T going to the Mac. Hold Esc to leave."
          onClick={toggleCapture}
        >
          <Keyboard />
          {captured ? "Release keyboard" : "Capture keyboard"}
        </button>
      )}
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
