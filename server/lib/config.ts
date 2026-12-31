import { readFileSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { isAllowedBindAddress } from "../security/ip.ts";

function parsePort(raw: string | undefined): number {
  if (!raw) return 4848;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`FLEET_PORT must be a port number, got "${raw}"`);
  }
  return port;
}

function parseHosts(raw: string | undefined): string[] | null {
  if (!raw?.trim()) return null;
  const hosts = raw
    .split(",")
    .map((h) => h.trim())
    .filter(Boolean);
  for (const host of hosts) {
    if (!isAllowedBindAddress(host)) {
      throw new Error(`FLEET_HOST may only contain loopback or Tailscale IPs, got "${host}"`);
    }
  }
  return hosts;
}

function parseMac(raw: string | undefined): string | null {
  if (!raw) return null;
  if (!/^[0-9a-f]{2}(:[0-9a-f]{2}){5}$/i.test(raw)) {
    throw new Error("FLEET_AIR_MAC must look like aa:bb:cc:dd:ee:ff");
  }
  return raw.toLowerCase();
}

function parseSshUser(raw: string | undefined): string {
  const user = raw || userInfo().username;
  // A leading dash would be read by ssh as an option.
  if (!/^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(user)) {
    throw new Error("FLEET_AIR_SSH_USER is not a valid user name");
  }
  return user;
}

function parseUrl(raw: string | undefined): string | null {
  if (!raw) return null;
  const url = URL.canParse(raw) ? new URL(raw) : null;
  if (!url || !/^https?:$/.test(url.protocol) || url.username || url.password) {
    throw new Error("FLEET_T3_URL must be an http(s) address without credentials");
  }
  return (url.origin + url.pathname).replace(/\/+$/, "");
}

const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as {
  version: string;
};

export const config = {
  version: pkg.version,
  port: parsePort(process.env.FLEET_PORT),
  /** null means auto: loopback plus this Mac's Tailscale IPv4. */
  hosts: parseHosts(process.env.FLEET_HOST),
  filesRoot: process.env.FLEET_FILES_ROOT || homedir(),
  /** Explicit override only: the other Mac's home directory may differ. */
  remoteFilesRoot: process.env.FLEET_FILES_ROOT || null,
  airSshUser: parseSshUser(process.env.FLEET_AIR_SSH_USER),
  airMac: parseMac(process.env.FLEET_AIR_MAC),
  /** Settings of this installation. Kept outside the repository. */
  localFile:
    process.env.FLEET_CONFIG || join(homedir(), "Library", "Application Support", "fleet", "config.json"),
  /** T3 Code's own folder. Fleet reads its database and runs its `t3` command. */
  t3Home: process.env.FLEET_T3_HOME || join(homedir(), ".t3"),
  /** Used when `tailscale serve` has no route to T3 Code. */
  t3Url: parseUrl(process.env.FLEET_T3_URL),
  clientDir: fileURLToPath(new URL("../../client/dist/", import.meta.url)),
  vncPort: 5900,
  maxUploadBytes: 10 * 1024 ** 3,
};
