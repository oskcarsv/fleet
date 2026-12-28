import { useEffect, useState } from "react";
import type { DeviceId, TmuxSession } from "../../../shared/types";
import { api, message } from "../lib/api";

export function useTmuxSessions(device: DeviceId) {
  const [sessions, setSessions] = useState<TmuxSession[]>(),
    [error, setError] = useState(""),
    [version, setVersion] = useState(0);
  useEffect(() => {
    let active = true;
    setSessions(undefined);
    setError("");
    api<TmuxSession[]>("tmux?device=" + device)
      .then((s) => {
        if (active) setSessions(s);
      })
      .catch((e) => {
        if (active) setError(message(e));
      });
    return () => {
      active = false;
    };
  }, [device, version]);
  return { sessions, error, refresh: () => setVersion((v) => v + 1) };
}
