import type { DeviceId, FleetDevice } from "../../../shared/types";
import { deviceNames, isMac } from "../lib/devices";
import { DeviceIcon } from "./DeviceIcon";
import { Menu } from "./Menu";

interface Props {
  /** Absent until the server answers. */
  devices?: FleetDevice[];
  selected: DeviceId;
  choose: (device: DeviceId) => void;
}

/** Selects the device that every section works with. */
export function DeviceMenu({ devices, selected, choose }: Props) {
  const known: (Pick<FleetDevice, "id" | "name"> & Partial<FleetDevice>)[] =
    devices ?? (Object.keys(deviceNames) as DeviceId[]).map((id) => ({ id, name: deviceNames[id] }));
  const current = known.find((d) => d.id === selected) ?? { id: selected, name: deviceNames[selected] };
  const state = (d: Partial<FleetDevice>) => (d.online === undefined ? "" : d.online ? "Online" : "Offline");
  return (
    <Menu
      className="device-menu"
      label={["Device: " + current.name, state(current)].filter(Boolean).join(", ")}
      value={selected}
      choose={(id) => choose(id as DeviceId)}
      items={Object.fromEntries(
        [...known]
          .sort((a, b) => Number(isMac(b.id)) - Number(isMac(a.id)))
          .map((d) => [
            d.id,
            <span key={d.id}>
              <DeviceIcon device={d} />
              {d.name}
              {state(d) && <small> {state(d)}</small>}
            </span>,
          ]),
      )}
    >
      <DeviceIcon device={current} />
      <span className="ellipsis">{current.name}</span>
    </Menu>
  );
}
