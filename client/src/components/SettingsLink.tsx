import { Settings } from "lucide-react";

/** Drawn in the sidebar and in the header, like the theme button. */
export function SettingsLink({ current, pending }: { current: boolean; pending: number }) {
  const label = "Settings" + (pending ? `. ${pending} waiting for approval` : "");
  return (
    <a
      className="theme"
      href="#settings"
      title={label}
      aria-label={label}
      aria-current={current ? "page" : undefined}
    >
      <Settings />
      {pending > 0 && <i />}
    </a>
  );
}
