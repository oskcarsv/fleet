# Fleet — Product & Technical Specification

## 1. Vision & Scope
**Fleet** is a personal, self-hosted web dashboard (PWA-ready for iPhone & iPad "Add to Home Screen") running on an always-on **Mac mini** over **Tailscale**. It unifies remote monitoring, screen control, terminal access, file/clipboard sharing, and coding-agent visibility across 4 Apple devices:

| Device | Tailscale DNS (example) | OS | Role |
|---|---|---|---|
| **Mac mini** | `your-mac-mini.tailnet.ts.net` | macOS | Always-on host, T3 Code & agents hub, VNC/SSH target |
| **MacBook Air** | `your-macbook-air.tailnet.ts.net` | macOS | Secondary macOS node, VNC/SSH/telemetry target |
| **iPad Air (M3)** | `your-ipad.tailnet.ts.net` | iOS | Tablet PWA client, file & clipboard peer |
| **iPhone 17 Pro** | `your-iphone.tailnet.ts.net` | iOS | Primary mobile PWA client, file & clipboard peer |

> Note: Device discovery must read live from `tailscale status --json` (fallback: `/Applications/Tailscale.app/Contents/MacOS/Tailscale status --json`) rather than hardcoding IPs, matching devices dynamically by DNSName (HostName only for the host itself) while gracefully handling offline peers. This decides what is shown and which Macs Fleet connects to, limited to machines of the host's Tailscale user. Who may use Fleet is a separate question: see Module 7.

## 2. Visual Design & UX
- **Aesthetic:** Quiet and monochrome, close to native Apple interfaces. Flat surfaces and thin borders; no gradients, glows or decoration.
- **Themes:** Automatic + manual **Light & Dark mode**.
- **Typography:** Clean Apple system font stack (`-apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", sans-serif`) with monospace (`"SF Mono", ui-monospace`) for telemetry and terminal views.
- **Responsive Navigation:**
  - **Mobile (iPhone / narrow iPad):** Fixed bottom tab bar with safe-area padding (`env(safe-area-inset-bottom)`) for 5 tabs: *Fleet*, *Screen*, *Terminal*, *Files*, *Agents*.
  - **Desktop (Mac mini / MacBook Air / landscape iPad):** Left sidebar with live host status indicator.
- **PWA:** Full `manifest.webmanifest`, Apple touch icon, `apple-mobile-web-app-capable`, `viewport-fit=cover`, and offline shell caching.

## 3. Core Modules

### Module 1: Fleet Overview
- Live Tailscale mesh status parsed from `tailscale status --json`: online/offline badge, Tailscale IPv4, DNS name, OS, last seen, and optional latency ping.
- Live system telemetry for **Mac mini** (local) and **MacBook Air** (over SSH when online):
  - CPU usage %, memory used/total, disk used/total, uptime, battery % + charging state (MacBook Air), and top processes by CPU/RAM.
  - While SSH on the MacBook Air is closed, its card asks to enable Remote Login. Live data appears by itself once SSH answers.
- **Tailscale traffic:** a small map of the devices around the host, and for each online device the path (*Direct*, *Relay* or *Idle*), the current rate, a short graph and the totals. `GET /api/traffic` and the `traffic` event derive this from the byte counters in `tailscale status --json`, sampled every 3 seconds while someone is watching. The last 40 samples stay in memory. No IPs or host names are returned.
- Quick power actions for Mac mini and MacBook Air: **Lock Screen**, **Sleep**, **Restart**, and **Wake-on-LAN** (with confirmation dialog before execution).

- **Activity:** the second view of this section lists all devices at once, whatever the selector says, with its own filter by machine. Macs show CPU, memory, disk, uptime, latency and network. The iPhone and iPad say that they have no telemetry and show their connection only. The browser remembers which view was open.

### Device selector
- One selector in the header of every section, with a line icon per kind of device and an online dot. The choice is kept in the browser (`localStorage`), and links that name a device change it. An unknown or removed device falls back to the host.
- The selected device comes first in the overview. A section that it does not have says so and offers the devices that do. Agents and services exist for the host only.

