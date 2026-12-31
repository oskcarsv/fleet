import { connect, type Socket } from "node:net";
import { createWebSocketStream, type WebSocket } from "ws";
import type { FleetDevice } from "../../shared/types.ts";
import { config } from "../lib/config.ts";

/** Far more than anyone needs. Stops a page that keeps connecting. */
const MAX_SCREENS = 16;
/** Notices a Mac that has gone without a word. */
const KEEP_ALIVE_MS = 30_000;

const screens = new Set<Socket>();

/** Pipes a WebSocket to its own connection to macOS Screen Sharing. The Mac does the authentication. */
export function proxyVnc(ws: WebSocket, device: FleetDevice, port = config.vncPort): void {
  if (!device.online || (!device.isHost && !device.tailscaleIp)) {
    ws.close(4503, `${device.name} is offline`);
    return;
  }
  if (screens.size >= MAX_SCREENS) {
    ws.close(4503, "Too many remote screens are open");
    return;
  }
  const socket = connect({
    host: device.isHost ? "127.0.0.1" : device.tailscaleIp,
    port,
    noDelay: true,
    keepAlive: true,
    keepAliveInitialDelay: KEEP_ALIVE_MS,
  });
  screens.add(socket);
  let connected = false;
  const timer = setTimeout(() => socket.destroy(new Error("timeout")), 8000);
  const stream = createWebSocketStream(ws);
  stream.on("error", () => socket.destroy());
  // The Mac stays signed in as long as this connection lives. The stream closes only after the Mac has ended its side.
  ws.on("close", () => socket.destroy());
  socket.on("connect", () => {
    connected = true;
    clearTimeout(timer);
    stream.pipe(socket).pipe(stream);
  });
  socket.on("error", () => {
    if (!connected) ws.close(4502, `Screen Sharing is not reachable on ${device.name}`);
  });
  socket.on("close", () => {
    screens.delete(socket);
    clearTimeout(timer);
    if (connected) stream.end();
  });
}
