import type { PendingDevice } from "../../../../shared/types";

/** What tells a waiting device apart from one that only has a similar name. */
export const originOf = (device: PendingDevice) =>
  [
    device.os,
    device.login || (device.tagged && "Tagged, belongs to no user"),
    device.tailnet,
    device.address,
  ].filter((text): text is string => !!text);

export const warningOf = ({ warning }: PendingDevice) =>
  warning &&
  {
    "key-changed":
      "Approved before, but its key has changed. That happens after signing in to Tailscale again.",
    "same-name": "A trusted device has almost the same name. Approve it only if you know why.",
  }[warning];
