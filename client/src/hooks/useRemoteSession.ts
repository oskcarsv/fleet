import { useEffect, useRef, useState, type RefObject } from "react";
import RFB from "@novnc/novnc";
import type { MacId } from "../lib/devices";
import { message, ws } from "../lib/api";
import { keepCursorVisible } from "../lib/cursor";
import { syncHeldKeys } from "../lib/held-keys";

type Credentials = Record<string, string>;

/** noVNC keeps the object that it was given, so this empties its copy as well. */
function wipe(credentials: Credentials | undefined) {
  for (const name in credentials) delete credentials[name];
}

/** Without scrolling the page to the canvas. */
export const focusCanvas = (rfb: RFB) => rfb.focus({ preventScroll: true });

/** Apple's own method, the only one here that encrypts a macOS user name and password. */
const APPLE_SIGN_IN = 30;
const OTHER_SIGN_IN =
  "This Mac did not ask for a macOS user name and password in a safe way. In its Screen Sharing settings, turn off “VNC viewers may control screen with password”.";
/** How long the Mac may take to answer a sign-in. */
const SIGN_IN_MS = 20_000;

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
    /** Only while signing in. Every connection asks again, on purpose. */
    entered = useRef<Credentials>(undefined),
    deadline = useRef<number>(undefined),
    pointer = useRef({ clientX: 0, clientY: 0 });
  const [attempt, setAttempt] = useState(0),
    /** Apart from the status, which can hold words of the other side. */
    [connected, setConnected] = useState(false),
    [status, setStatus] = useState("Ready"),
    /** What the Mac asks for, while the sign-in dialog is open. */
    [fields, setFields] = useState<string[]>([]);
  const focusOnClick = () => !touch && matchMedia("(pointer: fine)").matches;

  function forget() {
    clearTimeout(deadline.current);
    wipe(entered.current);
    entered.current = undefined;
  }
  /** The effect below then closes the connection. */
  function end(reason: string) {
    forget();
    setFields([]);
    setConnected(false);
    setStatus(reason);
    setAttempt(0);
  }
  const disconnect = () => end("Disconnected");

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
    let failure = "";
    const listen = (type: string, fn: (e: Event) => void) => {
      r.addEventListener(type, fn);
      cleanup.push(() => r.removeEventListener(type, fn));
    };
    listen("credentialsrequired", (e) => {
      if (r._rfbAuthScheme === APPLE_SIGN_IN) setFields((e as CustomEvent).detail.types);
      else end(OTHER_SIGN_IN);
    });
    listen("securityfailure", (e) => {
      failure = (e as CustomEvent).detail.reason || "Authentication failed";
      forget();
      setFields([]);
      setStatus(failure);
    });
    listen("connect", () => {
      // Some methods ask for nothing.
      if (r._rfbAuthScheme !== APPLE_SIGN_IN) return end(OTHER_SIGN_IN);
      forget();
      setConnected(true);
      setStatus("Connected");
    });
    listen("disconnect", (e) => {
      client.current = null;
      end(
        failure ||
          ((e as CustomEvent).detail.clean
            ? "Disconnected"
            : "Connection failed. Check Screen Sharing and the Mac’s availability."),
      );
    });
    // The browser may keep a closed page and show it again later.
    window.addEventListener("pagehide", disconnect);
    cleanup.push(() => window.removeEventListener("pagehide", disconnect));
    return () => {
      cleanup.forEach((remove) => remove());
      forget();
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
    const canvas = host.current?.querySelector("canvas");
    // On touch devices noVNC draws the pointer itself.
    if (!connected || touch || !canvas) return;
    const cleanup = [keepCursorVisible(canvas), syncHeldKeys(canvas)];
    return () => cleanup.forEach((remove) => remove());
  }, [connected, touch]);

  return {
    client,
    status,
    connected,
    connecting: attempt > 0,
    fields,
    connect: () => setAttempt(1),
    disconnect,
    signIn(credentials: Credentials) {
      entered.current = credentials;
      deadline.current = window.setTimeout(
        () => end("The Mac did not answer in time. Try again."),
        SIGN_IN_MS,
      );
      client.current?.sendCredentials(credentials);
      setFields([]);
    },
  };
}