### Module 2: Remote Screen (VNC over WebSocket)
- View and control **Mac mini** and **MacBook Air** screens in-browser via a WebSocket-to-TCP proxy targeting macOS Screen Sharing (port `5900`).
- Client uses `@novnc/novnc` (or clean RFB canvas) with scaling/fit modes.
- **Signing in:** every connection asks for the macOS user name and password. Fleet drops them once macOS has answered, never fills them in and never sends them by itself. Each browser has its own connection to the Mac, which ends with it.
- **Watch / Take control:** touch devices start by watching, which sends nothing to the Mac. Taking control is one tap and stays visible.
- **Touch trackpad:** below the picture (drag to move, tap to click, double tap to double-click or drag, two-finger tap to right-click, two-finger drag to scroll).
- **Picture:** pinch to zoom, drag to pan, and one tap on *Fit*. These gestures belong to the picture and the pointer gestures to the trackpad, so they never mix.
- **Keys:** `⌘`, `Esc`, `Tab`, `Space`, arrows, `⌫` and `Return`, live typing with the device's keyboard, and a searchable palette of macOS commands. All need control.
- **Pointer:** the shape that the Mac sends, or this computer's own arrow when it sends none or an empty one. It is never hidden.
- **Computer keyboard:** keys go to the Mac while the picture has the focus, which it gets on connecting, on a click and when the pointer moves over it, but never from a text field or dialog. *Capture keyboard* adds the shortcuts that browsers reserve, through full screen and the Keyboard Lock API, until Esc is held, full screen ends, the user only watches or the connection closes. Keys whose release gets lost are let go. Closing the tab while in control asks first.
- **Layouts:** *Screen only*, *Trackpad below* (picture above, trackpad and keys below; touch devices) and *With terminal* (side by side, stacked below 750 px). Chosen in the toolbar and kept in `localStorage`. Changing the layout does not end the connection.
- **Click buttons:** a floating bar with *Click*, *Double-click* and *Right-click* at the pointer's position, on touch devices in control. It can be dragged and folded, and the browser remembers both.
- **Landscape:** the picture takes the full height, with the controls at the sides.
- **Clipboard:** *Send to Mac* and *Get from Mac* for the Mac on screen, with private items left out by default.

### Module 3: Browser Terminal (SSH/PTY over WebSocket)
- Interactive `xterm.js` terminal connected via WebSocket to local PTY (Mac mini) or SSH (MacBook Air).
- **Regular terminal:** one tap, and it ends when the user leaves.
- **Sessions (`tmux`):** keep running on the Mac and open from any device. List, *Attach*, *Kill* (`POST /api/tmux/kill`, asks first) and *New session* with an optional name; without one it becomes `session-N`. A new session never attaches to an existing one of the same name.
- **Mobile Shortcut Bar:** `Esc`, `Tab`, `Ctrl`, `Ctrl+C`, `Ctrl+D`, arrows, and common `tmux` prefix shortcuts.

### Module 4: Files & Shared Clipboard
- **File Browser:** Browse, preview (text/code/images/PDF), upload, and download files on Mac mini (and MacBook Air when reachable), jailed strictly to configured safe roots (default `$HOME`) with path-traversal protection.
- **Shared Clipboard:** Instant in-memory shared clipboard synced across all 4 devices over WebSocket — paste text/links/snippets from iPhone and copy on Mac mini (and vice versa), with optional sync to macOS `pbcopy`/`pbpaste` on the Mac mini, remembered in the local settings.

