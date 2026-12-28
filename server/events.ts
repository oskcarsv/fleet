import type { WebSocket } from "ws";
import type { ClientEvent, DeviceId, ServerEvent, SystemTelemetry, T3State } from "../shared/types.ts";
import { SecurityError } from "../shared/security.ts";
import { AgentMonitor } from "./agents.ts";
import { SharedClipboard, type Pasteboard } from "./clipboard.ts";
import type { Network } from "./network.ts";
import { readT3 } from "./t3.ts";
import { collectTelemetry } from "./telemetry.ts";

const HIGH_WATER = 4 * 1024 * 1024;

export function publicMessage(error: unknown): string {
  return error instanceof SecurityError ? error.message : "Something went wrong on the server";
}

/** Collects live data and pushes it to every connected client. */
export class EventHub {
  readonly agents = new AgentMonitor();
  readonly clipboard: SharedClipboard;
  readonly #network: Network;
  readonly #clients = new Set<WebSocket>();
  readonly #telemetry = new Map<DeviceId, ServerEvent>();
  readonly #collecting = new Map<DeviceId, Promise<SystemTelemetry>>();
  #t3: Promise<T3State> | null = null;
  readonly #timers: NodeJS.Timeout[] = [];

  constructor(network: Network, pasteboard: Pasteboard) {
    this.#network = network;
    this.clipboard = new SharedClipboard(pasteboard, (clipboard) =>
      this.#broadcast({ type: "clipboard", clipboard }),
    );
  }

  start(): void {
    const every = (ms: number, task: () => Promise<unknown>) => {
      let busy = false;
      const timer = setInterval(() => {
        if (busy) return;
        busy = true;
        task()
          .catch((error: unknown) => console.error("background task failed:", error))
          .finally(() => (busy = false));
      }, ms);
      this.#timers.push(timer);
    };
    const watched = (task: () => Promise<unknown>) => async () => {
      if (this.#clients.size > 0) await task();
    };
    every(5000, watched(() => this.#pushDevices()));
    every(5000, watched(() => this.#pushTelemetry(true)));
    every(20_000, watched(() => this.#pushTelemetry(false)));
    every(10_000, watched(() => this.#pushT3()));
    every(1500, watched(() => this.clipboard.poll(this.#network.hostDevice.name)));
    // Runs without clients too: spotting a stall needs uninterrupted history.
    every(10_000, () => this.#pushAgents());
    this.agents.sample().catch((error: unknown) => console.error("agent scan failed:", error));
  }

  stop(): void {
    for (const timer of this.#timers.splice(0)) clearInterval(timer);
    for (const client of this.#clients) client.terminate();
  }

  connect(ws: WebSocket, sourceDevice: string): void {
    const first = this.#clients.size === 0;
    this.#clients.add(ws);
    ws.on("close", () => this.#clients.delete(ws));
    ws.on("message", (data, isBinary) => {
      if (isBinary) return;
      this.#handle(data.toString(), sourceDevice).catch((error: unknown) => {
        if (!(error instanceof SecurityError)) console.error("clipboard failed:", error);
        this.#send(ws, { type: "error", message: publicMessage(error) });
      });
    });
    this.#send(ws, { type: "devices", devices: this.#network.devices });
    this.#send(ws, { type: "agents", agents: this.agents.sessions });
    this.#send(ws, { type: "clipboard", clipboard: this.clipboard.state });
    for (const event of this.#telemetry.values()) this.#send(ws, event);
    this.#pushT3().catch((error: unknown) => console.error("T3 Code scan failed:", error));
    if (first) {
      const tasks = [
        this.#pushDevices().then(() => this.#pushTelemetry(false)),
        this.#pushTelemetry(true),
        this.#pushAgents(),
      ];
      for (const task of tasks) {
        task.catch((error: unknown) => console.error("refresh failed:", error));
      }
    }
  }

  async telemetry(id: string): Promise<SystemTelemetry> {
    const device = await this.#network.device(id);
    // Concurrent requests share one collection instead of starting more.
    let pending = this.#collecting.get(device.id);
    if (!pending) {
      pending = collectTelemetry(device).finally(() => this.#collecting.delete(device.id));
      this.#collecting.set(device.id, pending);
    }
    return pending;
  }

  async #handle(raw: string, sourceDevice: string): Promise<void> {
    let event: ClientEvent;
    try {
      event = JSON.parse(raw) as ClientEvent;
    } catch {
      throw new SecurityError("Invalid message", "invalid_message", 400);
    }
    if (event?.type === "clipboard:set") await this.clipboard.set(event.text, sourceDevice);
    else if (event?.type === "clipboard:clear") this.clipboard.clear();
    else if (event?.type === "clipboard:sync") await this.clipboard.setSync(event.enabled === true);
    else throw new SecurityError("Invalid message", "invalid_message", 400);
  }

  async #pushDevices(): Promise<void> {
    this.#broadcast({ type: "devices", devices: await this.#network.refresh() });
  }

  async #pushAgents(): Promise<void> {
    this.#broadcast({ type: "agents", agents: await this.agents.sample() });
  }

  t3(): Promise<T3State> {
    this.#t3 ??= readT3(this.#network.selfDnsName).finally(() => {
      this.#t3 = null;
    });
    return this.#t3;
  }

  async #pushT3(): Promise<void> {
    this.#broadcast({ type: "t3", t3: await this.t3() });
  }

  async #pushTelemetry(host: boolean): Promise<void> {
    const targets = this.#network.devices.filter((d) => d.supportsTelemetry && d.isHost === host);
    await Promise.all(
      targets.map(async (device) => {
        let event: ServerEvent;
        try {
          event = { type: "telemetry", telemetry: await this.telemetry(device.id) };
        } catch (error) {
          if (!(error instanceof SecurityError)) console.error(`telemetry ${device.id}:`, error);
          event = { type: "telemetry-error", deviceId: device.id, message: publicMessage(error) };
        }
        this.#telemetry.set(device.id, event);
        this.#broadcast(event);
      }),
    );
  }

  #broadcast(event: ServerEvent): void {
    for (const client of this.#clients) this.#send(client, event);
  }

  #send(ws: WebSocket, event: ServerEvent): void {
    // A suspended phone stops reading; do not queue updates for it forever.
    if (ws.bufferedAmount > HIGH_WATER) ws.terminate();
    else if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(event));
  }
}
