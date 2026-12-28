import { Services } from "./Services";
import { useState } from "react";
import { Power, Monitor, SquareTerminal, Activity } from "lucide-react";
import { Hardware } from "./Hardware";
import { Menu } from "./ui";
import type {
  FleetDevice,
  SystemTelemetry,
  PowerAction,
  PowerRequest,
  PowerResponse,
  PingResponse,
} from "../../shared/types";
import { api, message, CopyButton, Loading, Modal, duration, size, type Fleet } from "./common";
const actions = {
  lock: "Lock the screen and require sign-in.",
  sleep: "Put this Mac to sleep and interrupt remote access.",
  restart: "Restart this Mac. Unsaved work may be lost.",
  wake: "Send a network wake request.",
};
function Metrics({ t }: { t: SystemTelemetry }) {
  const [processes, setProcesses] = useState(false);
  const [sort, setSort] = useState<"cpuPercent" | "memPercent">("cpuPercent");
  return (
    <>
      <div className="metrics">
        {(
          [
            ["CPU", t.cpuPercent.toFixed(1) + "%", t.cpuPercent],
            [
              "Memory",
              size(t.memoryUsedBytes) + " / " + size(t.memoryTotalBytes),
              (100 * t.memoryUsedBytes) / t.memoryTotalBytes,
            ],
            [
              "Disk",
              size(t.diskUsedBytes) + " / " + size(t.diskTotalBytes),
              (100 * t.diskUsedBytes) / t.diskTotalBytes,
            ],
          ] as const
        ).map(([name, value, n]) => (
          <div key={name}>
            {name}
            <code>{value}</code>
            <progress
              data-level={n > 90 ? "high" : n > 80 ? "warm" : undefined}
              aria-label={name}
              max="100"
              value={n || 0}
            />
          </div>
        ))}
      </div>
      <header>
        <small title={new Date(t.collectedAt).toLocaleString()}>
          Up {duration(t.uptimeSeconds)}{" "}
          {t.batteryPercent != null && (
            <span className="battery">
              {t.batteryPercent}% {t.batteryCharging ? "charging" : ""}
            </span>
          )}
        </small>
        <button className="processes" onClick={() => setProcesses(true)}>
          Top processes ›
        </button>
        {processes && (
          <Modal sheet title="Top processes" close={() => setProcesses(false)}>
            <table>
              <thead>
                <tr>
                  <th>Process</th>
                  {(["cpuPercent", "memPercent"] as const).map((s, i) => (
                    <th key={s}>
                      <button aria-pressed={sort === s} onClick={() => setSort(s)}>
                        {i ? "RAM" : "CPU"} ↓
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {[...t.topProcesses]
                  .sort((a, b) => b[sort] - a[sort])
                  .map((p) => (
                    <tr key={p.pid}>
                      <td>{p.name}</td>
                      <td>{p.cpuPercent}%</td>
                      <td>{p.memPercent}%</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </Modal>
        )}
      </header>
    </>
  );
}
function Card({ d, t, error }: { d: FleetDevice; t?: SystemTelemetry; error?: string }) {
  const [action, setAction] = useState<PowerAction>(),
    [msg, setMsg] = useState(""),
    [busy, setBusy] = useState(false),
    [ping, setPing] = useState<number | null>();
  async function run(a?: PowerAction) {
    setAction(undefined);
    setBusy(true);
    setMsg("");
    try {
      if (a)
        setMsg(
          (
            await api<PowerResponse>("power", {
              deviceId: d.id,
              action: a,
              confirm: true,
            } satisfies PowerRequest)
          ).message,
        );
      else {
        setPing(undefined);
        const r = await api<PingResponse>("devices/" + d.id + "/ping");
        setPing(r.latencyMs);
        if (r.latencyMs === null) setMsg("No ping response");
      }
    } catch (e) {
      setMsg(message(e));
    } finally {
      setBusy(false);
    }
  }
  const latency = ping === undefined ? d.latencyMs : ping;
  return (
    <article data-device={d.id} className={"panel device " + (d.online ? "online" : "offline")}>
      <header>
        <Hardware device={d} />
        <div className="grow">
          <small>
            {d.os}
            {d.isHost ? " · Host" : ""}
          </small>
          <h2>{d.name}</h2>
          <span className={"badge" + (d.online ? " good" : "")}>{d.online ? "Online" : "Offline"}</span>
        </div>
        <button className="ping" disabled={busy} onClick={() => run()}>
          <Activity />
          {latency != null ? latency + " ms" : "Ping"}
        </button>
      </header>
      <div className="addresses">
        {d.tailscaleIp ? <CopyButton show value={d.tailscaleIp} /> : <small>IP unavailable</small>}
        {d.dnsName ? <CopyButton show value={d.dnsName} /> : <small>DNS unavailable</small>}
      </div>
      {!d.online && (
        <small>Last seen {d.lastSeen ? new Date(d.lastSeen).toLocaleString() : "unknown"}</small>
      )}
      {d.supportsTelemetry &&
        d.online &&
        (error ? <p role="status">{error}</p> : t ? <Metrics t={t} /> : <Loading />)}
      {["mac-mini", "macbook-air"].includes(d.id) && (
        <>
          <div className="row actions">
            {d.online && d.supportsVnc && (
              <a href={"#screen/" + d.id}>
                <Monitor />
                Screen
              </a>
            )}
            {d.online && d.supportsTerminal && (
              <a href={"#terminal/" + d.id}>
                <SquareTerminal />
                Terminal
              </a>
            )}
            <Menu
              label={"Power actions for " + d.name}
              disabled={busy}
              choose={(v) => setAction(v as PowerAction)}
              items={
                d.online
                  ? { lock: "Lock screen", sleep: "Sleep", restart: "Restart", wake: "Wake" }
                  : { wake: "Wake" }
              }
            >
              <Power />
              {d.online ? "Power" : "Wake"}
            </Menu>
          </div>
        </>
      )}
      {msg && <p role="status">{msg}</p>}
      {action && (
        <Modal
          title={action[0].toUpperCase() + action.slice(1) + " " + d.name + "?"}
          close={() => setAction(undefined)}
        >
          <p>{actions[action]}</p>
          {d.isHost && ["sleep", "restart"].includes(action) && (
            <p className="warn">Fleet will be offline until this host is back online.</p>
          )}
          <div className="row">
            <button onClick={() => setAction(undefined)}>Cancel</button>
            <button
              className="primary"
              disabled={!d.online && action !== "wake"}
              onClick={() => run(action)}
            >
              Confirm {action}
            </button>
          </div>
        </Modal>
      )}
    </article>
  );
}
export function Overview({ devices, stats, errors }: Fleet) {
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
                    <Card key={d.id} d={d} t={stats[d.id]} error={errors[d.id]} />
                  ))}
              </div>
            ))
          : [1, 2, 3, 4].map((i) => <Loading key={i} />)}
      </section>
      <Services host={devices?.find((device) => device.isHost)?.name} />
    </>
  );
}
