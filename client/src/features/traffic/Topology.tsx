import type { DeviceTraffic } from "../../../../shared/types";
import { Hardware } from "../../components/Hardware";
import { throughput } from "./throughput";

// Positions in the map's 320 × 200 coordinate system, with gaps for the drawings and labels.
const center = { x: 160, y: 121 };
const positions = [
  { x: 54, y: 148, link: "M132 121 Q95 121 78 135" },
  { x: 266, y: 148, link: "M188 121 Q225 121 242 135" },
  { x: 160, y: 24, link: "M160 101 Q149 82 160 63", offlineLink: "M160 101 Q149 91 160 81" },
];

/** The host in the middle, a line to each device, and a dot where data moves. */
export function Topology({ devices }: { devices: DeviceTraffic[] }) {
  const host = devices.find((d) => d.isHost);
  if (!host) return null;
  const peers = devices.filter((d) => !d.isHost);
  const label = devices
    .map((d) => `${d.name}${d.isHost ? " (host)" : ""} ${d.online ? "online" : "offline"}`)
    .join(", ");
  return (
    <div className="traffic-map" role="img" aria-label={label}>
      <svg viewBox="0 0 320 200" preserveAspectRatio="none" aria-hidden="true">
        {peers.map((d, i) => {
          const { link, offlineLink } = positions[i];
          const path = d.online ? link : (offlineLink ?? link);
          return (
            <g key={d.id} opacity={d.online ? 1 : 0.45}>
              <path d={path} strokeDasharray={d.online ? undefined : "3 4"} />
              <circle
                r="2"
                style={{ offsetPath: `path("${path}")` }}
                className={d.online && (throughput(d) ?? 0) > 0 ? "flowing" : undefined}
              />
            </g>
          );
        })}
      </svg>
      {[...peers, host].map((d, i) => {
        const { x, y } = d.isHost ? center : positions[i];
        return (
          <div key={d.id} className="traffic-node" style={{ left: (x / 320) * 100 + "%", top: y }}>
            <Hardware device={d} />
            {d.name}
            {!d.online && <small>Offline</small>}
          </div>
        );
      })}
    </div>
  );
}
