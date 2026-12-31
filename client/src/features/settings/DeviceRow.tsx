import type { ReactNode } from "react";
import { DeviceIcon } from "../../components/DeviceIcon";

interface Props {
  device: { id: string; name: string; os: string; online?: boolean };
  /** Empty ones are left out. */
  details: (string | false)[];
  warning?: string | null;
  /** Buttons. */
  children?: ReactNode;
}

export function DeviceRow({ device, details, warning, children }: Props) {
  return (
    <div className="compact-row trust-row">
      <DeviceIcon device={device} />
      <div className="grow">
        <strong>{device.name}</strong>
        <small>{details.filter(Boolean).join(" · ")}</small>
        {warning && <small className="warn">{warning}</small>}
      </div>
      {children}
    </div>
  );
}
