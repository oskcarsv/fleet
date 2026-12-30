import type { AgentProvider, T3Thread } from "../../../shared/types.ts";

export const providerNames: Record<AgentProvider, string> = {
  t3: "T3 Code",
  claude: "Claude",
  codex: "OpenAI",
  gemini: "Gemini",
  grok: "Grok",
  cursor: "Cursor",
  copilot: "GitHub Copilot",
  antigravity: "Antigravity",
  opencode: "OpenCode",
  other: "Other",
};

const descriptions: [RegExp, string][] = [
  [
    /^T3 Code server/,
    "Backend that lets your phone and laptop use T3 Code over Tailscale. Keep it on; it runs the threads above.",
  ],
  [/^T3 Code.* app$/, "The T3 Code window open on this Mac."],
  [/^Antigravity app$/, "Google’s coding app, open on this Mac."],
  [/ app$/, "Desktop app, open on this Mac."],
  [/^Claude Code$/, "Anthropic’s coding agent, working in one folder."],
  [/^Codex$/, "OpenAI’s coding agent."],
  [/^Gemini CLI$/, "Google’s coding agent for the terminal."],
  [/^Antigravity$/, "Google’s coding agent, without its window."],
  [/^Grok$/, "xAI’s coding agent."],
  [/^GitHub Copilot CLI$/, "GitHub’s coding agent for the terminal."],
  [/^OpenCode$/, "Open-source coding agent for the terminal."],
  [/^Cursor Agent$/, "Cursor’s coding agent, without the editor."],
];

/** One line on what a process is for. */
export const describeProcess = (name: string) =>
  descriptions.find(([pattern]) => pattern.test(name))?.[1] ?? "Coding agent.";

export const isLive = (thread: Pick<T3Thread, "status">) =>
  thread.status === "running" || thread.status === "waiting";

interface Conversing {
  id: string;
  conversation?: string | undefined;
}

/**
 * Pairs a thread with its process, by thread id. Only the conversation on the
 * command line proves it: several agents can work in the same folder.
 */
export function linkProcesses(threads: Conversing[], agents: Conversing[]): Map<string, string> {
  const links = new Map<string, string>();
  for (const { id, conversation } of threads) {
    const found = conversation ? agents.filter((a) => a.conversation === conversation) : [];
    const claims = threads.filter((thread) => thread.conversation === conversation);
    if (found.length === 1 && claims.length === 1) links.set(id, found[0]!.id);
  }
  return links;
}
