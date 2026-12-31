import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { AgentProvider, T3State, T3Thread, T3ThreadStatus } from "../../shared/types.ts";
import { config } from "../lib/config.ts";
import { openableFolder } from "../security/host-folder.ts";
import { serveRoutes, type ServeRoute } from "../tailscale/serve.ts";

const DEFAULT_PORT = 3773;
const LIMIT = 20;

const LIVE_RUNS = ["queued", "preparing", "starting", "running", "waiting"];

/**
 * The newest run decides the status. Threads that other threads started are
 * left out, as in T3 Code's own list. T3 Code owns this schema and may change
 * it, so every failure here means "no threads".
 */
const THREADS = `
  SELECT t.thread_id AS id, t.title, t.updated_at AS updatedAt,
    p.title AS project, p.workspace_root AS root,
    json_extract(t.payload_json, '$.worktreePath') AS worktree,
    json_extract(t.payload_json, '$.branch') AS branch,
    json_extract(t.payload_json, '$.modelSelection.instanceId') AS agent,
    json_extract(t.payload_json, '$.modelSelection.model') AS model,
    (SELECT r.status FROM orchestration_v2_projection_runs r
      WHERE r.thread_id = t.thread_id ORDER BY r.ordinal DESC LIMIT 1) AS run,
    EXISTS (SELECT 1 FROM orchestration_v2_projection_runtime_requests q
      WHERE q.thread_id = t.thread_id AND q.resolved_at IS NULL) AS asks
  FROM orchestration_v2_projection_threads t
  LEFT JOIN projection_projects p ON p.project_id = t.project_id
  WHERE t.deleted_at IS NULL AND t.archived_at IS NULL
    AND json_extract(t.payload_json, '$.lineage.relationshipToParent') IS NOT 'subagent'
  ORDER BY run IN (${LIVE_RUNS.map((run) => `'${run}'`)}) DESC, t.updated_at DESC LIMIT 200`;

/** The conversation that each thread continues, by thread. */
const CONVERSATIONS = `
  SELECT t.thread_id AS id, json_extract(p.payload_json, '$.nativeThreadRef.nativeId') AS conversation
  FROM orchestration_v2_projection_threads t
  JOIN orchestration_v2_projection_provider_threads p
    ON p.provider_thread_id = json_extract(t.payload_json, '$.activeProviderThreadId')
  WHERE t.deleted_at IS NULL AND t.archived_at IS NULL
    AND json_extract(p.payload_json, '$.nativeThreadRef.strength') = 'strong'`;

interface Row {
  id: string;
  title: string;
  updatedAt: string;
  project: string | null;
  root: string | null;
  worktree: string | null;
  branch: string | null;
  agent: string | null;
  model: string | null;
  run: string | null;
  asks: number;
}

export function threadStatus(run: string | null, asks: boolean): T3ThreadStatus {
  if (LIVE_RUNS.includes(run ?? "")) {
    return asks || run === "waiting" ? "waiting" : "running";
  }
  return run === "failed" ? "failed" : "idle";
}

export function readThreads(database: string): Row[] {
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(database, { readOnly: true, timeout: 250 });
    return db.prepare(THREADS).all() as unknown as Row[];
  } catch {
    return []; // Not installed, not running, or a different version.
  } finally {
    db?.close();
  }
}

/** Apart from the threads, which do not depend on it. */
export function readConversations(database: string): Map<string, string> {
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(database, { readOnly: true, timeout: 250 });
    const rows = db.prepare(CONVERSATIONS).all() as unknown as { id: string; conversation: string | null }[];
    return new Map(rows.flatMap((row) => (row.conversation ? [[row.id, row.conversation]] : [])));
  } catch {
    return new Map();
  } finally {
    db?.close();
  }
}

/** The names that T3 Code gives the agents it can run. People may add their own. */
const AGENTS: Record<string, { name: string; provider: AgentProvider }> = {
  claudeAgent: { name: "Claude Code", provider: "claude" },
  codex: { name: "Codex", provider: "codex" },
  cursor: { name: "Cursor", provider: "cursor" },
  grok: { name: "Grok", provider: "grok" },
  antigravity: { name: "Antigravity", provider: "antigravity" },
  opencode: { name: "OpenCode", provider: "opencode" },
  githubCopilot: { name: "GitHub Copilot", provider: "copilot" },
};

const MODELS: [RegExp, AgentProvider][] = [
  [/^claude/, "claude"],
  [/^(gpt|codex|o\d)/, "codex"],
  [/^gemini/, "gemini"],
  [/^grok/, "grok"],
  [/^composer/, "cursor"],
];

/** One agent can run models of several makers, so the model decides first. */
export function identifyThread(
  agent: string | null,
  model: string | null,
): Pick<T3Thread, "agent" | "model" | "provider"> {
  const known = agent ? AGENTS[agent] : undefined;
  const provider = MODELS.find(([pattern]) => pattern.test(model ?? ""))?.[1] ?? known?.provider ?? "other";
  const name = known?.name ?? agent;
  return { provider, ...(name && { agent: name }), ...(model && { model }) };
}

/** Finds T3 Code among the served routes, then falls back to other addresses. */
export function findT3Url(
  routes: ServeRoute[],
  port: number | null,
  fallback: string | null,
  selfDnsName: string | null,
): string | null {
  const route = routes.find((r) => r.path === "/" && r.port === (port ?? DEFAULT_PORT));
  if (route) return route.url;
  if (fallback) return fallback;
  return port && selfDnsName ? `http://${selfDnsName}:${port}` : null;
}

export function threadUrl(base: string | null, environment: string | null, id: string): string | null {
  return base && environment ? `${base}/${environment}/${encodeURIComponent(id)}` : null;
}

export async function readT3(selfDnsName: string | null): Promise<T3State> {
  const data = join(config.t3Home, "userdata");
  const [runtime, id, routes] = await Promise.all([
    readFile(join(data, "server-runtime.json"), "utf8").catch(() => ""),
    readFile(join(data, "environment-id"), "utf8").catch(() => ""),
    serveRoutes(),
  ]);
  let port: number | null = null;
  try {
    const value = Number((JSON.parse(runtime) as { port?: unknown }).port);
    if (Number.isInteger(value) && value > 0 && value < 65536) port = value;
  } catch {
    // T3 Code is not running, or never ran here.
  }
  const url = findT3Url(routes, port, config.t3Url, selfDnsName);
  const environment = /^[\w-]{1,128}$/.test(id.trim()) ? id.trim() : null;

  const database = join(data, "statev2.sqlite");
  const conversations = readConversations(database);
  const rows = readThreads(database)
    .map((row) => ({ ...row, status: threadStatus(row.run, row.asks === 1) }))
    .sort((a, b) => Number(isLive(b.status)) - Number(isLive(a.status)))
    .slice(0, LIMIT);
  const threads = await Promise.all(
    rows.map(async (row): Promise<T3Thread> => {
      const folder = await openableFolder(row.worktree ?? row.root);
      const conversation = conversations.get(row.id);
      return {
        id: row.id,
        title: row.title,
        project: row.project,
        status: row.status,
        ...identifyThread(row.agent, row.model),
        ...(conversation && { conversation }),
        lastActiveAt: row.updatedAt,
        ...(row.branch && { branch: row.branch }),
        ...(folder && { folder }),
        url: threadUrl(url, environment, row.id),
      };
    }),
  );
  return { url, threads };
}

function isLive(status: T3ThreadStatus): boolean {
  return status === "running" || status === "waiting";
}
