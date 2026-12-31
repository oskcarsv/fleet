import "../../styles/remote-screen.css";
import "../../styles/remote-controls.css";
import "../../styles/remote-landscape.css";
import { useEffect, useRef, useState, type PointerEvent } from "react";
import { Segment } from "../../components/Segment";
import { useDisplay } from "../../hooks/useDisplay";
import { useKeyboardCapture } from "../../hooks/useKeyboardCapture";
import { useMediaQuery } from "../../hooks/useMediaQuery";
import { focusCanvas, useRemoteSession } from "../../hooks/useRemoteSession";
import { useUnloadGuard } from "../../hooks/useUnloadGuard";
import { macNames, type MacId } from "../../lib/devices";
import { layoutsFor, type Layout } from "../../lib/layouts";
import { middle, type Spot } from "../../lib/remote-pointer";
import { ClickBar } from "./ClickBar";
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
  target instanceof Element && !!target.closest(".dock,.zoom,.tools,.float,.fit,.clicks");

interface Props {
  device: MacId;
  /** The host's clipboard is mirrored to the shared one. */
  syncing: boolean;
  layout: Layout;
  setLayout: (layout: Layout) => void;
}

export function RemoteScreen({ device, syncing, layout, setLayout }: Props) {
  const host = useRef<HTMLDivElement>(null),
    /** Where the pointer of the Mac is, as far as touches moved it. */
    spot = useRef<Spot>(middle()),
    keyboard = useRef<HTMLInputElement>(null);
  const touch = useMediaQuery("(any-pointer: coarse)"),
    landscape = useMediaQuery("(orientation: landscape) and (any-pointer: coarse)"),
    small = useMediaQuery("(max-width: 749px), (max-height: 540px)");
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
  /** Next to a terminal, a small screen has room for the picture and one row of keys. */
  const compact = connected && touch && small && layout === "terminal";
  const direct = compact || (layout !== "trackpad" && pointer === "Direct Touch");
  const pad = connected && touch && !view && !direct;
  const { stage, scale, zoom, nudge } = useDisplay(host, connected, direct && !view, spot);
  const side = connected && landscape && layout === "screen";
  /** A computer's own keyboard goes to the Mac. */
  const typing = connected && !view && !touch;
  const { captured, start: capture, stop: release } = useKeyboardCapture(typing);
  useUnloadGuard(typing);
  const name = macNames[device];

  useEffect(() => {
    if (connected) return;
    setFull(false);
    setControls(true);
    setExpanded(false);
    setClipboard(false);
    setView(touch);
  }, [connected, touch]);

  useEffect(() => {
    setFull(captured);
    setControls(!captured);
    if (captured) setExpanded(false);
  }, [captured]);

  // Only the focused picture receives keys. Closing a panel gives them back to it.
  useEffect(() => {
    if (typing && !expanded && !clipboard) focus();
  }, [typing, expanded, clipboard, captured]);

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
  function exitFull() {
    release();
    setFull(false);
    setControls(true);
  }
  function hover(e: PointerEvent) {
    const active = document.activeElement;
    const busy = active?.matches("input,textarea,select") || document.querySelector("dialog[open],.menu");
    if (typing && !expanded && e.pointerType === "mouse" && !busy && !host.current?.contains(active)) focus();
  }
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
        "remote" +
        (side ? " side" : full ? " full" : connected && landscape ? " wide" : "") +
        (compact ? " compact" : "") +
        (connected && layout === "trackpad" ? " below" : "") +
        (controls ? " showing" : "") +
        (connected && !view ? " controlling" : "") +
        (captured ? " captured" : "")
      }
    >
      {!connected && (
        <ConnectPanel
          device={device}
          touch={touch}
          status={session.status}
          connecting={session.connecting}
          connect={session.connect}
          cancel={disconnect}
        />
      )}
      {connected && (
        <Toolbar
          layouts={layoutsFor(touch)}
          layout={layout}
          setLayout={(next) => {
            if (next === "terminal") exitFull(); // Full screen would cover it.
            setLayout(next);
          }}
          watching={view}
          side={side}
          toggleControl={() => {
            setView(!view);
            setExpanded(false);
          }}
          captured={captured}
          toggleCapture={typing ? (captured ? release : capture) : undefined}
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
      <div className="view" hidden={!connected} onPointerMove={hover}>
        <div className="stage" hidden={!connected} ref={stage}>
          <div className="screen" ref={host} />
        </div>
        {connected && scale !== "Fit" && (
          <button className="fit" onClick={() => zoom("Fit")}>
            Fit
          </button>
        )}
        {connected && touch && !view && <ClickBar host={host} spot={spot} />}
      </div>
      {connected && (
        <ZoomBar scale={scale} zoom={zoom}>
          {touch && !view && layout !== "trackpad" && (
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
      {pad && <Trackpad host={host} spot={spot} />}
      {connected && view && layout === "trackpad" && (
        <div className="pad panel">Take control to use the trackpad and the keyboard</div>
      )}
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
          {captured && <span role="status">Keyboard captured · hold Esc to release</span>}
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
          <button onClick={exitFull}>{captured ? "Release keyboard" : "Exit"}</button>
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
