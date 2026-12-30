import { useState } from "react";
import { Bot } from "lucide-react";
import type { AgentProvider } from "../../../../shared/types";
import { providerNames } from "../../lib/agents";
import { marks } from "./provider-marks";

interface Props {
  provider: AgentProvider;
  /** Shows the icon of this app, as installed on the host. */
  bundleId?: string;
  title?: string;
}

/** The app's icon, or else the provider's logo, or else a plain sign. */
export function ProviderIcon({ provider, bundleId, title }: Props) {
  const [failedId, setFailedId] = useState<string>();
  const name = title || providerNames[provider];
  const mark = marks[provider];
  return (
    <span className="provider" title={name} role="img" aria-label={name}>
      {bundleId && bundleId !== failedId ? (
        <img
          key={bundleId}
          src={"/api/app-icon/" + encodeURIComponent(bundleId)}
          alt=""
          onError={() => setFailedId(bundleId)}
        />
      ) : mark ? (
        <svg
          viewBox="0 0 24 24"
          fill={mark.color ?? "currentColor"}
          fillRule={mark.fillRule ?? "evenodd"}
          aria-hidden="true"
        >
          <path d={mark.path} />
        </svg>
      ) : (
        <Bot aria-hidden="true" />
      )}
    </span>
  );
}
