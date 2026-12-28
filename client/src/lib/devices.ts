import type { DeviceId } from "../../../shared/types";

/** The devices with a screen, a terminal and files. */
export type MacId = Extract<DeviceId, "mac-mini" | "macbook-air">;
export const macNames: Record<MacId, string> = { "mac-mini": "Mac mini", "macbook-air": "MacBook Air" };
export const isMac = (id: DeviceId): id is MacId => id in macNames;
