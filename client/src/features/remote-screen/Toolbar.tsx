import { Clipboard, Eye, Keyboard, Maximize, MousePointerClick, PanelsTopLeft, X } from "lucide-react";
import { Menu } from "../../components/Menu";
import type { Layout } from "../../lib/layouts";

interface Props {
  layouts: Partial<Record<Layout, string>>;
  layout: Layout;
  setLayout: (layout: Layout) => void;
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
  layouts,
  layout,
  setLayout,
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
          aria-label={captured ? "Release keyboard" : "Capture keyboard"}
          onClick={toggleCapture}
        >
          <Keyboard />
          <span className="label">{captured ? "Release keyboard" : "Capture keyboard"}</span>
        </button>
      )}
      <Menu
        className="layout-menu"
        label={"Layout: " + layouts[layout]}
        items={layouts}
        value={layout}
        choose={(l) => setLayout(l as Layout)}
      >
        <PanelsTopLeft />
        {side && "Layout"}
      </Menu>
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
