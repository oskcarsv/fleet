import { Hardware } from "../../components/Hardware";
import type { MacId } from "../../lib/devices";

interface Props {
  device: MacId;
  touch: boolean;
  /** "Ready", "Connecting", "Disconnected", or the reason of a failure. */
  status: string;
  connecting: boolean;
  /** This page still knows the sign-in. */
  remembered: boolean;
  connect: () => void;
  cancel: () => void;
  forget: () => void;
}

export function ConnectPanel({
  device,
  touch,
  status,
  connecting,
  remembered,
  connect,
  cancel,
  forget,
}: Props) {
  return (
    <section className="panel connect">
      <Hardware device={{ id: device, online: false }} />
      <h2>Screen Sharing</h2>
      <span className="badge" role="status">
        {connecting ? "Connecting" : "Disconnected"}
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
        {touch && "Fleet opens in Watch only, so tap Take control first. "}If locked,{" "}
        {touch ? "tap the Mac’s password field and open Keyboard" : "click the Mac’s password field"}. Type
        your password, then press Enter ↵. Each key goes straight to the Mac.
      </p>
      <button className="primary" onClick={connecting ? cancel : connect}>
        {connecting ? "Cancel" : status === "Ready" ? "Connect" : "Reconnect"}
      </button>
      {!connecting && remembered && <button onClick={forget}>Forget sign-in</button>}
    </section>
  );
}
