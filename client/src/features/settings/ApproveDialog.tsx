import { useState } from "react";
import type { ApproveRequest, PendingDevice } from "../../../../shared/types";
import { Modal } from "../../components/Modal";
import { api, message } from "../../lib/api";
import { toast } from "../../lib/feedback";
import { originOf, warningOf } from "./pending";

/** Asks for the code on the other device, so that nobody approves one that only has the right name. */
export function ApproveDialog({ device, close }: { device: PendingDevice; close: () => void }) {
  const [code, setCode] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  async function approve() {
    setBusy(true);
    try {
      await api("trust/approve", { id: device.id, code } satisfies ApproveRequest);
      toast(device.name + " can use Fleet now");
      close();
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  }
  return (
    <Modal title={`Approve ${device.name}?`} close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void approve();
        }}
      >
        <small>{originOf(device).join(" · ")}</small>
        {device.warning && <p className="warn">{warningOf(device)}</p>}
        <p>
          Enter the code that this device shows. It can then control your Macs and open a shell, like all
          trusted devices.
        </p>
        <input
          className="pairing-code"
          aria-label="Pairing code"
          placeholder="ABC-234"
          autoComplete="off"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          maxLength={7}
          value={code}
          onChange={(e) => setCode(e.target.value.toUpperCase())}
        />
        {error && (
          <p className="warn" role="alert">
            {error}
          </p>
        )}
        <div className="row">
          <button type="button" onClick={close}>
            Cancel
          </button>
          <button className="primary" disabled={busy || code.replace(/[^0-9A-Z]/g, "").length < 6}>
            Approve
          </button>
        </div>
      </form>
    </Modal>
  );
}
