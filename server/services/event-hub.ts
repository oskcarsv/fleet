import type { WebSocket } from "ws";
import type { ClientEvent, DeviceId, ServerEvent } from "../../shared/types.ts";
import type { LiveData } from "../collectors/live-data.ts";
import { HttpError, publicCode, publicMessage } from "../lib/errors.ts";
import { loadSettings, updateSettings } from "../lib/settings.ts";
import type { Network } from "../tailscale/network.ts";
import type { Trust } from "../trust/trust.ts";
import type { Pasteboard } from "./pasteboard.ts";
import { SharedClipboard } from "./shared-clipboard.ts";

/** Above the largest single message, a clipboard item of 1 MB in which every character is escaped. */
const HIGH_WATER = 8 * 1024 * 1024;
/** Older telemetry is not worth showing while the first new reading is on its way. */
const RECENT_MS = 60_000;

/** Runs a task whose failure must not stop anything else. */
function inBackground(what: string, task: Promise<unknown>): void {
  task.catch((error: unknown) => console.error(`${what} failed:`, error));
}

/** Pushes live data and the shared clipboard to every connected client. */
export class EventHub {
  readonly clipboard: SharedClipboard;
  readonly #network: Network;
  readonly #live: LiveData;
  readonly #trust: Trust;
  readonly #clients = new Set<WebSocket>();
  /** The last result per Mac, for clients that connect between two readings. */
  readonly #telemetry = new Map<DeviceId, { at: number; event: ServerEvent }>();
  readonly #timers: NodeJS.Timeout[] = [];

  constructor(network: Network, live: LiveData, pasteboard: Pasteboard, trust: Trust) {
    this.#network = network;
    this.#live = live;
    this.#trust = trust;
    trust.onChange = () => this.#broadcast(this.#waiting());
    this.clipboard = new SharedClipboard(pasteboard, (clipboard) =>
      this.#broadcast({ type: "clipboard", clipboard }),
    );
  }

  start(): void {
    this.#whileWatched(5000, () => this.#pushDevices());
    this.#whileWatched(5000, () => this.#pushTelemetry(true));
    this.#whileWatched(20_000, () => this.#pushTelemetry(false));
    this.#whileWatched(10_000, () => this.#pushT3());
    this.#whileWatched(3000, () => this.#pushTraffic());
    this.#whileWatched(1500, () => this.clipboard.poll(this.#network.hostDevice.name));
    this.#whileWatched(10_000, () => this.#pushAgents());
    // Spotting a stall needs uninterrupted history, also while nobody watches.
    this.#every(30_000, async () => {
      if (this.#clients.size === 0) await this.#live.agents.track();
    });
    if (loadSettings().clipboardSync) {
      this.clipboard.setSync(true).catch(() => console.error("Clipboard sync could not start"));
    }
    inBackground("agent scan", this.#live.agents.track());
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
        if (!(error instanceof HttpError)) console.error("clipboard failed:", error);
        this.#send(ws, { type: "error", message: publicMessage(error) });
      });
    });
    this.#send(ws, { type: "devices", devices: this.#network.devices });
    // Without other viewers the list is an old one. A new one follows.
    if (!first) this.#send(ws, { type: "agents", agents: this.#live.agents.sessions });
    this.#send(ws, { type: "clipboard", clipboard: this.clipboard.state });
    this.#send(ws, this.#waiting());
    for (const { at, event } of this.#telemetry.values()) {
      if (Math.abs(Date.now() - at) < RECENT_MS) this.#send(ws, event);
    }
    inBackground("traffic", this.#pushTraffic());
    inBackground("T3 Code scan", this.#pushT3());
    if (first) {
      inBackground(
        "refresh",
        this.#pushDevices().then(() => this.#pushTelemetry(false)),
      );
      inBackground("refresh", this.#pushTelemetry(true));
      inBackground("refresh", this.#pushAgents());
    }
  }

  #waiting(): ServerEvent {
    return { type: "trust", pending: this.#trust.pendingCount };
  }

  /** For changes that viewers should see at once. */
  refreshAgents(): void {
    inBackground("agent scan", this.#pushAgents());
  }

  refreshThreads(): void {
    inBackground("T3 Code scan", this.#pushT3());
  }

  /** Repeats a task, but never starts it again while it is still running. */
  #every(ms: number, task: () => Promise<unknown>): void {
    let busy = false;
    const timer = setInterval(() => {
      if (busy) return;
      busy = true;
      inBackground(
        "background task",
        task().finally(() => (busy = false)),
      );
    }, ms);
    this.#timers.push(timer);
  }

  #whileWatched(ms: number, task: () => Promise<unknown>): void {
    this.#every(ms, async () => {
      if (this.#clients.size > 0) await task();
    });
  }

  async #handle(raw: string, sourceDevice: string): Promise<void> {
    let event: ClientEvent | null = null;
    try {
      event = JSON.parse(raw) as ClientEvent | null;
    } catch {
      // Rejected below.
    }
    switch (event?.type) {
      case "clipboard:set":
        return this.clipboard.set(event.text, sourceDevice);
      case "clipboard:clear":
        return this.clipboard.clear();
      case "clipboard:sync": {
        const enabled = event.enabled === true;
        if (await this.clipboard.setSync(enabled)) {
          updateSettings((settings) => void (settings.clipboardSync = enabled));
        }
        return;
      }
      default:
        throw new HttpError("Invalid message", "invalid_message", 400);
    }
  }

  async #pushDevices(): Promise<void> {
    this.#broadcast({ type: "devices", devices: await this.#network.refresh() });
  }

  async #pushAgents(): Promise<void> {
    this.#broadcast({ type: "agents", agents: await this.#live.agents.sample() });
  }

  async #pushTraffic(): Promise<void> {
    this.#broadcast({ type: "traffic", traffic: await this.#live.traffic() });
  }

  async #pushT3(): Promise<void> {
    this.#broadcast({ type: "t3", t3: await this.#live.t3() });
  }

  async #pushTelemetry(host: boolean): Promise<void> {
    const targets = this.#network.devices.filter((d) => d.supportsTelemetry && d.isHost === host);
    await Promise.all(
      targets.map(async (device) => {
        let event: ServerEvent;
        try {
          event = { type: "telemetry", telemetry: await this.#live.telemetry(device) };
        } catch (error) {
          if (!(error instanceof HttpError)) console.error(`telemetry ${device.id}:`, error);
          event = {
            type: "telemetry-error",
            deviceId: device.id,
            code: publicCode(error),
            message: publicMessage(error),
          };
        }
        // It may have gone offline during the reading.
        const { online } = this.#network.devices.find(({ id }) => id === device.id) ?? {};
        if (event.type === "telemetry" && !online) return;
        this.#telemetry.set(device.id, { at: Date.now(), event });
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
