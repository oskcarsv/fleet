import { useState } from "react";
import type { DeviceId } from "../../../../shared/types";
import { Loading } from "../../components/Loading";
import { Segment } from "../../components/Segment";
import type { Fleet } from "../../hooks/useFleet";
import { Activity } from "../activity/Activity";
import { Services } from "../services/Services";
import { Traffic } from "../traffic/Traffic";
import { DeviceCard } from "./DeviceCard";

const views = ["Devices", "Activity"];

export function Overview({
  devices,
  stats,
  errors,
  traffic,
  selected,
}: Pick<Fleet, "devices" | "stats" | "errors" | "traffic"> & { selected: DeviceId }) {
  const [view, setView] = useState(() =>
    localStorage.fleetOverview === "Activity" ? "Activity" : "Devices",
  );
  const host = devices?.find((d) => d.isHost);
  // The selected device comes first.
  const ordered =
    devices && [...devices].sort((a, b) => Number(b.id === selected) - Number(a.id === selected));
  return (
    <>
      <header className="overview-header">
        <small>
          {devices && `${devices.filter((d) => d.online).length} of ${devices.length} online · Tailscale`}
        </small>
        <Segment
          label="View"
          items={views}
          value={view}
          choose={(v) => {
            setView(v);
            localStorage.fleetOverview = v;
          }}
        />
      </header>
      {view === "Activity" ? (
        <Activity devices={devices} stats={stats} errors={errors} traffic={traffic} />
      ) : (
        <>
          <section className="devices">
            {ordered
              ? [0, 1].map((column) => (
                  <div className="stack" key={column}>
                    {ordered.map(
                      (d, index) =>
                        index % 2 === column && (
                          <DeviceCard
                            key={d.id}
                            device={d}
                            order={index}
                            selected={d.id === selected}
                            telemetry={stats[d.id]}
                            error={errors[d.id]}
                          />
                        ),
                    )}
                  </div>
                ))
              : [1, 2, 3, 4].map((i) => <Loading key={i} />)}
          </section>
          <Traffic traffic={traffic} />
          <Services host={host?.name} selected={!host || host.id === selected} />
        </>
      )}
    </>
  );
}
