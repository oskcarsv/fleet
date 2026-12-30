import type { DeviceId, FleetDevice } from "../../../shared/types.ts";

/** The devices with a screen, a terminal and files. */
export type MacId = Extract<DeviceId, "mac-mini" | "macbook-air">;
export const macNames: Record<MacId, string> = { "mac-mini": "Mac mini", "macbook-air": "MacBook Air" };
export const isMac = (id: DeviceId): id is MacId => id in macNames;

/** Shown until the server has told their real names. */
export const deviceNames: Record<DeviceId, string> = {
  ...macNames,
  "ipad-air": "iPad Air",
  iphone: "iPhone",
};
export const isDevice = (id: unknown): id is DeviceId =>
  typeof id === "string" && Object.hasOwn(deviceNames, id);

/** The chosen device, or the host when the choice is unknown or no longer in the fleet. */
export function pickDevice(chosen: unknown, devices?: Pick<FleetDevice, "id" | "isHost">[]): DeviceId {
  if (isDevice(chosen) && (!devices?.length || devices.some((d) => d.id === chosen))) return chosen;
  return devices?.find((d) => d.isHost)?.id ?? "mac-mini";
}

export type DeviceKind = "mini" | "laptop" | "tablet" | "phone" | "computer" | "unknown";

/** What it looks like, from the names and the system that Tailscale reports. */
export function deviceKind({ name, os, id }: { name: string; os?: string; id?: string }): DeviceKind {
  const text = `${name} ${id ?? ""}`.toLowerCase();
  if (/mac ?-?mini/.test(text)) return "mini";
  if (/book/.test(text)) return "laptop";
  if (/ipad/.test(text)) return "tablet";
  if (/iphone/.test(text)) return "phone";
  return os === "macOS" ? "computer" : "unknown";
}
