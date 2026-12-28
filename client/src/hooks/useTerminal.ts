import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import type { DeviceId, TerminalClientMessage, TerminalServerMessage } from "../../../shared/types";
import { ws } from "../lib/api";

function palette(dark: boolean) {
  return dark
    ? { background: "#131316", foreground: "#fafafa", cursor: "#fafafa" }
    : { background: "#ffffff", foreground: "#18181b", cursor: "#18181b" };
}

/** What Ctrl does to a character, for the on-screen Ctrl key. */
const withCtrl = (data: string) =>
  /^[@-_`a-z ]$/.test(data) ? String.fromCharCode(data.toUpperCase().charCodeAt(0) & 31) : data;

interface Options {
  device: DeviceId;
  dark: boolean;
  folder?: string;
  /** A new object opens a new shell. An empty name is a plain shell. */
  connection: { session: string };
}

/** Runs xterm.js in the host element, connected to a shell on the Mac. */
export function useTerminal({ device, dark, folder, connection }: Options) {
  const host = useRef<HTMLDivElement>(null),
    term = useRef<Terminal | null>(null),
    sticky = useRef(false);
  const [status, setStatus] = useState(""),
    [ctrl, setCtrl] = useState(false);
  function holdCtrl(on: boolean) {
    sticky.current = on;
    setCtrl(on);
  }

  useEffect(() => {
    function open() {
      const t = (term.current = new Terminal({
        theme: palette(dark),
        fontFamily: '"SF Mono", ui-monospace, monospace',
        fontSize: 14,
        cursorBlink: true,
      }));
      const fit = new FitAddon();
      t.loadAddon(fit);
      t.open(host.current!);
      fit.fit();
      const query = new URLSearchParams({ device, cols: String(t.cols), rows: String(t.rows) });
      if (connection.session) query.set("session", connection.session);
      else if (folder) query.set("folder", folder);
      const socket = new WebSocket(ws("terminal?" + query));
      socket.binaryType = "arraybuffer";
      const send = (m: TerminalClientMessage) => {
        if (socket.readyState === 1) socket.send(JSON.stringify(m));
      };
      const resize = () => send({ type: "resize", cols: t.cols, rows: t.rows });
      t.onResize(resize);
      t.onData((data) => {
        if (sticky.current) {
          holdCtrl(false);
          data = withCtrl(data);
        }
        send({ type: "input", data });
      });
      const observer = new ResizeObserver(() => fit.fit());
      observer.observe(host.current!);
      setStatus("Connecting");
      holdCtrl(false);
      let ended = false;
      socket.onopen = () => {
        setStatus("Connected");
        resize();
        t.focus();
      };
      socket.onmessage = (e) => {
        if (typeof e.data !== "string") {
          t.write(new Uint8Array(e.data));
          return;
        }
        const msg: TerminalServerMessage = JSON.parse(e.data);
        ended = true;
        setStatus(msg.type === "error" ? msg.message : "Exited · " + (msg.code ?? "unknown code"));
        socket.close();
      };
      socket.onclose = (e) => {
        if (!ended) setStatus(e.reason || "Disconnected");
      };
      return () => {
        observer.disconnect();
        socket.onmessage = socket.onclose = socket.onopen = null;
        socket.close();
        t.dispose();
        term.current = null;
      };
    }
    // Let a StrictMode cleanup cancel the first mount before opening a PTY.
    let dispose: (() => void) | undefined;
    const timer = window.setTimeout(() => {
      dispose = open();
    }, 0);
    return () => {
      clearTimeout(timer);
      dispose?.();
    };
  }, [connection, device, folder]);

  useEffect(() => {
    if (term.current) term.current.options.theme = palette(dark);
  }, [dark]);

  return {
    host,
    status,
    ctrl,
    holdCtrl,
    /** Sends characters as if they were typed. */
    input: (text: string) => term.current?.input(text, true),
    paste: (text: string) => term.current?.paste(text),
    arrow: (letter: string) =>
      term.current?.input("\x1b" + (term.current.modes.applicationCursorKeysMode ? "O" : "[") + letter, true),
  };
}
