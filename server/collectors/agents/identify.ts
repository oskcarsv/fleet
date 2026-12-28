import { basename } from "node:path";
import type { CodingAgentSession } from "../../../shared/types.ts";

export interface AgentKind {
  provider: CodingAgentSession["provider"];
  name: string;
  /** A desktop app or server, as opposed to an agent in a terminal. */
  app: boolean;
}

export function identifyAgent(command: string): AgentKind | null {
  // App bundle paths contain spaces, so match them before splitting arguments.
  const app = /^\/.*?\/(T3 Code[^/]*|Claude|Codex|Antigravity)\.app\/Contents\/MacOS\/[^/]+$/.exec(
    command.replace(/ --?\w.*$/, ""),
  )?.[1];
  if (app) {
    const provider = app.startsWith("T3") ? "t3" : (app.toLowerCase() as AgentKind["provider"]);
    return { provider, name: `${app} app`, app: true };
  }
  const words = command.split(/\s+/);
  let program = basename(words[0] ?? "");
  if (/^(node|bun|deno)$/.test(program)) {
    const script = words.slice(1).find((word) => !word.startsWith("-")) ?? "";
    program = /@anthropic-ai\/claude-code/.test(script)
      ? "claude"
      : basename(script).replace(/\.[cm]?js$/, "");
  }
  switch (program) {
    case "t3":
      return { provider: "t3", name: "T3 Code server", app: true };
    case "claude":
      return { provider: "claude", name: "Claude Code", app: false };
    case "codex":
      return { provider: "codex", name: "Codex", app: false };
    case "agy":
    case "antigravity":
      return { provider: "antigravity", name: "Antigravity", app: false };
    case "gemini":
      return { provider: "other", name: "Gemini CLI", app: false };
    case "cursor-agent":
      return { provider: "other", name: "Cursor Agent", app: false };
    case "opencode":
      return { provider: "other", name: "OpenCode", app: false };
    case "aider":
      return { provider: "other", name: "Aider", app: false };
    default:
      return null;
  }
}

/** Command lines can carry credentials, which must not reach the browser. */
export function redactCommand(command: string): string {
  return command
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
    .replace(/(\w+:\/\/[^\s:/@]+:)[^\s@]+@/g, "$1[redacted]@")
    .slice(0, 300);
}
