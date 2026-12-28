import type { DeviceId } from "../../../../shared/types";

/** Opens the terminal in a project folder. */
export function TerminalLink({ host, folder }: { host: DeviceId; folder: string }) {
  return (
    <a
      className="button folder-link"
      title={folder}
      href={"#terminal/" + host + "/" + encodeURIComponent(folder)}
    >
      Terminal
    </a>
  );
}
