import { Loading } from "../../components/Loading";
import type { Fleet } from "../../hooks/useFleet";
import { Services } from "../services/Services";
import { Traffic } from "../traffic/Traffic";
import { DeviceCard } from "./DeviceCard";

export function Overview({
  devices,
  stats,
  errors,
  traffic,
}: Pick<Fleet, "devices" | "stats" | "errors" | "traffic">) {
  return (
    <>
      {devices && (
        <small>
          {devices.filter((d) => d.online).length} of {devices.length} online · Tailscale
        </small>
      )}
      <section className="devices">
        {devices
          ? [0, 1].map((column) => (
              <div className="stack" key={column}>
                {devices
                  .filter((_, index) => index % 2 === column)
                  .map((d) => (
                    <DeviceCard key={d.id} device={d} telemetry={stats[d.id]} error={errors[d.id]} />
                  ))}
              </div>
            ))
          : [1, 2, 3, 4].map((i) => <Loading key={i} />)}
      </section>
      <Traffic traffic={traffic} />
      <Services host={devices?.find((device) => device.isHost)?.name} />
    </>
  );
}
