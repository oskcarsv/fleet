import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import type { WebSocket } from "ws";
import type { LiveData } from "../server/collectors/live-data.ts";
import type { FleetDevice, ServerEvent, SystemTelemetry } from "../shared/types.ts";

const base = await mkdtemp(join(tmpdir(), "fleet-live-"));
process.env.FLEET_CONFIG = join(base, "config.json");
const { EventHub } = await import("../server/services/event-hub.ts");
const { Network } = await import("../server/tailscale/network.ts");
after(() => rm(base, { recursive: true, force: true }));

const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

describe("latency", () => {
  /** A fleet of which only the MacBook Air matters. */
  class FakeNetwork extends Network {
    online = true;
    answers: ((latency: number | null) => void)[] = [];
    override async status() {
      const node = { OS: "macOS", LastSeen: "2026-01-01T00:00:00Z" };
      return {
        BackendState: "Running",
        Self: { ...node, DNSName: "mac-mini.tailnet.ts.net.", TailscaleIPs: ["100.64.0.1"], Online: true },
        Peer: {
          air: {
            ...{ ...node, DNSName: "macbook-air.tailnet.ts.net.", TailscaleIPs: ["100.64.0.2"] },
            Online: this.online,
          },
        },
      };
    }
    protected override measure() {
      return new Promise<number | null>((resolve) => this.answers.push(resolve));
    }
    get latency() {
      return this.devices.find((d) => d.id === "macbook-air")!.latencyMs;
    }
    async setOnline(online: boolean) {
      this.online = online;
      await this.refresh(true);
    }
  }

  test("is measured once at a time", async () => {
    const network = new FakeNetwork();
    await network.refresh();
    const both = [network.ping("macbook-air"), network.ping("macbook-air")];
    await settle();
    assert.equal(network.answers.length, 1);
    network.answers[0]!(12);
    assert.deepEqual(await Promise.all(both), [12, 12]);
    assert.equal(network.latency, 12);
  });

  test("ends with the connection that it was measured on", async () => {
    const network = new FakeNetwork();
    await network.refresh();
    const first = network.ping("macbook-air");
    await settle();
    network.answers[0]!(12);
    await first;
    await network.setOnline(false);
    await network.setOnline(true);
    assert.equal(network.latency, null);
    // An answer that arrives after the device has gone does not count either.
    const late = network.ping("macbook-air");
    await settle();
    await network.setOnline(false);
    network.answers[1]!(15);
    await late;
    await network.setOnline(true);
    assert.equal(network.latency, null);
  });
});

describe("addresses that may connect", () => {
  class FakeNetwork extends Network {
    peers: Record<string, object> = {};
    answers = true;
    override async status() {
      if (!this.answers) return null;
      const Self = { DNSName: "mac-mini.tailnet.ts.net.", TailscaleIPs: ["100.64.0.1", "fd7a:115c:a1e0::1"] };
      return { BackendState: "Running", MagicDNSSuffix: "tailnet.ts.net", Self, Peer: this.peers };
    }
  }
  const phone = { DNSName: "iphone.tailnet.ts.net.", TailscaleIPs: ["100.64.0.9", "fd7a:115c:a1e0::9"] };

  test("stay valid while Tailscale does not answer", async () => {
    const network = new FakeNetwork();
    network.peers = { phone };
    await network.refresh();
    network.answers = false;
    await network.refresh(true);
    assert.deepEqual(network.selfIps, ["100.64.0.1", "fd7a:115c:a1e0::1"]);
    assert.equal(network.selfDnsName, "mac-mini.tailnet.ts.net");
    assert.equal(await network.admits("100.64.0.9"), true);
    assert.equal(network.deviceForIp("FD7A:115C:A1E0::9")?.id, "iphone");
    assert.equal(network.deviceForIp("fd7a:115c:a1e0::1")?.id, "mac-mini");
  });

  test("belong to the four devices, also to one that has just joined", async (t) => {
    const refusals = t.mock.method(console, "error", () => {});
    const network = new FakeNetwork();
    assert.equal(await network.admits("127.0.0.1"), true);
    network.peers = { phone, server: { DNSName: "server.tailnet.ts.net.", TailscaleIPs: ["100.64.0.50"] } };
    assert.equal(await network.admits("::ffff:100.64.0.9"), true);
    for (let i = 0; i < 2; i++) assert.equal(await network.admits("100.64.0.50"), false);
    assert.equal(network.deviceForIp("100.64.0.50"), null);
    assert.equal(refusals.mock.callCount(), 1);
  });
});

describe("telemetry for new viewers", () => {
  const mac = { id: "macbook-air", online: true, isHost: false, supportsTelemetry: true } as FleetDevice;
  class Viewer extends EventEmitter {
    readyState = 1;
    OPEN = 1;
    bufferedAmount = 0;
    events: ServerEvent[] = [];
    send = (text: string) => void this.events.push(JSON.parse(text));
    terminate() {}
    get telemetry() {
      return this.events.filter((event) => event.type === "telemetry").length;
    }
  }
  /** A hub whose Mac answers when read() is called. */
  function start() {
    const device = { ...mac };
    let read = () => {};
    const scans: string[] = [];
    const network = { devices: [device], refresh: async () => [device] };
    const live = {
      agents: {
        sessions: [],
        sample: async () => (scans.push("full"), []),
        track: async () => void scans.push("ps"),
      },
      traffic: async () => ({}),
      t3: async () => ({}),
      telemetry: () =>
        new Promise<SystemTelemetry>(
          (resolve) => (read = () => resolve({ deviceId: device.id } as SystemTelemetry)),
        ),
    };
    const hub = new EventHub(
      network as unknown as InstanceType<typeof Network>,
      live as unknown as LiveData,
      {
        read: async () => "",
        write: async () => {},
        inspect: async () => ({ change: "", concealed: false }),
      },
    );
    const connect = () => {
      const viewer = new Viewer();
      hub.connect(viewer as unknown as WebSocket, "iPhone");
      return viewer;
    };
    return { hub, scans, device, connect, read: () => read() };
  }

  test("is repeated only while it is recent", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: Date.UTC(2026, 0, 1) });
    const { connect, read } = start();
    const first = connect();
    await settle();
    read();
    await settle();
    assert.equal(first.telemetry, 1);
    assert.equal(connect().telemetry, 1);
    t.mock.timers.setTime(Date.UTC(2026, 0, 1, 1));
    assert.equal(connect().telemetry, 0);
  });

  test("comes with a full look at the agents, which nobody needs otherwise", async (t) => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    const { hub, scans, connect } = start();
    hub.start();
    t.after(() => hub.stop());
    await settle();
    t.mock.timers.tick(60_000);
    await settle();
    assert.ok(scans.length >= 2 && scans.every((scan) => scan === "ps"), String(scans));
    scans.length = 0;
    const viewer = connect();
    // The old list would be shown as the current one.
    assert.ok(!viewer.events.some((event) => event.type === "agents"));
    await settle();
    assert.ok(viewer.events.some((event) => event.type === "agents"));
    t.mock.timers.tick(10_000);
    await settle();
    assert.deepEqual(scans, ["full", "full"]);
  });

  test("is dropped when the Mac went offline during the reading", async () => {
    const { device, connect, read } = start();
    const viewer = connect();
    await settle();
    device.online = false;
    read();
    await settle();
    assert.equal(viewer.telemetry, 0);
  });
});
