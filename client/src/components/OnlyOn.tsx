import type { ReactNode } from "react";
import type { DeviceId } from "../../../shared/types";
import { deviceNames } from "../lib/devices";

interface Props {
  /** Why the selected device shows nothing here. */
  children: ReactNode;
  devices: DeviceId[];
  choose: (device: DeviceId) => void;
}

/** Stands in for a section that the selected device does not have. */
export function OnlyOn({ children, devices, choose }: Props) {
  return (
    <section className="panel only-on">
      <p>{children}</p>
      <div className="row">
        {devices.map((id) => (
          <button className="secondary" key={id} onClick={() => choose(id)}>
            Switch to {deviceNames[id]}
          </button>
        ))}
      </div>
    </section>
  );
}
