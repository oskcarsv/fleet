import type { TrafficState } from "../../../../shared/types";
import { Loading } from "../../components/Loading";
import { Topology } from "./Topology";
import { TrafficRow } from "./TrafficRow";

export function Traffic({ traffic }: { traffic?: TrafficState }) {
  if (!traffic) return <Loading />;
  const online = traffic.devices.filter((d) => d.online);
  const peers = online.filter((d) => !d.isHost);
  return (
    <section className="panel traffic">
      <header>
        <h2>Tailscale traffic</h2>
        {traffic.available && (
          <small>
            {online.length} of {traffic.devices.length} online
          </small>
        )}
      </header>
      {!traffic.available ? (
        <small>Tailscale is not responding.</small>
      ) : (
        <>
          <Topology devices={traffic.devices} />
          {peers.length ? (
            <>
              {peers.map((d) => (
                <TrafficRow key={d.id} device={d} />
              ))}
              <small>
                As seen by the host. Tailscale restarts these totals after a device has been idle.
              </small>
            </>
          ) : (
            <small>No other devices are online.</small>
          )}
        </>
      )}
    </section>
  );
}
