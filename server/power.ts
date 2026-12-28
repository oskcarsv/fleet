import { createSocket } from "node:dgram";
import { networkInterfaces } from "node:os";
import type { PowerAction, PowerRequest } from "../shared/types.ts";
import { SecurityError } from "../shared/security.ts";
import { config } from "./config.ts";
import { runOn } from "./exec.ts";
import type { Network } from "./network.ts";
import { getLearnedMac } from "./telemetry.ts";

// macOS has no public "lock now" command. This is the call behind the Apple
// menu item; if it ever disappears, turning the display off locks the Mac
// according to its "Require password" setting.
const LOCK = `/usr/bin/python3 -c 'import ctypes; ctypes.CDLL("/System/Library/PrivateFrameworks/login.framework/Versions/Current/login").SACLockScreenImmediate()' 2>/dev/null || pmset displaysleepnow`;

const COMMANDS: Record<Exclude<PowerAction, "wake">, { script: string; done: string }> = {
  lock: { script: LOCK, done: "Lock requested" },
  sleep: { script: "pmset sleepnow", done: "Sleep requested" },
  restart: {
    script: `osascript -e 'tell application "System Events" to restart'`,
    done: "Restart requested",
  },
};

export function parsePowerRequest(body: unknown): PowerRequest {
  const { deviceId, action, confirm } = (body ?? {}) as Partial<Record<keyof PowerRequest, unknown>>;
  if (confirm !== true) {
    throw new SecurityError("Power actions must be confirmed", "confirmation_required", 400);
  }
  if (action !== "lock" && action !== "sleep" && action !== "restart" && action !== "wake") {
    throw new SecurityError("Unknown power action", "invalid_action", 400);
  }
  if (deviceId !== "mac-mini" && deviceId !== "macbook-air") {
    throw new SecurityError("Power actions only work on the Macs", "unsupported_device", 400);
  }
  return { deviceId, action, confirm };
}

export async function runPowerAction(request: PowerRequest, network: Network): Promise<string> {
  const device = await network.mac(request.deviceId);
  if (request.action === "wake") {
    if (device.online) {
      await runOn(device, "caffeinate -u -t 1");
      return `${device.name} display woken`;
    }
    const mac = config.airMac ?? getLearnedMac();
    if (!mac) {
      throw new SecurityError(
        `The network address of ${device.name} is not known yet. Set FLEET_AIR_MAC.`,
        "mac_unknown",
        409,
      );
    }
    await sendMagicPacket(mac);
    return `Wake packet sent to ${device.name}. It only works on the same local network.`;
  }
  const { script, done } = COMMANDS[request.action];
  const result = await runOn(device, script);
  if (result.code !== 0) {
    console.error(`${request.action} on ${device.id} failed: ${result.stderr.trim()}`);
    throw new SecurityError(
      `${device.name} refused the action. macOS may need Automation permission for it.`,
      "power_failed",
      502,
    );
  }
  return `${done} on ${device.name}`;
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
    found.add(entry.address.split(".").map((part, i) => Number(part) | (~mask[i]! & 255)).join("."));
  }
  return [...found];
}

async function sendMagicPacket(mac: string): Promise<void> {
  const packet = magicPacket(mac);
  const socket = createSocket("udp4");
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once("error", reject);
      socket.bind(0, resolve);
    });
    socket.setBroadcast(true);
    const results = await Promise.allSettled(
      broadcastAddresses().map(
        (address) =>
          new Promise<void>((resolve, reject) => {
            socket.send(packet, 9, address, (error) => (error ? reject(error) : resolve()));
          }),
      ),
    );
    if (results.every((result) => result.status === "rejected")) {
      throw new SecurityError("Could not send the wake packet", "wake_failed", 502);
    }
  } finally {
    socket.close();
  }
}
