import { useEffect, useRef, useState } from "react";
import type {
  ClientEvent,
  ClipboardState,
  CodingAgentSession,
  FleetDevice,
  ServerEvent,
  SystemTelemetry,
  T3State,
  TrafficState,
} from "../../../shared/types";
import { leaveIfRefused, ws } from "../lib/api";

export interface TelemetryError {
  code: string;
  message: string;
}

function onlyOnline<T>(values: Record<string, T>, devices: FleetDevice[]): Record<string, T> {
  return Object.fromEntries(
    Object.entries(values).filter(([id]) => devices.some((d) => d.id === id && d.online)),
  );
}

/** A page that nobody sees keeps the Macs busy for nothing. */
const HIDDEN_MS = 60_000;

/** Live state of the whole fleet, from one WebSocket that reconnects by itself. */
export function useFleet() {
  const [devices, setDevices] = useState<FleetDevice[]>(),
    [t3, setT3] = useState<T3State>(),
    [traffic, setTraffic] = useState<TrafficState>(),
    [agents, setAgents] = useState<CodingAgentSession[]>(),
    [clipboard, setClipboard] = useState<ClipboardState>(),
    /** A new object after every change of the trusted and waiting devices. */
    [trust, setTrust] = useState<{ pending: number }>();
  const [stats, setStats] = useState<Record<string, SystemTelemetry>>({}),
    [errors, setErrors] = useState<Record<string, TelemetryError | undefined>>({});
  const [status, setStatus] = useState("Connecting"),
    [notice, setNotice] = useState("");
  const socket = useRef<WebSocket | null>(null);
  useEffect(() => {
    let timer: number,
      hidden: number | undefined,
      delay = 500,
      /** The clipboard of the host is only watched while a page is connected, so that one stays. */
      syncing = false;
    function connect() {
      clearTimeout(timer);
      const old = socket.current;
      const s = (socket.current = new WebSocket(ws("events")));
      old?.close();
      s.onmessage = (e) => {
        if (socket.current !== s) return;
        const m: ServerEvent = JSON.parse(e.data);
        delay = 500;
        setStatus("Live");
        switch (m.type) {
          case "devices":
            setDevices(m.devices);
            // What a device reported before it went offline says nothing about its return.
            setStats((v) => onlyOnline(v, m.devices));
            setErrors((v) => onlyOnline(v, m.devices));
            break;
          case "traffic":
            setTraffic(m.traffic);
            break;
          case "t3":
            setT3(m.t3);
            break;
          case "agents":
            setAgents(m.agents);
            break;
          case "clipboard":
            setClipboard(m.clipboard);
            syncing = m.clipboard.macSyncEnabled;
            if (document.hidden) rest();
            break;
          case "telemetry":
            setStats((v) => ({ ...v, [m.telemetry.deviceId]: m.telemetry }));
            setErrors((v) => ({ ...v, [m.telemetry.deviceId]: undefined }));
            break;
          case "telemetry-error":
            setErrors((v) => ({ ...v, [m.deviceId]: { code: m.code, message: m.message } }));
            break;
          case "trust":
            setTrust(m);
            break;
          case "error":
            setNotice(m.message);
        }
      };
      s.onclose = () => {
        if (socket.current === s) {
          setStatus("Disconnected · data may be stale");
          void leaveIfRefused();
          timer = window.setTimeout(connect, delay);
          delay = Math.min(30000, delay * 2);
        }
      };
    }
    function drop() {
      clearTimeout(timer);
      const old = socket.current;
      socket.current = null;
      old?.close();
    }
    /** Disconnects a hidden page after a while. */
    function rest() {
      if (syncing) {
        clearTimeout(hidden);
        hidden = undefined;
      } else hidden ??= window.setTimeout(drop, HIDDEN_MS);
    }
    function resume() {
      clearTimeout(hidden);
      hidden = undefined;
      if (document.hidden) rest();
      else {
        setStatus("Refreshing");
        connect();
      }
    }
    connect();
    if (document.hidden) rest();
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    return () => {
      clearTimeout(hidden);
      drop();
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
    };
  }, []);
  function send(event: ClientEvent) {
    if (socket.current?.readyState !== 1) return false;
    socket.current.send(JSON.stringify(event));
    return true;
  }
  return { devices, t3, traffic, agents, clipboard, trust, stats, errors, status, notice, setNotice, send };
}
export type Fleet = ReturnType<typeof useFleet>;
