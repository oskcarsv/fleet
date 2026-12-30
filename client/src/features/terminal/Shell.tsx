import "@xterm/xterm/css/xterm.css";
import { useTerminal } from "../../hooks/useTerminal";
import type { MacId } from "../../lib/devices";
import { ask } from "../../lib/feedback";
import { KeyBar } from "./KeyBar";

interface Props {
  device: MacId;
  dark: boolean;
  folder?: string;
  connection: { session: string };
  reconnect: () => void;
  leave: () => void;
}

export function Shell({ device, dark, folder, connection, reconnect, leave }: Props) {
  const terminal = useTerminal({ device, dark, folder, connection });
  const { status } = terminal;
  async function paste() {
    let text;
    try {
      text = await navigator.clipboard.readText();
    } catch {
      text = await ask("Paste text here", "Paste", "");
    }
    if (text) terminal.paste(text);
  }
  return (
    <>
      <header className="shell-header">
        <small role="status">
          {folder ? (
            <span className="folder-name" title={folder}>
              {folder.split("/").filter(Boolean).at(-1) || "/"}
            </span>
          ) : connection.session ? (
            `Session ${connection.session} · `
          ) : (
            "Terminal · "
          )}
          {status}
        </small>
        {status && status !== "Connected" && status !== "Connecting" && (
          <button onClick={reconnect}>Reconnect</button>
        )}
        <button onClick={leave}>
          {connection.session && status === "Connected" ? "Leave running" : "Close"}
        </button>
      </header>
      <div className="terminal" ref={terminal.host} />
      <KeyBar
        tmux={!!connection.session}
        ctrl={terminal.ctrl}
        toggleCtrl={() => terminal.holdCtrl(!terminal.ctrl)}
        input={terminal.input}
        arrow={terminal.arrow}
        paste={paste}
      />
    </>
  );
}
