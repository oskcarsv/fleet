import { connect } from "node:net";
import { createWebSocketStream, type WebSocket } from "ws";
import type { FleetDevice } from "../../shared/types.ts";
import { config } from "../lib/config.ts";

/** Pipes a WebSocket to macOS Screen Sharing. The Mac does the authentication. */
export function proxyVnc(ws: WebSocket, device: FleetDevice): void {
  if (!device.online || (!device.isHost && !device.tailscaleIp)) {
    ws.close(4503, `${device.name} is offline`);
    return;
  }
  const socket = connect({
    host: device.isHost ? "127.0.0.1" : device.tailscaleIp,
    port: config.vncPort,
    noDelay: true,
  });
  let connected = false;
  const timer = setTimeout(() => socket.destroy(new Error("timeout")), 8000);
  const stream = createWebSocketStream(ws);
  stream.on("error", () => socket.destroy());
  stream.on("close", () => socket.destroy());
  socket.on("connect", () => {
    connected = true;
    clearTimeout(timer);
    stream.pipe(socket).pipe(stream);
  });
  socket.on("error", () => {
    if (!connected) ws.close(4502, `Screen Sharing is not reachable on ${device.name}`);
  });
  socket.on("close", () => {
    clearTimeout(timer);
    if (connected) stream.end();
  });
}
