import { ask } from "./ui";
import { useEffect, useRef, useState } from "react";
import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import "@xterm/xterm/css/xterm.css";
import { api, message, ws, Loading, type Target } from "./common";
import type { TerminalClientMessage, TerminalServerMessage, TmuxSession } from "../../shared/types";
const valid = /^[A-Za-z0-9_-]{1,64}$/;
function palette(dark: boolean) {
  return dark
    ? { background: "#131316", foreground: "#fafafa", cursor: "#fafafa" }
    : { background: "#ffffff", foreground: "#18181b", cursor: "#18181b" };
}
export default function Console({
  device,
  dark,
  folder,
  clearFolder,
}: Target & { folder?: string; clearFolder: () => void }) {
  const [sessions, setSessions] = useState<TmuxSession[]>(),
    [name, setName] = useState(""),
    [error, setError] = useState(""),
    [refresh, setRefresh] = useState(0);
  const [connection, setConnection] = useState<{ session: string } | undefined>(
      folder ? { session: "" } : undefined,
    ),
    [status, setStatus] = useState(""),
    [ctrl, setCtrl] = useState(false);
  const host = useRef<HTMLDivElement>(null),
    term = useRef<Terminal | null>(null),
    sticky = useRef(false);
  function control(v: boolean) {
    sticky.current = v;
    setCtrl(v);
  }
  useEffect(() => {
    if (connection) return;
    let active = true;
    setSessions(undefined);
    setError("");
    api<TmuxSession[]>("tmux?device=" + device)
      .then((s) => {
        if (active) setSessions(s);
      })
      .catch((e) => {
        if (active) setError(message(e));
      });
    return () => {
      active = false;
    };
  }, [device, refresh, connection]);
  useEffect(() => {
    if (!connection) return;
    // Let a StrictMode cleanup cancel the first mount before opening a PTY.
    let dispose: (() => void) | undefined;
    const timer = window.setTimeout(() => {
      dispose = openTerminal();
    }, 0);
    return () => {
      clearTimeout(timer);
      dispose?.();
    };
    function openTerminal() {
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
      const q = new URLSearchParams({ device, cols: String(t.cols), rows: String(t.rows) });
      if (connection?.session) q.set("session", connection.session);
      else if (folder) q.set("folder", folder);
      const socket = new WebSocket(ws("terminal?" + q));
      socket.binaryType = "arraybuffer";
      const send = (m: TerminalClientMessage) => {
        if (socket.readyState === 1) socket.send(JSON.stringify(m));
      };
      const resize = () => send({ type: "resize", cols: t.cols, rows: t.rows });
      t.onResize(resize);
      t.onData((data) => {
        if (sticky.current) {
          control(false);
          if (/^[@-_`a-z ]$/.test(data))
            data = String.fromCharCode(data.toUpperCase().charCodeAt(0) & 31);
        }
        send({ type: "input", data });
      });
      const observer = new ResizeObserver(() => fit.fit());
      observer.observe(host.current!);
      setStatus("Connecting");
      control(false);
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
  }, [connection, device, folder]);
  useEffect(() => {
    if (term.current) term.current.options.theme = palette(dark);
  }, [dark]);
  const start = (session = "") => setConnection({ session });
  if (!connection)
    return (
      <section className="panel picker">
        <header>
          <h2>Terminal</h2>
          <button className="secondary" onClick={() => start()}>
            Plain shell
          </button>
        </header>
        <header>
          <h3>tmux sessions</h3>
          <button onClick={() => setRefresh((v) => v + 1)}>Refresh</button>
        </header>
        {error ? (
          <p>{error}</p>
        ) : !sessions ? (
          <Loading />
        ) : sessions.length ? (
          sessions.map((s) => (
            <header className="item" key={s.name}>
              <div>
                {s.name}
                <small>
                  {s.windows} {s.windows === 1 ? "window" : "windows"} ·{" "}
                  {s.attached ? "Attached" : "Detached"}
                </small>
              </div>
              <button disabled={!valid.test(s.name)} onClick={() => start(s.name)}>
                Attach
              </button>
            </header>
          ))
        ) : (
          <p>No sessions running.</p>
        )}
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            if (valid.test(name)) start(name);
          }}
        >
          <input
            className="grow"
            placeholder="Session name"
            aria-label="Session name"
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <button disabled={!valid.test(name)}>Create</button>
        </form>
        <small>Use 1–64 letters, digits, hyphens or underscores.</small>
      </section>
    );
  const input = (s: string) => term.current?.input(s, true);
  async function paste() {
    let text;
    try {
      text = await navigator.clipboard.readText();
    } catch {
      text = await ask("Paste text here", "Paste", "");
    }
    if (text) term.current?.paste(text);
  }
  return (
    <>
      <header className="shell-header">
        <small role="status">
          {folder ? (
            <span className="folder-name" title={folder}>
              {folder.split("/").filter(Boolean).at(-1) || "/"}
            </span>
          ) : (
            (connection.session || "Shell") + " · "
          )}
          {status}
        </small>
        {status && status !== "Connected" && status !== "Connecting" && (
          <button onClick={() => start(connection.session)}>Reconnect</button>
        )}
        <button onClick={() => (folder ? clearFolder() : setConnection(undefined))}>
          {status === "Connected" ? "Disconnect" : "Sessions"}
        </button>
      </header>
      <div className="terminal" ref={host} />
      <div
        className="bar"
        onMouseDown={(e) => e.preventDefault()}
        onPointerDown={(e) => e.preventDefault()}
      >
        <button aria-pressed={ctrl} onClick={() => control(!ctrl)}>
          Ctrl
        </button>
        {Object.entries({
          Enter: "\r",
          Delete: "\x7f",
          Esc: "\x1b",
          Tab: "\t",
          "Ctrl+C": "\x03",
          "Ctrl+D": "\x04",
        }).map(([k, v]) => (
          <button key={k} onClick={() => input(v)}>
            {k}
          </button>
        ))}
        {["←", "↓", "↑", "→"].map((k, i) => (
          <button
            key={k}
            onClick={() =>
              input("\x1b" + (term.current?.modes.applicationCursorKeysMode ? "O" : "[") + "DBAC"[i])
            }
          >
            {k}
          </button>
        ))}
        <button onClick={paste}>Paste</button>
        {Object.entries({
          "New window": "c",
          Next: "n",
          Previous: "p",
          "Split ↔": "%",
          "Split ↕": '"',
          Detach: "d",
        }).map(([k, v]) => (
          <button key={k} onClick={() => input("\x02" + v)}>
            {k}
          </button>
        ))}
      </div>
    </>
  );
}
