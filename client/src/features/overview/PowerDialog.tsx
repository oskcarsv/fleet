import type { FleetDevice, PowerAction } from "../../../../shared/types";
import { Modal } from "../../components/Modal";

const effects: Record<PowerAction, string> = {
  lock: "Lock the screen and require sign-in.",
  sleep: "Put this Mac to sleep and interrupt remote access.",
  restart: "Restart this Mac. Unsaved work may be lost.",
  wake: "Send a network wake request.",
};

interface Props {
  device: FleetDevice;
  action: PowerAction;
  close: () => void;
  confirm: () => void;
}

export function PowerDialog({ device, action, close, confirm }: Props) {
  return (
    <Modal title={action[0].toUpperCase() + action.slice(1) + " " + device.name + "?"} close={close}>
      <p>{effects[action]}</p>
      {device.isHost && (action === "sleep" || action === "restart") && (
        <p className="warn">Fleet will be offline until this host is back online.</p>
      )}
      <div className="row">
        <button onClick={close}>Cancel</button>
        <button className="primary" disabled={!device.online && action !== "wake"} onClick={confirm}>
          Confirm {action}
        </button>
      </div>
    </Modal>
  );
}
