import { useState } from "react";
import type { DeviceId, MacClipboard as Reading, MacClipboardRequest } from "../../../../shared/types";
import { CopyButton } from "../../components/CopyButton";
import { Modal } from "../../components/Modal";
import { api, message } from "../../lib/api";
import { copyLater } from "../../lib/clipboard";

/** Moves text once per tap. The text stays in this dialog only, and only when it must be shown. */
export function MacClipboard({
  device,
  name,
  control,
  syncing,
  close,
}: {
  device: DeviceId;
  name: string;
  control: boolean;
  syncing: boolean;
  close: () => void;
}) {
  const [busy, setBusy] = useState(false),
    [status, setStatus] = useState(""),
    [conceal, setConceal] = useState(false),
    [skip, setSkip] = useState(true),
    [typed, setTyped] = useState<string>(),
    [received, setReceived] = useState<string>();
  async function attempt(work: () => Promise<string>) {
    setBusy(true);
    setStatus("");
    setReceived(undefined);
    try {
      setStatus(await work());
    } catch (e) {
      setStatus(message(e));
    } finally {
      setBusy(false);
    }
  }
  const send = () =>
    attempt(async () => {
      let text = typed;
      if (text === undefined) {
        try {
          text = await navigator.clipboard.readText();
        } catch {
          setTyped("");
          return "This browser did not give access to the clipboard. Paste the text below instead.";
        }
      }
      if (!text) return "There is no text to send.";
      await api("mac-clipboard", {
        deviceId: device,
        text,
        concealed: conceal,
      } satisfies MacClipboardRequest);
      setTyped(undefined);
      return "Sent to " + name + ".";
    });
  const get = () =>
    attempt(async () => {
      let reading: Reading | undefined, failure: unknown;
      const text = api<Reading>("mac-clipboard?device=" + device + (skip ? "" : "&concealed=1")).then(
        (value) => {
          reading = value;
          if (!value.text) throw Error("empty");
          return value.text;
        },
        (e) => {
          failure = e;
          throw e;
        },
      );
      try {
        await copyLater(text);
        return "Copied from " + name + ".";
      } catch {
        await text.catch(() => {});
        if (failure) throw failure;
        if (reading?.concealed && !reading.text) return "Not sent: the Mac’s clipboard is marked as private.";
        if (!reading?.text) return "There is no text on the Mac’s clipboard.";
        setReceived(reading.text);
        return "Received. Tap Copy to put it on this device.";
      }
    });
  return (
    <Modal sheet title={"Clipboard · " + name} close={close}>
      <div className="transfer">
        <section>
          {typed !== undefined && (
            <textarea
              aria-label="Text to send"
              autoComplete="off"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
            />
          )}
          <button className="primary" disabled={busy || !control} onClick={send}>
            Send to Mac
          </button>
          <label>
            <input type="checkbox" checked={conceal} onChange={(e) => setConceal(e.target.checked)} />
            Mark as private
          </label>
          <small>
            {control
              ? "Private text is skipped by Fleet’s sync and by clipboard managers that respect the mark."
              : "Take control first to send."}
          </small>
        </section>
        <section>
          <button className="secondary" disabled={busy} onClick={get}>
            Get from Mac
          </button>
          <label>
            <input type="checkbox" checked={skip} onChange={(e) => setSkip(e.target.checked)} />
            Skip private items
          </label>
          <small>Leaves out what password managers mark as private. Not every app does.</small>
        </section>
      </div>
      <p role="status">{status}</p>
      {received !== undefined && <CopyButton label="Copy" value={received} />}
      <small>
        Nothing leaves this device until you tap. It cannot tell Fleet what is private, so check before you
        send. Fleet keeps no copy
        {syncing
          ? ", but Mac sync is on: text not marked as private also reaches the shared clipboard."
          : "."}
      </small>
    </Modal>
  );
}
