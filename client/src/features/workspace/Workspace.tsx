import { Suspense, lazy, useState } from "react";
import { X } from "lucide-react";
import { Loading } from "../../components/Loading";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import type { MacId } from "../../lib/devices";
import { pickLayout, type Layout } from "../../lib/layouts";
import { RemoteScreen } from "../remote-screen/RemoteScreen";
// After the style sheets of the screen, which it adjusts.
import "../../styles/workspace.css";

const Terminal = lazy(() => import("../terminal/Terminal"));

interface Props {
  device: MacId;
  dark: boolean;
  /** The host's clipboard is mirrored to the shared one. */
  syncing: boolean;
}

/** The remote screen, alone or next to a terminal on the same Mac. */
export default function Workspace({ device, dark, syncing }: Props) {
  const touch = useMediaQuery("(any-pointer: coarse)");
  const [stored, setStored] = useState<unknown>(() => localStorage.fleetLayout);
  const layout = pickLayout(stored, touch);
  function setLayout(next: Layout) {
    localStorage.fleetLayout = next;
    setStored(next);
  }
  return (
    <div className={"workspace" + (layout === "terminal" ? " split" : "")}>
      <RemoteScreen device={device} syncing={syncing} layout={layout} setLayout={setLayout} />
      {layout === "terminal" && (
        <section className="pane" aria-label="Terminal">
          <button
            className="pane-close"
            aria-label="Hide terminal"
            title="Hide terminal"
            onClick={() => setLayout("screen")}
          >
            <X />
          </button>
          <Suspense fallback={<Loading />}>
            <Terminal device={device} dark={dark} />
          </Suspense>
        </section>
      )}
    </div>
  );
}
