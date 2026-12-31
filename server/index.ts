import type { Server } from "node:http";
import { isIPv4 } from "node:net";
import { createApp } from "./app.ts";
import { config } from "./lib/config.ts";
import { ownMacs } from "./lib/mac-address.ts";
import { rememberMac } from "./lib/settings.ts";

const app = createApp();
const servers = new Map<string, Server>();
const failed = new Map<string, string>();

function listen(host: string): Promise<void> {
  return new Promise((resolve) => {
    const server = app.createServer();
    server.once("error", (error) => {
      if (failed.get(host) !== error.message) console.error(`Cannot listen on ${host}: ${error.message}`);
      failed.set(host, error.message);
      resolve();
    });
    server.listen(config.port, host, () => {
      failed.delete(host);
      servers.set(host, server);
      const shown = host.includes(":") ? `[${host}]` : host;
      console.log(`Fleet is listening on http://${shown}:${config.port}`);
      resolve();
    });
  });
}

function wantedHosts(): string[] {
  return config.hosts ?? ["127.0.0.1", ...app.network.selfIps.filter((ip) => isIPv4(ip))];
}

/** Tailscale may come up after login or change its address, so keep checking. */
async function syncListeners(): Promise<void> {
  const wanted = wantedHosts();
  for (const [host, server] of servers) {
    // An empty address list means Tailscale is briefly unavailable, not gone.
    if (!wanted.includes(host) && app.network.selfIps.length > 0) {
      servers.delete(host);
      server.close();
    }
  }
  await Promise.all(wanted.filter((host) => !servers.has(host)).map(listen));
}

await app.start();
await syncListeners();
if (servers.size === 0) process.exit(1); // launchd starts it again.
for (const mac of ownMacs()) rememberMac(app.network.hostDevice.id, mac);

setInterval(() => {
  app.network
    .refresh()
    .then(syncListeners)
    .catch((error: unknown) => console.error("listener check failed:", error));
}, 30_000);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    // Connections that carry a file need a moment to end their SSH as well.
    const stopped = Promise.all([app.stop(), new Promise((resolve) => setTimeout(resolve, 200))]);
    for (const server of servers.values()) {
      server.close();
      server.closeAllConnections();
    }
    void stopped.finally(() => process.exit(0));
  });
}
