import { createSocket } from "node:dgram";
import { networkInterfaces } from "node:os";
import type { FleetDevice } from "../../shared/types.ts";
import { HttpError } from "../lib/errors.ts";
import { runOn } from "../lib/ssh.ts";

/**
 * Tailscale can list a sleeping Mac as online for a while, so the magic packet
 * is sent in every case. A Mac that answers also gets its display turned on.
 */
export async function wake(
  device: FleetDevice,
  macs: string[],
  send: (macs: string[]) => Promise<void> = sendMagicPackets,
  command: typeof runOn = runOn,
): Promise<string> {
  let failure: unknown;
  if (!device.isHost && macs.length > 0) await send(macs).catch((error: unknown) => (failure = error));
  if (device.online) {
    const result = await command(device, "caffeinate -u -t 1", 8000).catch(() => null);
    if (result?.code === 0) return `${device.name} display woken`;
  }
  if (device.isHost) throw new HttpError(`${device.name} did not respond`, "wake_failed", 502);
  if (macs.length === 0) {
    throw new HttpError(
      `The network address of ${device.name} is not known yet. Fleet learns it while ${device.name} ` +
        "is awake on the same local network, or you can add it to Fleet's local settings.",
      "mac_unknown",
      409,
    );
  }
  if (failure) throw failure;
  return `Wake packet sent to ${device.name}. It only works on the same local network.`;
}

export function magicPacket(mac: string): Buffer {
  const address = Buffer.from(mac.replaceAll(":", ""), "hex");
  return Buffer.concat([Buffer.alloc(6, 0xff), ...Array<Buffer>(16).fill(address)]);
}

function broadcastAddresses(): string[] {
  const found = new Set(["255.255.255.255"]);
  for (const entry of Object.values(networkInterfaces()).flat()) {
    if (!entry || entry.internal || entry.family !== "IPv4") continue;
    const mask = entry.netmask.split(".").map(Number);
    if (mask.every((part) => part === 255)) continue; // Point-to-point, e.g. Tailscale.
    found.add(
      entry.address
        .split(".")
        .map((part, i) => Number(part) | (~mask[i]! & 255))
        .join("."),
    );
  }
  return [...found];
}

async function sendMagicPackets(macs: string[]): Promise<void> {
  const socket = createSocket("udp4");
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once("error", reject);
      socket.bind(0, resolve);
    });
    socket.setBroadcast(true);
    const results = await Promise.allSettled(
      broadcastAddresses().flatMap((address) =>
        macs.map(
          (mac) =>
            new Promise<void>((resolve, reject) => {
              socket.send(magicPacket(mac), 9, address, (error) => (error ? reject(error) : resolve()));
            }),
        ),
      ),
    );
    if (results.every((result) => result.status === "rejected")) {
      throw new HttpError("Could not send the wake packet", "wake_failed", 502);
    }
  } finally {
    socket.close();
  }
}
