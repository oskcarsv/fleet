import { useEffect, useState } from "react";
import type { DeviceId, FileListing } from "../../../shared/types";
import { api, message } from "../lib/api";

/** Lists one folder. An empty path means the root. */
export function useDirectory(device: DeviceId) {
  const [path, setPath] = useState(""),
    [version, setVersion] = useState(0),
    [listing, setListing] = useState<FileListing>(),
    [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    setListing(undefined);
    setError("");
    api<FileListing>("files?" + new URLSearchParams(path ? { device, path } : { device }))
      .then((data) => {
        if (active) setListing(data);
      })
      .catch((e) => {
        if (active) setError(message(e));
      });
    return () => {
      active = false;
    };
  }, [path, version, device]);
  return { listing, error, open: setPath, reload: () => setVersion((v) => v + 1) };
}
