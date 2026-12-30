import { useState, type ReactNode } from "react";
import { Segment } from "../../components/Segment";
import type { Fleet } from "../../hooks/useFleet";
import type { MacId } from "../../lib/devices";
import { FileBrowser } from "./FileBrowser";
import { SharedClipboard } from "./SharedClipboard";

interface Props extends Pick<Fleet, "clipboard" | "send" | "status"> {
  /** Absent when the selected device has no files that Fleet can open. */
  device?: MacId;
  /** Shown instead of the files then. */
  children: ReactNode;
}

/** Both side by side on wide screens, one at a time on small ones. */
export function Files({ device, children, clipboard, send, status }: Props) {
  const [shown, setShown] = useState("Files");
  return (
    <>
      <div className="row segments">
        <Segment label="Files or clipboard" items={["Files", "Clipboard"]} value={shown} choose={setShown} />
      </div>
      <div className={"files " + (shown === "Clipboard" ? "clip" : "")}>
        {device ? <FileBrowser key={device} device={device} /> : children}
        <div>
          <SharedClipboard clipboard={clipboard} send={send} live={status === "Live"} />
        </div>
      </div>
    </>
  );
}
