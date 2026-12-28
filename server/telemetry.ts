import { cpus, uptime, totalmem } from "node:os";
import type { FleetDevice, ProcessInfo, SystemTelemetry } from "../shared/types.ts";
import { SecurityError } from "../shared/security.ts";
import { runOn } from "./exec.ts";

// LC_ALL=C keeps decimal points; a Spanish locale would print "3,5".
const COMMON = `LC_ALL=C; export LC_ALL
echo "@@vm"; vm_stat
echo "@@disk"; df -k /System/Volumes/Data
echo "@@battery"; pmset -g batt
echo "@@ps"; ps -Awwxo pid=,pcpu=,pmem=,comm=
`;
const REMOTE_ONLY = `echo "@@top"; top -l 2 -s 1 -n 0 | grep "CPU usage"
echo "@@sys"; sysctl -n hw.memsize kern.boottime; date +%s
echo "@@mac"; ifconfig en0 | grep ether
`;

/** Learned while the other Mac is online, so it can be woken later. */
let learnedMac: string | null = null;
export const getLearnedMac = () => learnedMac;

let previousCpu = cpuTimes();

function cpuTimes(): { idle: number; total: number } {
  let idle = 0;
  let total = 0;
  for (const cpu of cpus()) {
    idle += cpu.times.idle;
    total += cpu.times.user + cpu.times.nice + cpu.times.sys + cpu.times.idle + cpu.times.irq;
  }
  return { idle, total };
}

async function localCpuPercent(): Promise<number> {
  let now = cpuTimes();
  if (now.total - previousCpu.total < 2000) {
    await new Promise((resolve) => setTimeout(resolve, 400));
    now = cpuTimes();
  }
  const total = now.total - previousCpu.total;
  const idle = now.idle - previousCpu.idle;
  previousCpu = now;
  return total > 0 ? round((1 - idle / total) * 100) : 0;
}

const round = (value: number) => Math.round(Math.max(0, value) * 10) / 10;

export function splitSections(output: string): Record<string, string> {
  const sections: Record<string, string> = {};
  for (const part of output.split(/^@@/m).slice(1)) {
    const newline = part.indexOf("\n");
    sections[part.slice(0, newline)] = part.slice(newline + 1);
  }
  return sections;
}

/** Same definition as Activity Monitor: app + wired + compressed memory. */
export function parseMemoryUsed(vmStat: string): number {
  const pageSize = Number(/page size of (\d+)/.exec(vmStat)?.[1] ?? 16384);
  const pages = (label: string) => Number(new RegExp(`${label}:\\s+(\\d+)`).exec(vmStat)?.[1] ?? 0);
  const app = Math.max(0, pages("Anonymous pages") - pages("Pages purgeable"));
  return (app + pages("Pages wired down") + pages("Pages occupied by compressor")) * pageSize;
}

export function parseDisk(df: string): { used: number; total: number } {
  const fields = df.trim().split("\n").at(-1)?.match(/\s(\d+)\s+(\d+)\s+(\d+)\s+\d+%/);
  if (!fields) return { used: 0, total: 0 };
  const total = Number(fields[1]) * 1024;
  // APFS volumes share one container, so "available" is what really counts.
  return { total, used: total - Number(fields[3]) * 1024 };
}

export function parseBattery(output: string): { percent: number | null; charging: boolean | null } {
  const match = /(\d+)%;\s*([^;]+);/.exec(output);
  if (!match) return { percent: null, charging: null };
  return { percent: Number(match[1]), charging: /^(charging|finishing charge)/i.test(match[2]!) };
}

export function parseTopProcesses(ps: string): ProcessInfo[] {
  const all: ProcessInfo[] = [];
  for (const line of ps.split("\n")) {
    const match = /^\s*(\d+)\s+([\d.]+)\s+([\d.]+)\s+(.+)$/.exec(line);
    if (!match) continue;
    const command = match[4]!.trim();
    all.push({
      pid: Number(match[1]),
      cpuPercent: Number(match[2]),
      memPercent: Number(match[3]),
      name: command.split("/").at(-1) || command,
      command,
    });
  }
  const top = (key: "cpuPercent" | "memPercent") =>
    [...all].sort((a, b) => b[key] - a[key]).slice(0, 8);
  // Both leaders are included so the client can sort by either column.
  return [...new Set([...top("cpuPercent"), ...top("memPercent")])];
}

export async function collectTelemetry(device: FleetDevice): Promise<SystemTelemetry> {
  if (!device.supportsTelemetry) {
    throw new SecurityError(`${device.name} has no telemetry`, "unsupported_device", 400);
  }
  const [result, localCpu] = await Promise.all([
    runOn(device, device.isHost ? COMMON : COMMON + REMOTE_ONLY),
    device.isHost ? localCpuPercent() : null,
  ]);
  const sections = splitSections(result.stdout);
  if (!sections.vm || !sections.ps) {
    throw new SecurityError(`Could not read telemetry from ${device.name}`, "telemetry_failed", 502);
  }

  let cpuPercent = localCpu ?? 0;
  let memoryTotalBytes = totalmem();
  let uptimeSeconds = Math.floor(uptime());
  if (!device.isHost) {
    const idle = [...(sections.top ?? "").matchAll(/([\d.]+)% idle/g)].at(-1)?.[1];
    cpuPercent = idle === undefined ? 0 : round(100 - Number(idle));
    const sys = sections.sys ?? "";
    memoryTotalBytes = Number(/^(\d+)/.exec(sys)?.[1] ?? 0);
    const boot = Number(/sec = (\d+)/.exec(sys)?.[1] ?? 0);
    const now = Number(sys.trim().split("\n").at(-1));
    uptimeSeconds = boot && now ? now - boot : 0;
    learnedMac = /ether ([0-9a-f:]{17})/.exec(sections.mac ?? "")?.[1] ?? learnedMac;
  }
  const disk = parseDisk(sections.disk ?? "");
  const battery = parseBattery(sections.battery ?? "");
  return {
    deviceId: device.id,
    collectedAt: new Date().toISOString(),
    cpuPercent,
    memoryUsedBytes: parseMemoryUsed(sections.vm),
    memoryTotalBytes,
    diskUsedBytes: disk.used,
    diskTotalBytes: disk.total,
    uptimeSeconds,
    batteryPercent: battery.percent,
    batteryCharging: battery.charging,
    topProcesses: parseTopProcesses(sections.ps),
  };
}