### Module 5: T3 Code & Coding Agents Monitor
- Live panel inspecting active **T3 Code**, **Codex**, **Claude**, **Antigravity**, and coding agent processes/sessions running on the Mac mini.
- Threads and processes are listed as running first and idle below, with the logo of the model's maker or the agent. Logos are vendored from LobeHub Icons (MIT, see NOTICE.md).
- Apps show their own icon. `GET /api/app-icon/:bundleId` accepts a fixed list of bundle identifiers, finds the app in the app folders, converts its `.icns` with `sips` and keeps the PNG in memory for an hour. Without an icon the interface falls back to the logo, then to a plain sign.
- Each process says in one line what it is for.
- A thread is linked to its process only when the conversation id that T3 Code stored is on the command line of exactly one process. Nothing is guessed from folders.
- Shows agent/process name, working directory or project, CPU/memory, uptime, and an **Active / Idle / Possibly Stalled** indicator so you can check from iPhone if a coding agent is still making progress or got stuck.
- **Open T3 Code** links to the address found in `tailscale serve status --json`. Active and recent T3 Code threads come from its local database, opened read-only; without it the list is empty.
- **Apps:** *Open* and *Quit* for the apps on a fixed list (`GET` and `POST /api/apps`). Quitting asks the app, as its own menu does, so it can still save; Fleet never forces it.
- **Stop:** `POST /api/agents/stop` sends SIGTERM to a process of this list, and SIGKILL only when it survived that and after a second confirmation. The server reads the process again and compares PID, start time and a fingerprint of the full command. It refuses Fleet and its parents, and asks for an extra confirmation for T3 Code.
- **Message:** `POST /api/t3/message` hands the text to T3 Code's own command, `t3 thread send`. A thread that is working gets it as its next turn. Interrupting a turn is not offered: T3 Code has no command for it, only a private protocol that needs broad, long-lived access. Open the thread in T3 Code for that.
- Agents and threads with a project folder inside the files root can open the Terminal there. The folder is checked by the path jail and used only as the working directory.

### Module 6: Services
- `GET /api/services` lists the HTTPS routes of `tailscale serve` and the development ports (3000–9999) that programs listen on, without the parts of macOS. Served ports open from any device; the others show their local address.

### Module 7: Device Trust
- Identity comes from `tailscale whois` for the address of the connection: node ID, node key, tailnet, owner. Names and headers never count.
- `owner` (default) trusts the untagged devices of the host's Tailscale user in the same tailnet. `approved-only` trusts approved devices only. Loopback on the host is always trusted.
- Other devices get a page with a pairing code instead of the app, and `403` with `approval_required` from the API.
- **Settings → Devices:** waiting devices (*Approve* with the code, *Deny*), approved ones (*Revoke*), the owner's own ones (read only) and the mode. `GET /api/trust`, and `POST /api/trust/approve`, `/deny`, `/revoke` and `/mode`. The `trust` event says how many devices wait.
- Revoking or losing trust ends the open connections of the device.
- Approvals are kept in `trust.json` next to the local settings.

## 4. Directory Structure
```
fleet/
├── shared/types.ts       # API and WebSocket contract, used by both sides
├── server/
│   ├── index.ts          # Entry: listeners, signals
│   ├── app.ts            # Puts guard, routes and sockets together
│   ├── pty_bridge.py     # Pseudo-terminal for the browser terminal
│   ├── http/             # Request guard, body and response helpers, static files
│   ├── routes/           # JSON API and WebSocket routes per area
│   ├── collectors/       # Telemetry, agents, T3 Code, services, traffic, tmux
│   ├── services/         # Files, clipboard, power, wake, apps, processes, T3 messages, terminal, tmux, screen, live events
│   ├── security/         # IP rules, path jail
│   ├── trust/            # Who may use Fleet: identity, approvals, open sessions, waiting page
│   ├── tailscale/        # CLI, status and serve parsing, device state
│   └── lib/              # Configuration, settings, processes, SSH, rate limit, errors
├── client/src/
│   ├── features/         # overview, activity, traffic, workspace, services, remote-screen, terminal, files, agents, settings
│   ├── components/       # Shared interface parts
│   ├── hooks/            # Data, connections, gestures, keyboard
│   ├── lib/              # API client, formatting, key codes
│   └── styles/           # Tokens, base and one style sheet per area
├── ops/                  # LaunchAgent, Tailscale Serve helper, security checklist
└── tests/                # Unit, API, script and browser tests
```

## 5. Security & Networking
- Binds strictly to Tailscale IP (auto-detected) and/or `127.0.0.1` (default port `4848`).
- Rejects non-Tailscale / non-loopback client IPs (`100.64.0.0/10`, `127.0.0.0/8`, `::1`, `fd7a:115c:a1e0::/48`).
- Admits only trusted devices (Module 7), and checks `Host` and `Origin`.
- Zero third-party servers, zero hardcoded secrets, environment variables only for optional runtime overrides.
