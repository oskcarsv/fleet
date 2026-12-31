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

/** An agent, or the maker of the model that it runs. */
export type AgentProvider =
  "t3" | "claude" | "codex" | "gemini" | "grok" | "cursor" | "copilot" | "antigravity" | "opencode" | "other";

export interface CodingAgentSession {
  id: string;
  name: string;
  provider: AgentProvider;
  /** Bundle identifier of the app it belongs to, for /api/app-icon. Absent for command line agents. */
  bundleId?: string;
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
  /** Conversation named on its command line. The T3 thread with the same one runs in this process. */
  conversation?: string;
}

/** An app that Fleet can open and quit on the host. */
export interface HostApp {
  bundleId: string;
  name: string;
  provider: AgentProvider;
  running: boolean;
}

export type T3ThreadStatus = "running" | "waiting" | "failed" | "idle";

export interface T3Thread {
  id: string;
  title: string;
  project: string | null;
  /** waiting: T3 Code needs an answer or approval. */
  status: T3ThreadStatus;
  /** The agent's name, e.g. "Claude Code", and the model as T3 Code calls it. */
  agent?: string;
  model?: string;
  /** Maker of the model, or else the agent. */
  provider: AgentProvider;
  /** The agent's own id for the conversation, see CodingAgentSession. */
  conversation?: string;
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

/** relay: through DERP or a peer relay. null: no session, so there is no path. */
export type TrafficPath = "direct" | "relay" | null;

export interface TrafficSample {
  at: string;
  /** Bytes per second, as seen by the host. */
  sent: number;
  received: number;
}

export interface DeviceTraffic {
  id: DeviceId;
  name: string;
  isHost: boolean;
  online: boolean;
  path: TrafficPath;
  /** Tailscale's own counters on the host. They restart when a device has been idle. 0 for the host. */
  sentBytes: number;
  receivedBytes: number;
  /** null until two readings exist. */
  sentPerSecond: number | null;
  receivedPerSecond: number | null;
  /** Oldest first, a few minutes at most. In memory only. */
  history: TrafficSample[];
}

/** Holds no addresses or host names on purpose. */
export interface TrafficState {
  /** false when Tailscale did not answer; devices is empty then. */
  available: boolean;
  devices: DeviceTraffic[];
}

export interface MacClipboardRequest {
  deviceId: DeviceId;
  text: string;
  /** Marks the text as concealed, so clipboard managers and Fleet's sync skip it. */
  concealed: boolean;
}

export interface MacClipboard {
  /** null when the clipboard is empty, holds no text, or was withheld. */
  text: string | null;
  /** The copying app marked it as private, as password managers do. */
  concealed: boolean;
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
 * POST /api/tmux/kill          (TmuxKillRequest)    -> { ok: true }
 * GET  /api/files?device=ID&path=P                  -> FileListing
 *      (omit path for the root; paths are absolute)
 * GET  /api/files/content?device=ID&path=P[&download=1] -> raw bytes
 * POST /api/files/upload?device=ID&path=DIR&name=N[&overwrite=1]
 *      (raw file bytes as the body)                 -> FileEntry
 * GET  /api/clipboard                               -> ClipboardState
 * GET  /api/mac-clipboard?device=ID[&concealed=1]   -> MacClipboard
 *      (concealed text is withheld unless concealed=1; nothing is stored)
 * POST /api/mac-clipboard      (MacClipboardRequest) -> { ok: true }
 * GET  /api/traffic                                 -> TrafficState
 * GET  /api/agents                                  -> CodingAgentSession[]
 * POST /api/agents/stop        (AgentStopRequest)   -> ActionResponse
 * GET  /api/apps                                    -> HostApp[]
 *      (installed on the host, from a fixed list)
 * POST /api/apps               (AppRequest)         -> ActionResponse
 * GET  /api/t3                                      -> T3State
 * POST /api/t3/message         (T3MessageRequest)   -> { ok: true }
 * GET  /api/app-icon/:bundleId                      -> image/png
 *      (only apps that Fleet knows, installed on the host)
 * GET  /api/services                                -> LocalService[]
 * GET  /api/trust                                   -> TrustState
 * POST /api/trust/approve      (ApproveRequest)     -> { ok: true }
 * POST /api/trust/deny         ({ id })             -> { ok: true }
 * POST /api/trust/revoke       ({ id })             -> { ok: true }
 * POST /api/trust/mode         ({ mode })           -> { ok: true }
 *
 * A device that is not trusted gets 403 "approval_required" from all of these,
 * and a page with its pairing code instead of the app.
 *
 * WebSockets (same origin):
 * /ws/events    JSON text: ServerEvent down, ClientEvent up
 * /ws/terminal?device=ID&cols=N&rows=N[&session=TMUX][&create=1][&folder=P]
 *               create: the session must be new. Without it, an existing one is attached
 *               folder: absolute start folder inside the files root, host only
 *               JSON text TerminalClientMessage up; down: binary frames are
 *               raw PTY bytes, text frames are JSON TerminalServerMessage
 * /ws/vnc?device=ID   raw binary RFB passthrough
 * ------------------------------------------------------------------ */

/** owner: the devices of the user who owns the host, and approved ones. approved-only: just the latter. */
export type TrustMode = "owner" | "approved-only";

interface KnownDevice {
  /** The stable ID of the machine in Tailscale. */
  id: string;
  name: string;
  os: string;
}

export interface OwnedDevice extends KnownDevice {
  address: string;
  online: boolean;
}

export interface PendingDevice extends KnownDevice {
  /** Empty for a tagged machine. */
  login: string;
  tagged: boolean;
  tailnet: string;
  address: string;
  firstSeen: string;
  /** key-changed: approved before, with another key. same-name: a trusted device has this name too, or one that differs in the final number. */
  warning: "key-changed" | "same-name" | null;
}

export interface ApprovedDevice extends KnownDevice {
  login: string;
  approvedAt: string;
  approvedBy: string;
  /** False after the host has moved to another tailnet. */
  active: boolean;
}

export interface TrustState {
  mode: TrustMode;
  /** Null for the host itself. */
  thisDevice: string | null;
  pending: PendingDevice[];
  approved: ApprovedDevice[];
  /** Trusted without an approval, because they belong to the owner of the host. */
  owned: OwnedDevice[];
}

export interface ApproveRequest {
  id: string;
  /** What the waiting device shows. */
  code: string;
}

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

export interface TmuxKillRequest {
  deviceId: DeviceId;
  session: string;
  /** Must be literally true, set only after the user confirms in a dialog. */
  confirm: true;
}

export type AppAction = "open" | "quit";

export interface AppRequest {
  bundleId: string;
  action: AppAction;
  /** Must be literally true, set only after the user confirms in a dialog. */
  confirm: true;
  /** Also needed to quit T3 Code. Set only after a warning of its own. */
  stopThreads?: boolean;
}

export interface AgentStopRequest {
  /** CodingAgentSession.id, which holds the PID and the start time. */
  id: string;
  /** Ends the process at once. Allowed only after it was asked to stop and did not. */
  force: boolean;
  /** Must be literally true, set only after the user confirms in a dialog. */
  confirm: true;
  /** Also needed for the processes of T3 Code. Set only after a warning of its own. */
  stopThreads?: boolean;
}

export interface ActionResponse {
  ok: true;
  /** Whether the app or process runs now, a few seconds later at most. */
  running: boolean;
}

export interface T3MessageRequest {
  threadId: string;
  text: string;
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
  /** Mirrors the host Mac's pasteboard in both directions. Off until switched on; the host remembers it. */
  macSyncEnabled: boolean;
}

export type ServerEvent =
  | { type: "devices"; devices: FleetDevice[] }
  | { type: "telemetry"; telemetry: SystemTelemetry }
  | { type: "telemetry-error"; deviceId: DeviceId; code: string; message: string }
  | { type: "agents"; agents: CodingAgentSession[] }
  | { type: "t3"; t3: T3State }
  | { type: "traffic"; traffic: TrafficState }
  | { type: "clipboard"; clipboard: ClipboardState }
  /** Sent when a list of trusted or waiting devices has changed. */
  | { type: "trust"; pending: number }
  | { type: "error"; message: string };

export type ClientEvent =
  | { type: "clipboard:set"; text: string }
  | { type: "clipboard:clear" }
  | { type: "clipboard:sync"; enabled: boolean };

export type TerminalClientMessage =
  { type: "input"; data: string } | { type: "resize"; cols: number; rows: number };

export type TerminalServerMessage =
  { type: "exit"; code: number | null } | { type: "error"; message: string };
