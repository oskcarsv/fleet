import type { FleetDevice, PowerAction, PowerRequest } from "../../shared/types.ts";
import { config } from "../lib/config.ts";
import { HttpError } from "../lib/errors.ts";
import { loadSettings } from "../lib/settings.ts";
import { runOn } from "../lib/ssh.ts";
import { wake } from "./wake.ts";

// macOS has no public "lock now" command. This is the call behind the Apple
// menu item; if it ever disappears, turning the display off locks the Mac
// according to its "Require password" setting.
const LOCK = `/usr/bin/python3 -I -c 'import ctypes; ctypes.CDLL("/System/Library/PrivateFrameworks/login.framework/Versions/Current/login").SACLockScreenImmediate()' 2>/dev/null || pmset displaysleepnow`;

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
    throw new HttpError("Power actions must be confirmed", "confirmation_required", 400);
  }
  if (action !== "lock" && action !== "sleep" && action !== "restart" && action !== "wake") {
    throw new HttpError("Unknown power action", "invalid_action", 400);
  }
  if (deviceId !== "mac-mini" && deviceId !== "macbook-air") {
    throw new HttpError("Power actions only work on the Macs", "unsupported_device", 400);
  }
  return { deviceId, action, confirm };
}

export async function runPowerAction(device: FleetDevice, action: PowerAction): Promise<string> {
  if (action === "wake") {
    const known = loadSettings().macs[device.id] ?? [];
    const extra = device.id === "macbook-air" && config.airMac ? [config.airMac] : [];
    return wake(device, [...new Set([...extra, ...known])]);
  }
  const { script, done } = COMMANDS[action];
  const result = await runOn(device, script);
  if (result.code !== 0) {
    console.error(`power: ${action} on ${device.id} failed with code ${result.code}`);
    throw new HttpError(
      `${device.name} refused the action. macOS may need Automation permission for it.`,
      "power_failed",
      502,
    );
  }
  return `${done} on ${device.name}`;
}
