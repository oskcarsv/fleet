import "./remote.css";
import { useEffect, useRef, useState } from "react";
import RFB from "@novnc/novnc";
import { Maximize, Minus, Plus } from "lucide-react";
import { Modal, message, ws, type Target } from "./common";
import { Hardware } from "./Hardware";
import { Segment } from "./ui";
import { Dock } from "./Dock";
import { Trackpad } from "./Trackpad";
import { useDisplay } from "./display";
// Public noVNC API omitted by the local minimal declaration.
function focusCanvas(rfb: RFB) {
  (rfb as RFB & { focus(options: FocusOptions): void }).focus({ preventScroll: true });
}
// iOS drops the connection on every app switch, so reconnecting must not ask
// again. Kept in this page's memory only: never stored, gone after a reload.
const signedIn = new Map<string, Record<string, string>>();
export default function Screen({ device }: Target) {
  const host = useRef<HTMLDivElement>(null),
    client = useRef<RFB | null>(null),
    keyboard = useRef<HTMLInputElement>(null),
    entered = useRef<Record<string, string>>(undefined);
  const [attempt, setAttempt] = useState(0),
    [status, setStatus] = useState("Ready"),
    [fields, setFields] = useState<string[]>([]),
    [full, setFull] = useState(false),
    [controls, setControls] = useState(true),
    [expanded, setExpanded] = useState(false),
    [touch, setTouch] = useState(() => matchMedia("(any-pointer: coarse)").matches),
    [mode, setMode] = useState(() =>
      localStorage.fleetPointerMode === "Direct Touch" ? "Direct Touch" : "Trackpad",
    ),
    [view, setView] = useState(false);
  useEffect(() => {
    localStorage.removeItem("fleetPointer");
    const coarse = matchMedia("(any-pointer: coarse)");
    const update = () => setTouch(coarse.matches);
    coarse.addEventListener("change", update);
    return () => coarse.removeEventListener("change", update);
  }, []);
  const connected = status === "Connected";
  const { stage, scale, zoom, nudge } = useDisplay(host, connected, mode === "Direct Touch" && !view);
  useEffect(() => {
    if (!connected) {
      setFull(false);
      setControls(true);
      setExpanded(false);
    }
  }, [connected]);
  function disconnect() {
    setFields([]);
    setStatus("Disconnected");
    setAttempt(0);
  }
  useEffect(() => {
    if (!attempt) return;
    setStatus("Connecting");
    const node = host.current!;
    let r: RFB;
    try {
      r = new RFB(node, ws("vnc?device=" + device));
    } catch (e) {
      setStatus(message(e));
      setAttempt(0);
      return;
    }
    client.current = r;
    r.scaleViewport = true;
    r.viewOnly = view;
    // Let touch gestures leave the live keyboard focused.
    r.focusOnClick = !touch && matchMedia("(pointer: fine)").matches;
    entered.current = undefined;
    let failure = "";
    const cleanup: Array<() => void> = [];
    const listen = (type: string, fn: (e: Event) => void) => {
      r.addEventListener(type, fn);
      cleanup.push(() => r.removeEventListener(type, fn));
    };
    listen("credentialsrequired", (e) => {
      const known = signedIn.get(device);
      if (known) r.sendCredentials(known);
      else setFields((e as CustomEvent).detail.types);
    });
    listen("securityfailure", (e) => {
      failure = (e as CustomEvent).detail.reason || "Authentication failed";
      signedIn.delete(device);
      setFields([]);
      setStatus(failure);
    });
    listen("connect", () => {
      if (entered.current) signedIn.set(device, entered.current);
      entered.current = undefined;
      setStatus("Connected");
    });
    listen("disconnect", (e) => {
      setFields([]);
      client.current = null;
      setStatus(
        failure ||
          ((e as CustomEvent).detail.clean
            ? "Disconnected"
            : "Connection failed. Check Screen Sharing and the Mac’s availability."),
      );
      setAttempt(0);
    });
    return () => {
      cleanup.forEach((remove) => remove());
      client.current = null;
      r.disconnect();
    };
  }, [attempt, device]);
  useEffect(() => {
    if (client.current) {
      client.current.viewOnly = view;
      client.current.focusOnClick = !touch && matchMedia("(pointer: fine)").matches;
    }
  }, [touch, view]);
  useEffect(() => {
    if (connected && !touch && !view && client.current) focusCanvas(client.current);
  }, [connected, touch, view]);
  if (!isSecureContext)
    return (
      <p className="panel">
        Apple Remote Desktop authentication requires WebCrypto. Open Fleet through its HTTPS Tailscale
        address or localhost.
      </p>
    );
  function focus() {
    if (touch) keyboard.current?.focus({ preventScroll: true });
    else if (client.current) focusCanvas(client.current);
  }
  return (
    <div
      onMouseDown={(e) => {
        if (connected) e.preventDefault();
      }}
      onPointerDown={(e) => {
        if (connected && e.target instanceof Element && e.target.closest(".dock,.zoom,.tools,.float"))
          e.preventDefault();
      }}
      className={"remote" + (full ? " full" : "") + (controls ? " showing" : "")}
    >
      {!connected && (
        <section className="panel connect">
          <Hardware device={{ id: device, online: false }} />
          <h2>Screen Sharing</h2>
          <span className="badge" role="status">
            {attempt ? "Connecting" : "Disconnected"}
          </span>
          {!["Ready", "Connecting", "Disconnected"].includes(status) && <p className="warn">{status}</p>}
          <p>
            <b>1 · Connect to your Mac</b>
            <br />
            Sign in to Screen Sharing with your Mac user name and password.
          </p>
          <p>
            <b>2 · Unlock the screen</b>
            <br />
            If locked,{" "}
            {touch ? "tap the Mac’s password field and open Keyboard" : "click the Mac’s password field"}
            . Type your password, then press Enter ↵. Each key goes straight to the Mac.
          </p>
          <button className="primary" onClick={() => (attempt ? disconnect() : setAttempt(1))}>
            {attempt ? "Cancel" : status === "Ready" ? "Connect" : "Reconnect"}
          </button>
          {!attempt && signedIn.has(device) && (
            <button
              onClick={() => {
                signedIn.delete(device);
                setStatus("Ready");
              }}
            >
              Forget sign-in
            </button>
          )}
        </section>
      )}
      {connected && (
        <div className="tools">
          <span className="good">Connected</span>
          <button aria-pressed={view} onClick={() => setView(!view)}>
            View only
          </button>
          <button onClick={disconnect}>Disconnect</button>
          {!full && (
            <button
              aria-label="Fullscreen"
              onClick={() => {
                setFull(true);
                setControls(false);
              }}
            >
              <Maximize />
            </button>
          )}
        </div>
      )}
      <div className="stage" hidden={!connected} ref={stage}>
        <div className="screen" ref={host} />
      </div>
      {connected && (
        <>
          <div className="zoom">
            <button aria-pressed={scale === "Fit"} onClick={() => zoom("Fit")}>
              Fit
            </button>
            <button aria-pressed={scale === "Fill"} onClick={() => zoom("Fill")}>
              Fill
            </button>
            <button aria-label="Zoom out" onClick={() => zoom(-1)}>
              <Minus />
            </button>
            <button aria-label="Zoom in" onClick={() => zoom(1)}>
              <Plus />
            </button>
            {touch && !view && (
              <Segment
                label="Pointer"
                items={["Direct Touch", "Trackpad"]}
                value={mode}
                choose={(v) => {
                  setMode(v);
                  localStorage.fleetPointerMode = v;
                }}
              />
            )}
          </div>
          {touch && !view && mode === "Trackpad" && <Trackpad host={host} />}
          {!view && (
            <Dock
              rfb={client.current!}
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
          {full && (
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
        </>
      )}
      {fields.length > 0 && (
        <Modal title="Sign in to Screen Sharing" close={disconnect}>
          <form
            autoComplete="off"
            onSubmit={(e) => {
              e.preventDefault();
              const form = e.currentTarget;
              entered.current = Object.fromEntries(new FormData(form)) as Record<string, string>;
              client.current?.sendCredentials(entered.current);
              form.reset();
              setFields([]);
            }}
          >
            {fields.map((field) => (
              <label key={field}>
                {field[0].toUpperCase() + field.slice(1)}
                <input
                  required
                  name={field}
                  autoComplete="off"
                  autoCapitalize="off"
                  type={field === "password" ? "password" : "text"}
                />
              </label>
            ))}
            <button className="primary">Sign in</button>
          </form>
        </Modal>
      )}
    </div>
  );
}
