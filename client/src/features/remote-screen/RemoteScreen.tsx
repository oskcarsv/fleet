import "../../styles/remote-screen.css";
import "../../styles/remote-controls.css";
import "../../styles/remote-landscape.css";
import { useEffect, useRef, useState } from "react";
import { Segment } from "../../components/Segment";
import { useDisplay } from "../../hooks/useDisplay";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { focusCanvas, useRemoteSession } from "../../hooks/useRemoteSession";
import { macNames, type MacId } from "../../lib/devices";
import { ConnectPanel } from "./ConnectPanel";
import { Dock } from "./Dock";
import { MacClipboard } from "./MacClipboard";
import { SignInDialog } from "./SignInDialog";
import { Toolbar } from "./Toolbar";
import { Trackpad } from "./Trackpad";
import { ZoomBar } from "./ZoomBar";

const pointers = ["Direct Touch", "Trackpad"];
const isField = (target: EventTarget) => target instanceof Element && !!target.closest(".find,dialog");
const isControl = (target: EventTarget) =>
  target instanceof Element && !!target.closest(".dock,.zoom,.tools,.float,.fit");

interface Props {
  device: MacId;
  /** The host's clipboard is mirrored to the shared one. */
  syncing: boolean;
}

export default function RemoteScreen({ device, syncing }: Props) {
  const host = useRef<HTMLDivElement>(null),
    keyboard = useRef<HTMLInputElement>(null);
  const touch = useMediaQuery("(any-pointer: coarse)"),
    landscape = useMediaQuery("(orientation: landscape) and (any-pointer: coarse)");
  // Touch devices start by watching, so that a stray tap does nothing.
  const [view, setView] = useState(touch),
    [full, setFull] = useState(false),
    /** In full screen the controls can hide. */
    [controls, setControls] = useState(true),
    [expanded, setExpanded] = useState(false),
    [clipboard, setClipboard] = useState(false),
    [pointer, setPointer] = useState(() =>
      localStorage.fleetPointerMode === "Direct Touch" ? "Direct Touch" : "Trackpad",
    );
  const session = useRemoteSession({ device, host, touch, view });
  const { client, connected, disconnect } = session;
  const { stage, scale, zoom, nudge } = useDisplay(host, connected, pointer === "Direct Touch" && !view);
  const side = connected && landscape;
  const name = macNames[device];

  useEffect(() => {
    if (connected) return;
    setFull(false);
    setControls(true);
    setExpanded(false);
    setClipboard(false);
    setView(touch);
  }, [connected, touch]);

  if (!isSecureContext)
    return (
      <p className="panel">
        Apple Remote Desktop authentication requires WebCrypto. Open Fleet through its HTTPS Tailscale address
        or localhost.
      </p>
    );

  function focus() {
    if (touch) keyboard.current?.focus({ preventScroll: true });
    else if (client.current) focusCanvas(client.current);
  }
  const layout = side ? " side" : full ? " full" : "";
  return (
    <div
      // Tapping a control must not close the on-screen keyboard.
      onMouseDown={(e) => {
        if (connected && !isField(e.target)) e.preventDefault();
      }}
      onPointerDown={(e) => {
        if (connected && isControl(e.target) && !isField(e.target)) e.preventDefault();
      }}
      className={
        "remote" + layout + (controls ? " showing" : "") + (connected && !view ? " controlling" : "")
      }
    >
      {!connected && (
        <ConnectPanel
          device={device}
          touch={touch}
          status={session.status}
          connecting={session.connecting}
          remembered={session.remembered}
          connect={session.connect}
          cancel={disconnect}
          forget={session.forget}
        />
      )}
      {connected && (
        <Toolbar
          watching={view}
          side={side}
          toggleControl={() => {
            setView(!view);
            setExpanded(false);
          }}
          openClipboard={() => setClipboard(true)}
          disconnect={disconnect}
          enterFullscreen={
            full || side
              ? undefined
              : () => {
                  setFull(true);
                  setControls(false);
                }
          }
        />
      )}
      <div className="view" hidden={!connected}>
        <div className="stage" hidden={!connected} ref={stage}>
          <div className="screen" ref={host} />
        </div>
        {connected && scale !== "Fit" && (
          <button className="fit" onClick={() => zoom("Fit")}>
            Fit
          </button>
        )}
      </div>
      {connected && (
        <ZoomBar scale={scale} zoom={zoom}>
          {touch && !view && (
            <Segment
              label="Pointer"
              items={pointers}
              value={pointer}
              choose={(v) => {
                setPointer(v);
                localStorage.fleetPointerMode = v;
              }}
            />
          )}
        </ZoomBar>
      )}
      {connected && touch && !view && pointer === "Trackpad" && <Trackpad host={host} />}
      {connected && !view && (
        <Dock
          target={client.current!}
          input={keyboard}
          touch={touch}
          wake={() => {
            focus();
            nudge();
          }}
          expanded={expanded}
          toggle={() => setExpanded(!expanded)}
        />
      )}
      {connected && full && !side && (
        <div className="float" onPointerDown={(e) => e.preventDefault()}>
          {touch && !view && (
            <button
              onClick={() => {
                setControls(true);
                if (document.activeElement === keyboard.current) keyboard.current?.blur();
                else focus();
              }}
            >
              Keyboard
            </button>
          )}
          <button onClick={() => setControls(!controls)}>Controls</button>
          <button
            onClick={() => {
              setFull(false);
              setControls(true);
            }}
          >
            Exit
          </button>
        </div>
      )}
      {clipboard && (
        <MacClipboard
          device={device}
          name={name}
          control={!view}
          syncing={syncing && device === "mac-mini"}
          close={() => setClipboard(false)}
        />
      )}
      {session.fields.length > 0 && (
        <SignInDialog fields={session.fields} submit={session.signIn} close={disconnect} />
      )}
    </div>
  );
}
