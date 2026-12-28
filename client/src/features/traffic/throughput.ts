import type { DeviceTraffic } from "../../../../shared/types";

/** Bytes per second in both directions, null until it is known. */
export function throughput(d: DeviceTraffic): number | null {
  return d.sentPerSecond === null || d.receivedPerSecond === null
    ? null
    : d.sentPerSecond + d.receivedPerSecond;
}
