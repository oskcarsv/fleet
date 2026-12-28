export type DeviceId = "mac-mini" | "macbook-air" | "ipad-air" | "iphone";

export type DeviceOS = "macOS" | "iOS" | "unknown";

export interface FleetDevice {
  id: DeviceId;
  name: string;
  dnsName: string;
  tailscaleIp: string;
  os: DeviceOS;
  online: boolean;
  isHost: boolean;
  lastSeen: string | null;
  latencyMs: number | null;
  supportsVnc: boolean;
  supportsTerminal: boolean;
  supportsTelemetry: boolean;
}

export interface ProcessInfo {
  pid: number;
  name: string;
  cpuPercent: number;
  memPercent: number;
  command: string;
}

export interface SystemTelemetry {
  deviceId: DeviceId;
  collectedAt: string;
  cpuPercent: number;
  memoryUsedBytes: number;
  memoryTotalBytes: number;
  diskUsedBytes: number;
  diskTotalBytes: number;
  uptimeSeconds: number;
  batteryPercent: number | null;
  batteryCharging: boolean | null;
  topProcesses: ProcessInfo[];
}

export type PowerAction = "lock" | "sleep" | "restart" | "wake";

export interface TmuxSession {
  name: string;
  windows: number;
  attached: boolean;
  createdAt: string;
}

export interface FileEntry {
  name: string;
  path: string;
  isDirectory: boolean;
  sizeBytes: number;
  modifiedAt: string;
  mimeType?: string;
}

export interface ClipboardItem {
  id: string;
  text: string;
  sourceDevice: string;
  updatedAt: string;
}

export type AgentHealth = "active" | "idle" | "stalled";

export interface CodingAgentSession {
  id: string;
  name: string;
  provider: "t3" | "codex" | "claude" | "antigravity" | "other";
  pid: number | null;
  project?: string;
  /** Absolute project folder, present only when the terminal may open it. */
  folder?: string;
  branch?: string;
  cpuPercent: number;
  memMb: number;
  uptimeSeconds: number;
  health: AgentHealth;
  command: string;
}

export type T3ThreadStatus = "running" | "waiting" | "failed" | "idle";

export interface T3Thread {
  id: string;
  title: string;
  project: string | null;
  /** waiting: T3 Code needs an answer or approval. */
  status: T3ThreadStatus;
  lastActiveAt: string;
  branch?: string;
  /** Absolute project folder, present only when the terminal may open it. */
  folder?: string;
  /** Opens this thread in T3 Code; null when no address is known. */
  url: string | null;
}

export interface T3State {
  /** Address of T3 Code on the tailnet, null when it was not found. */
  url: string | null;
  /** Running threads first, then the most recent. Empty without T3 Code. */
  threads: T3Thread[];
}

export interface LocalService {
  id: string;
  /** Project folder name when known, otherwise the process name. */
  name: string;
  /** null when nothing is listening behind a served address. */
  process: string | null;
  port: number | null;
  /** HTTPS address on the tailnet, null when the port is not served. */
  url: string | null;
  /** Works only on the host itself. */
  localUrl: string | null;
}

/* ------------------------------------------------------------------ *
 * HTTP API contract. Every non-2xx JSON response body is an ApiError.
 *
 * GET  /api/health                                  -> HealthResponse
 * GET  /api/devices                                 -> FleetDevice[]
 * GET  /api/devices/:id/ping                        -> PingResponse
 * GET  /api/telemetry/:id                           -> SystemTelemetry
 * POST /api/power              (PowerRequest)       -> PowerResponse
 * GET  /api/tmux?device=ID                          -> TmuxSession[]
 * GET  /api/files?device=ID&path=P                  -> FileListing
 *      (omit path for the root; paths are absolute)
 * GET  /api/files/content?device=ID&path=P[&download=1] -> raw bytes
 * POST /api/files/upload?device=ID&path=DIR&name=N[&overwrite=1]
 *      (raw file bytes as the body)                 -> FileEntry
 * GET  /api/clipboard                               -> ClipboardState
 * GET  /api/agents                                  -> CodingAgentSession[]
 * GET  /api/t3                                      -> T3State
 * GET  /api/services                                -> LocalService[]
 *
 * WebSockets (same origin):
 * /ws/events    JSON text: ServerEvent down, ClientEvent up
 * /ws/terminal?device=ID&cols=N&rows=N[&session=TMUX][&folder=P]
 *               folder: absolute start folder inside the files root, host only
 *               JSON text TerminalClientMessage up; down: binary frames are
 *               raw PTY bytes, text frames are JSON TerminalServerMessage
 * /ws/vnc?device=ID   raw binary RFB passthrough
 * ------------------------------------------------------------------ */

export interface ApiError {
  error: string;
  code: string;
}

export interface HealthResponse {
  status: "ok";
  version: string;
  hostDevice: DeviceId;
  /** Device making the request, inferred from its Tailscale IP. */
  clientDevice: DeviceId | null;
  uptimeSeconds: number;
}

export interface PingResponse {
  deviceId: DeviceId;
  latencyMs: number | null;
}

export interface PowerRequest {
  deviceId: DeviceId;
  action: PowerAction;
  /** Must be literally true, set only after the user confirms in a dialog. */
  confirm: true;
}

export interface PowerResponse {
  ok: true;
  message: string;
}

export interface FileListing {
  deviceId: DeviceId;
  root: string;
  path: string;
  /** null when path is the root. */
  parent: string | null;
  entries: FileEntry[];
}

export interface ClipboardState {
  /** Newest first. In memory only. */
  items: ClipboardItem[];
  /** Mirrors the host Mac's pasteboard in both directions. Off by default. */
  macSyncEnabled: boolean;
}

export type ServerEvent =
  | { type: "devices"; devices: FleetDevice[] }
  | { type: "telemetry"; telemetry: SystemTelemetry }
  | { type: "telemetry-error"; deviceId: DeviceId; message: string }
  | { type: "agents"; agents: CodingAgentSession[] }
  | { type: "t3"; t3: T3State }
  | { type: "clipboard"; clipboard: ClipboardState }
  | { type: "error"; message: string };

export type ClientEvent =
  | { type: "clipboard:set"; text: string }
  | { type: "clipboard:clear" }
  | { type: "clipboard:sync"; enabled: boolean };

export type TerminalClientMessage =
  | { type: "input"; data: string }
  | { type: "resize"; cols: number; rows: number };

export type TerminalServerMessage =
  | { type: "exit"; code: number | null }
  | { type: "error"; message: string };
