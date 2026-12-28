import { useEffect, useReducer, useRef, useState, type RefObject } from "react";
import RFB from "@novnc/novnc";
import type { MacId } from "../lib/devices";
import { message, ws } from "../lib/api";

type Credentials = Record<string, string>;

// iOS drops the connection on every app switch, so reconnecting must not ask
// again. Kept in this page's memory only: never stored, gone after a reload.
const signedIn = new Map<MacId, Credentials>();

/** Without scrolling the page to the canvas. */
export const focusCanvas = (rfb: RFB) => rfb.focus({ preventScroll: true });

interface Options {
  device: MacId;
  /** noVNC draws in here. */
  host: RefObject<HTMLDivElement | null>;
  touch: boolean;
  /** Watching: nothing is sent to the Mac. */
  view: boolean;
}

/** One Screen Sharing connection: signing in, status, and who is in control. */
export function useRemoteSession({ device, host, touch, view }: Options) {
  const client = useRef<RFB | null>(null),
    entered = useRef<Credentials>(undefined),
    pointer = useRef({ clientX: 0, clientY: 0 });
  const [attempt, setAttempt] = useState(0),
    [status, setStatus] = useState("Ready"),
    /** What the Mac asks for, while the sign-in dialog is open. */
    [fields, setFields] = useState<string[]>([]);
  // The remembered sign-ins live outside React.
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const connected = status === "Connected";
  const focusOnClick = () => !touch && matchMedia("(pointer: fine)").matches;

  useEffect(() => {
    if (!attempt) return;
    setStatus("Connecting");
    const node = host.current!;
    const cleanup: Array<() => void> = [];
    let r: RFB;
    try {
      r = new RFB(node, ws("vnc?device=" + device));
    } catch (e) {
      setStatus(message(e));
      setAttempt(0);
      return;
    }
    client.current = r;
    const follow = (e: MouseEvent) => (pointer.current = { clientX: e.clientX, clientY: e.clientY });
    for (const type of ["mousedown", "mousemove"] as const) {
      node.addEventListener(type, follow, true);
      cleanup.push(() => node.removeEventListener(type, follow, true));
    }
    r.scaleViewport = true;
    r.viewOnly = view;
    // Let touch gestures leave the live keyboard focused.
    r.focusOnClick = focusOnClick();
    entered.current = undefined;
    let failure = "";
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
    const r = client.current;
    if (!r) return;
    if (view && !r.viewOnly) {
      // noVNC drops releases once it only watches, so let go of held keys
      // and buttons first. It listens for both on the window.
      window.dispatchEvent(new Event("blur"));
      window.dispatchEvent(new MouseEvent("mouseup", pointer.current));
    }
    r.viewOnly = view;
    r.focusOnClick = focusOnClick();
  }, [touch, view]);

  useEffect(() => {
    if (connected && !touch && !view && client.current) focusCanvas(client.current);
  }, [connected, touch, view]);

  return {
    client,
    status,
    connected,
    connecting: attempt > 0,
    fields,
    remembered: signedIn.has(device),
    connect: () => setAttempt(1),
    disconnect() {
      setFields([]);
      setStatus("Disconnected");
      setAttempt(0);
    },
    signIn(credentials: Credentials) {
      entered.current = credentials;
      client.current?.sendCredentials(credentials);
      setFields([]);
    },
    forget() {
      signedIn.delete(device);
      setStatus("Ready");
      redraw();
    },
  };
}
