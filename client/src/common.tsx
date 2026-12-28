import { ask, toast } from "./ui";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Copy, Check, X } from "lucide-react";
import type {
  DeviceId,
  ServerEvent,
  T3State,
  FleetDevice,
  SystemTelemetry,
  CodingAgentSession,
  ClipboardState,
  ClientEvent,
} from "../../shared/types";
export const ws = (path: string) => location.origin.replace(/^http/, "ws") + "/ws/" + path;
export async function api<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(
    "/api/" + path,
    body
      ? { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }
      : {},
  );
  const data = await response.json();
  if (!response.ok) throw Error(data.error || response.statusText);
  return data;
}
export function useFleet() {
  const [devices, setDevices] = useState<FleetDevice[]>(),
    [t3, setT3] = useState<T3State>(),
    [agents, setAgents] = useState<CodingAgentSession[]>(),
    [clipboard, setClipboard] = useState<ClipboardState>();
  const [stats, setStats] = useState<Record<string, SystemTelemetry>>({}),
    [errors, setErrors] = useState<Record<string, string>>({});
  const [status, setStatus] = useState("Connecting"),
    [notice, setNotice] = useState("");
  const socket = useRef<WebSocket | null>(null);
  useEffect(() => {
    let timer: number,
      delay = 500;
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
            break;
          case "t3":
            setT3(m.t3);
            break;
          case "agents":
            setAgents(m.agents);
            break;
          case "clipboard":
            setClipboard(m.clipboard);
            break;
          case "telemetry":
            setStats((v) => ({ ...v, [m.telemetry.deviceId]: m.telemetry }));
            setErrors((v) => ({ ...v, [m.telemetry.deviceId]: "" }));
            break;
          case "telemetry-error":
            setErrors((v) => ({ ...v, [m.deviceId]: m.message }));
            break;
          case "error":
            setNotice(m.message);
        }
      };
      s.onclose = () => {
        if (socket.current === s) {
          setStatus("Disconnected · data may be stale");
          timer = window.setTimeout(connect, delay);
          delay = Math.min(30000, delay * 2);
        }
      };
    }
    function resume() {
      if (!document.hidden) {
        setStatus("Refreshing");
        connect();
      }
    }
    connect();
    document.addEventListener("visibilitychange", resume);
    window.addEventListener("online", resume);
    return () => {
      clearTimeout(timer);
      const old = socket.current;
      socket.current = null;
      old?.close();
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("online", resume);
    };
  }, []);
  function send(event: ClientEvent) {
    if (socket.current?.readyState !== 1) return false;
    socket.current.send(JSON.stringify(event));
    return true;
  }
  return { devices, t3, agents, clipboard, stats, errors, status, notice, setNotice, send };
}
export type Fleet = ReturnType<typeof useFleet>;
export type Target = { device: DeviceId; dark: boolean };
export const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
export function duration(n: number) {
  return n >= 86400
    ? Math.floor(n / 86400) + "d " + Math.floor((n % 86400) / 3600) + "h"
    : n >= 3600
      ? Math.floor(n / 3600) + "h " + Math.floor((n % 3600) / 60) + "m"
      : n >= 60
        ? Math.floor(n / 60) + "m"
        : Math.floor(n) + "s";
}
export function size(n: number) {
  const i = Math.min(4, Math.floor(Math.log2(Math.max(n, 1)) / 10));
  return +(n / 1024 ** i).toFixed(1) + " " + ["B", "KB", "MB", "GB", "TB"][i];
}
export function Loading() {
  return <div role="status" aria-label="Loading" className="panel skeleton" />;
}
export function Modal({
  sheet = false,
  title,
  close,
  children,
}: {
  sheet?: boolean;
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const d = ref.current!;
    d.showModal();
    d.querySelector("input")?.focus(); // Otherwise the close button gets it.
    return () => d.close();
  }, []);
  return (
    <dialog className={sheet ? "sheet" : ""} ref={ref} aria-label={title} onCancel={close}>
      <header>
        <h2>{title}</h2>
        <button aria-label="Close" onClick={close}>
          <X />
        </button>
      </header>
      {children}
    </dialog>
  );
}
export function CopyButton({ value, show }: { value: string; show?: boolean }) {
  const [state, set] = useState("");
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const el = document.createElement("textarea");
      el.value = value;
      el.style.position = "fixed";
      el.style.opacity = "0";
      document.body.append(el);
      el.select();
      let ok = false;
      try {
        ok = document.execCommand("copy");
      } finally {
        el.remove();
      }
      if (!ok) {
        ask("Copy this text", "Done", value);
        return;
      }
    }
    toast("Copied");
    set("Copied");
    setTimeout(() => set(""), 1800);
  }
  return (
    <button aria-label={state || "Copy " + value.slice(0, 30)} title={state || "Copy"} onClick={copy}>
      {show && <span>{value}</span>}
      {state ? <Check /> : <Copy />}
    </button>
  );
}
