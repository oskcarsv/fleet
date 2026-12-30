import type { AgentProvider } from "../../../../shared/types";
import { providerNames } from "../../lib/agents";

// Drawn for Fleet. They are neutral signs on purpose, not the companies' logos.
const marks: Record<AgentProvider, string> = {
  t3: "M3 7l9-4 9 4-9 4z M3 12l9 4 9-4 M3 17l9 4 9-4",
  claude: "M12 4v16 M5.1 8l13.8 8 M18.9 8L5.1 16",
  codex: "M8 6l-6 6 6 6 M16 6l6 6-6 6 M13.5 4l-3 16",
  gemini: "M12 3c1 5.5 3.5 8 9 9-5.5 1-8 3.5-9 9-1-5.5-3.5-8-9-9 5.5-1 8-3.5 9-9z",
  grok: "M17 7a7 7 0 1 0 0 10 M20 4L9.5 14.5",
  cursor: "M5 4l15 6.5-6.5 2.5L11 20z",
  antigravity: "M4 19l8-14 8 14 M8.5 19l3.5-6 3.5 6",
  other: "M12 3l8 4.5v9L12 21l-8-4.5v-9z",
};

export function ProviderIcon({ provider, title }: { provider: AgentProvider; title?: string }) {
  const name = title || providerNames[provider];
  return (
    <span className="provider" title={name} role="img" aria-label={name}>
      <svg
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <path d={marks[provider]} />
      </svg>
    </span>
  );
}
