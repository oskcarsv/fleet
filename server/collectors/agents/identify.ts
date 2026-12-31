import { basename } from "node:path";
import type { CodingAgentSession } from "../../../shared/types.ts";

export interface AgentKind {
  provider: CodingAgentSession["provider"];
  name: string;
  /** A desktop app or server, as opposed to an agent in a terminal. */
  app: boolean;
  /** Bundle identifier of the app that it is or belongs to. */
  bundleId?: string;
}

const APPS: Record<string, Pick<AgentKind, "provider"> & { bundleId: string }> = {
  "T3 Code": { provider: "t3", bundleId: "com.t3tools.t3code" },
  Claude: { provider: "claude", bundleId: "com.anthropic.claudefordesktop" },
  Codex: { provider: "codex", bundleId: "com.openai.codex" },
  Antigravity: { provider: "antigravity", bundleId: "com.google.antigravity" },
  Cursor: { provider: "cursor", bundleId: "com.todesktop.230313mzl4w4u92" },
};

export function identifyAgent(command: string): AgentKind | null {
  // App bundle paths contain spaces, so match them before splitting arguments.
  const app = /^\/.*?\/(T3 Code[^/]*|Claude|Codex|Antigravity|Cursor)\.app\/Contents\/MacOS\/[^/]+$/.exec(
    command.replace(/ --?\w.*$/, ""),
  )?.[1];
  if (app) {
    return { ...APPS[app.startsWith("T3 Code") ? "T3 Code" : app]!, name: `${app} app`, app: true };
  }
  const words = command.split(/\s+/);
  let program = basename(words[0] ?? "");
  if (/^(node|bun|deno)$/.test(program)) {
    const at = words.findIndex((word, i) => i > 0 && !word.startsWith("-"));
    // What follows these is code, not the name of a script.
    if (words.slice(1, at).some((word) => /^(-e|-p|-pe|--eval|--print)(=|$)/.test(word))) return null;
    const script = words[at] ?? "";
    program = /@anthropic-ai\/claude-code/.test(script)
      ? "claude"
      : basename(script).replace(/\.[cm]?js$/, "");
  }
  switch (program) {
    case "t3":
      // The same program also sends messages, for Fleet and for agents.
      if (words.includes("thread")) return null;
      return { provider: "t3", name: "T3 Code server", app: true, bundleId: APPS["T3 Code"]!.bundleId };
    case "claude":
      return { provider: "claude", name: "Claude Code", app: false };
    case "codex":
      return { provider: "codex", name: "Codex", app: false };
    case "agy":
    case "antigravity":
      return { provider: "antigravity", name: "Antigravity", app: false };
    case "gemini":
      return { provider: "gemini", name: "Gemini CLI", app: false };
    case "grok":
      return { provider: "grok", name: "Grok", app: false };
    case "cursor-agent":
      return { provider: "cursor", name: "Cursor Agent", app: false };
    case "opencode":
      return { provider: "opencode", name: "OpenCode", app: false };
    case "copilot":
      return { provider: "copilot", name: "GitHub Copilot CLI", app: false };
    case "aider":
      return { provider: "other", name: "Aider", app: false };
    default:
      return null;
  }
}

/** The conversation that a command line resumes or starts, unless it continues as a copy. */
export function conversationId(command: string): string | undefined {
  if (/\s--fork-session\b/.test(command)) return;
  return /\s--(?:resume|session-id)[= ]([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?=\s|$)/.exec(
    command,
  )?.[1];
}

/** Longer command lines only take time: the browser gets 300 characters. */
const MAX_COMMAND = 4000;

/** Command lines can carry credentials, which must not reach the browser. */
export function redactCommand(command: string): string {
  // The @ hides a password in an address that was cut before its own @.
  const text = command.length > MAX_COMMAND ? command.slice(0, MAX_COMMAND) + "@" : command;
  return text
    .replace(
      /((?:^|\s)-{1,2}[\w-]*(?:token|secret|password|passwd|api-?key|auth|credential)[\w-]*[= ])("[^"]*"|'[^']*'|\S+)/gi,
      "$1[redacted]",
    )
    .replace(
      /(\b\w*(?:token|secret|password|passwd|api_?key)\w*["']?\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s,}]+)/gi,
      "$1[redacted]",
    )
    .replace(/\bBearer\s+\S+/gi, "Bearer [redacted]")
    .replace(/\b(?:sk|pk|ghp|gho|github_pat|xox[a-z]|tskey)[-_][\w-]{8,}/g, "[redacted]")
    .replace(/(\b\w+:\/\/[^\s:/@]+:)[^\s@]+@/g, "$1[redacted]@")
    .slice(0, 300);
}
