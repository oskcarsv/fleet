import type { FleetDevice, PowerAction } from "../../../../shared/types";
import { ConfirmDialog } from "../../components/ConfirmDialog";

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
    <ConfirmDialog
      title={action[0].toUpperCase() + action.slice(1) + " " + device.name + "?"}
      action={"Confirm " + action}
      disabled={!device.online && action !== "wake"}
      close={close}
      confirm={confirm}
    >
      <p>{effects[action]}</p>
      {device.isHost && (action === "sleep" || action === "restart") && (
        <p className="warn">Fleet will be offline until this host is back online.</p>
      )}
    </ConfirmDialog>
  );
}
