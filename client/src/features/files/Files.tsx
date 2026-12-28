import { useState } from "react";
import { Segment } from "../../components/Segment";
import type { Fleet } from "../../hooks/useFleet";
import type { MacId } from "../../lib/devices";
import { FileBrowser } from "./FileBrowser";
import { SharedClipboard } from "./SharedClipboard";

interface Props extends Pick<Fleet, "clipboard" | "send" | "status"> {
  device: MacId;
}

/** Both side by side on wide screens, one at a time on small ones. */
export function Files({ device, clipboard, send, status }: Props) {
  const [shown, setShown] = useState("Files");
  return (
    <>
      <div className="row segments">
        <Segment label="Files or clipboard" items={["Files", "Clipboard"]} value={shown} choose={setShown} />
      </div>
      <div className={"files " + (shown === "Clipboard" ? "clip" : "")}>
        <FileBrowser key={device} device={device} />
        <div>
          <SharedClipboard clipboard={clipboard} send={send} live={status === "Live"} />
        </div>
      </div>
    </>
  );
}
