import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import type { DeviceId, TerminalClientMessage, TerminalServerMessage } from "../../../shared/types";
import { ws } from "../lib/api";
import { toast } from "../lib/feedback";
import { byteSize, parts } from "../lib/text";

function palette(dark: boolean) {
  return dark
    ? { background: "#131316", foreground: "#fafafa", cursor: "#fafafa" }
    : { background: "#ffffff", foreground: "#18181b", cursor: "#18181b" };
}

/** What Ctrl does to a character, for the on-screen Ctrl key. */
const withCtrl = (data: string) =>
  /^[@-_`a-z ]$/.test(data) ? String.fromCharCode(data.toUpperCase().charCodeAt(0) & 31) : data;

/** The server closes the connection on larger messages, and when too much input waits. */
const PART_LENGTH = 32 * 1024;
const MAX_INPUT_BYTES = 4 * 1024 * 1024;

/** The user has gone on to the remote screen, a dialog or a field, or full screen covers the terminal. */
const focusTaken = () =>
  !!document.querySelector(".remote.full, dialog[open]") ||
  !!document.activeElement?.closest(".remote, input, textarea, select");

export interface Connection {
  /** An empty name is a plain shell. */
  session: string;
  /** The session must not exist yet, so that nobody else's is attached by accident. */
  create?: boolean;
}

interface Options {
  device: DeviceId;
  dark: boolean;
  folder?: string;
  /** A new object opens a new shell. */
  connection: Connection;
}

/** Runs xterm.js in the host element, connected to a shell on the Mac. */
export function useTerminal({ device, dark, folder, connection }: Options) {
  const host = useRef<HTMLDivElement>(null),
    term = useRef<Terminal | null>(null),
    sticky = useRef(false);
  const [status, setStatus] = useState(""),
    [ctrl, setCtrl] = useState(false),
    [begun, setBegun] = useState(false);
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
      if (connection.session) {
        query.set("session", connection.session);
        if (connection.create) query.set("create", "1");
      } else if (folder) query.set("folder", folder);
      const socket = new WebSocket(ws("terminal?" + query));
      socket.binaryType = "arraybuffer";
      const send = (m: TerminalClientMessage) => {
        if (socket.readyState === 1) socket.send(JSON.stringify(m));
      };
      const resize = () => send({ type: "resize", cols: t.cols, rows: t.rows });
      t.onResize(resize);
      // tmux switches to the alternate screen once the session is there. The connection alone says
      // nothing: SSH may still fail, or the name of a new session may be taken.
      t.buffer.onBufferChange((buffer) => buffer.type === "alternate" && setBegun(true));
      t.onData((data) => {
        if (sticky.current) {
          holdCtrl(false);
          data = withCtrl(data);
        }
        if (byteSize(data) > MAX_INPUT_BYTES) {
          toast("This is over 4 MB, too much to paste. Send it as a file.");
          return;
        }
        for (const part of parts(data, PART_LENGTH)) send({ type: "input", data: part });
      });
      const observer = new ResizeObserver(() => fit.fit());
      observer.observe(host.current!);
      setStatus("Connecting");
      setBegun(false);
      holdCtrl(false);
      let ended = false;
      socket.onopen = () => {
        setStatus("Connected");
        resize();
        if (!focusTaken()) t.focus();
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
    /** The tmux session was there. */
    begun,
    ctrl,
    holdCtrl,
    /** Sends characters as if they were typed. */
    input: (text: string) => term.current?.input(text, true),
    paste: (text: string) => term.current?.paste(text),
    arrow: (letter: string) =>
      term.current?.input("\x1b" + (term.current.modes.applicationCursorKeysMode ? "O" : "[") + letter, true),
  };
}
