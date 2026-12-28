import { useState } from "react";
import type {
  FleetDevice,
  PingResponse,
  PowerAction,
  PowerRequest,
  PowerResponse,
} from "../../../shared/types";
import { api, message } from "../lib/api";

/** Ping and power for one device, one at a time, with the outcome as text. */
export function useDeviceActions(device: FleetDevice) {
  const [busy, setBusy] = useState(false),
    [result, setResult] = useState(""),
    [measured, setMeasured] = useState<number | null>();
  async function attempt(work: () => Promise<string>) {
    setBusy(true);
    setResult("");
    try {
      setResult(await work());
    } catch (e) {
      setResult(message(e));
    } finally {
      setBusy(false);
    }
  }
  const ping = () =>
    attempt(async () => {
      setMeasured(undefined);
      const { latencyMs } = await api<PingResponse>("devices/" + device.id + "/ping");
      setMeasured(latencyMs);
      return latencyMs === null ? "No ping response" : "";
    });
  /** Only call this after the user has confirmed. */
  const power = (action: PowerAction) =>
    attempt(async () => {
      const request: PowerRequest = { deviceId: device.id, action, confirm: true };
      return (await api<PowerResponse>("power", request)).message;
    });
  return { busy, result, latency: measured === undefined ? device.latencyMs : measured, ping, power };
}
