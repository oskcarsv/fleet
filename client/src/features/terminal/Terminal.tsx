import { useState } from "react";
import type { MacId } from "../../lib/devices";
import { SessionPicker } from "./SessionPicker";
import { Shell } from "./Shell";

interface Props {
  device: MacId;
  dark: boolean;
  /** Opens a shell there at once instead of asking for a session. */
  folder?: string;
  clearFolder?: () => void;
}

export default function Terminal({ device, dark, folder, clearFolder }: Props) {
  // An empty name is a plain shell. A new object connects again.
  const [connection, setConnection] = useState(folder ? { session: "" } : undefined);
  const start = (session: string) => setConnection({ session });
  if (!connection) return <SessionPicker device={device} start={start} />;
  return (
    <Shell
      device={device}
      dark={dark}
      folder={folder}
      connection={connection}
      reconnect={() => start(connection.session)}
      leave={() => (folder ? clearFolder?.() : setConnection(undefined))}
    />
  );
}
