import type { ReactNode } from "react";
import { Bot, Folder, LayoutGrid, Monitor, SquareTerminal } from "lucide-react";
import type { FleetDevice } from "../../../shared/types";
import { tabs, type Page } from "../lib/route";

const icons = { Fleet: LayoutGrid, Screen: Monitor, Terminal: SquareTerminal, Files: Folder, Agents: Bot };

interface Props {
  current: Page;
  /** Connection to the server, "Live" when it works. */
  status: string;
  host?: FleetDevice;
  /** Shown at the end of the sidebar. */
  children: ReactNode;
}

/** Sidebar on wide screens, tab bar at the bottom on small ones. */
export function Navigation({ current, status, host, children }: Props) {
  const known = status === "Live" ? host : undefined;
  return (
    <nav>
      <strong>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <path fill="currentColor" d="M1 1h14v3H1zM1 6h3v9H1zM6 6h7v3H6zM6 11h3v3H6z" />
        </svg>
        Fleet
      </strong>
      {tabs.map((page) => {
        const Icon = icons[page];
        return (
          <a key={page} href={"#" + page.toLowerCase()} aria-current={current === page ? "page" : undefined}>
            <Icon />
            {page}
          </a>
        );
      })}
      <footer>
        <div>
          <span className={known?.online ? "good" : ""}>
            {host?.name || "Host"} {known ? (known.online ? "online" : "offline") : ""}
          </span>
          <small>{status}</small>
        </div>
        <div className="row">{children}</div>
      </footer>
    </nav>
  );
}
