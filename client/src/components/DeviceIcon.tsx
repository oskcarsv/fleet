import { Laptop, Monitor, MonitorSmartphone, Smartphone, Tablet } from "lucide-react";
import { deviceKind, type DeviceKind } from "../lib/devices";

function MacMini() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
      <rect x="3" y="7.5" width="18" height="9" rx="2.5" />
      <path d="M7 19h10M7 12.8h2M12 12.8h2M17.5 12.8h.01" />
    </svg>
  );
}

const icons: Record<DeviceKind, typeof Laptop | typeof MacMini> = {
  mini: MacMini,
  laptop: Laptop,
  tablet: Tablet,
  phone: Smartphone,
  computer: Monitor,
  unknown: MonitorSmartphone,
};

/** A line icon for the kind of device, with a dot that tells whether it is online. */
export function DeviceIcon({
  device,
}: {
  device: { id: string; name: string; os?: string; online?: boolean };
}) {
  const Icon = icons[deviceKind(device)];
  return (
    <span className="device-icon" aria-hidden="true">
      <Icon />
      {device.online !== undefined && <i className={device.online ? "on" : ""} />}
    </span>
  );
}
