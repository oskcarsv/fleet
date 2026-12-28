# Fleet

Personal Tailscale fleet web dashboard & PWA for managing 4 Apple devices:

- **Mac mini** (e.g. `your-mac-mini.tailnet.ts.net`) — Always-on host & primary compute node
- **MacBook Air** (e.g. `your-macbook-air.tailnet.ts.net`) — Portable macOS workstation
- **iPad Air (M3)** (e.g. `your-ipad.tailnet.ts.net`) — Tablet client
- **iPhone 17 Pro** (e.g. `your-iphone.tailnet.ts.net`) — Mobile client

Fleet finds the devices in `tailscale status --json`: a device matches when its Tailscale machine name (or else its host name) contains "mac mini", "macbook air", "ipad" or "iphone", with or without spaces and hyphens. Rename a machine in the Tailscale admin console if it is missing.

## Architecture

- **Host:** Runs locally on the Mac mini, bound strictly to the Tailscale interface and `127.0.0.1`.
- **Zero third-party servers:** Uses Tailscale + native macOS SSH and Screen Sharing (VNC).
- **PWA-first:** Designed to be added to the iPhone and iPad Home Screen via Safari over Tailscale HTTPS.

See [SPEC.md](./SPEC.md) for the full product & technical specification and [AGENTS.md](./AGENTS.md) for repository conventions.

## Run it

Needs Node.js 26+, Tailscale, the Xcode command line tools (for `/usr/bin/python3`) and, for sessions, `tmux`.

```bash
npm install
npm run build     # type-checks everything, then builds the client
npm start         # http://127.0.0.1:4848 and http://<tailscale-ip>:4848
```

| Command | Purpose |
|---|---|
| `npm run dev` | Server with reload plus the Vite dev server on `127.0.0.1:5173` |
| `npm test` | Test suite |
| `npm run check` | Type checks only |
| `ops/install-launchd.sh install` | Start Fleet at login and keep it running |
| `ops/tailscale-serve.sh enable` | HTTPS for the tailnet on port 8443 |

Use the HTTPS address on the iPhone and iPad. Installing the PWA offline shell, signing in to Remote Screen and direct clipboard access all need a secure connection.

## Set up the Macs

- **Screen:** turn on Screen Sharing on both Macs. Sign in with a macOS user name and password; Fleet does not store them.
- **MacBook Air:** turn on Remote Login and authorize the Mac mini's SSH key. Telemetry, files and `tmux` lists need key login; the terminal can also ask for a password.
- **Restart:** macOS may ask once for permission to control System Events.
- **Files:** macOS may block folders such as Documents until Node.js is allowed under Privacy & Security.

## Settings

All optional, as environment variables. The LaunchAgent installer copies the ones that are set when it runs.

| Variable | Default | Meaning |
|---|---|---|
| `FLEET_PORT` | `4848` | Port |
| `FLEET_HOST` | loopback and the Tailscale IPv4 | Comma-separated bind addresses; only loopback and Tailscale IPs are accepted |
| `FLEET_FILES_ROOT` | home folder | Folder that the file browser cannot leave |
| `FLEET_AIR_SSH_USER` | current user | User name on the MacBook Air |
| `FLEET_AIR_MAC` | learned while it is online | MAC address for Wake-on-LAN |
| `FLEET_T3_HOME` | `~/.t3` | T3 Code's folder, read only, for the thread list |
| `FLEET_T3_URL` | found through `tailscale serve` | Address of T3 Code when it is not served by this Mac |

Fleet has no login: every device on the tailnet gets a shell as the user running it. Read [ops/SECURITY_CHECKLIST.md](./ops/SECURITY_CHECKLIST.md) first.
