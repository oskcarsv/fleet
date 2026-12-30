import { SquareTerminal } from "lucide-react";
import type { DeviceId } from "../../../../shared/types";

/** Opens the terminal in a project folder. */
export function TerminalLink({ host, folder }: { host: DeviceId; folder: string }) {
  return (
    <a
      className="button"
      title={"Terminal in " + folder}
      aria-label={"Open a terminal in " + folder}
      href={"#terminal/" + host + "/" + encodeURIComponent(folder)}
    >
      <SquareTerminal />
    </a>
  );
}
