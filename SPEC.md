# Fleet — Product & Technical Specification

## 1. Vision & Scope
**Fleet** is a personal, self-hosted web dashboard (PWA-ready for iPhone & iPad "Add to Home Screen") running on an always-on **Mac mini** over **Tailscale**. It unifies remote monitoring, screen control, terminal access, file/clipboard sharing, and coding-agent visibility across 4 Apple devices:

| Device | Tailscale DNS (example) | OS | Role |
|---|---|---|---|
| **Mac mini** | `your-mac-mini.tailnet.ts.net` | macOS | Always-on host, T3 Code & agents hub, VNC/SSH target |
| **MacBook Air** | `your-macbook-air.tailnet.ts.net` | macOS | Secondary macOS node, VNC/SSH/telemetry target |
| **iPad Air (M3)** | `your-ipad.tailnet.ts.net` | iOS | Tablet PWA client, file & clipboard peer |
| **iPhone 17 Pro** | `your-iphone.tailnet.ts.net` | iOS | Primary mobile PWA client, file & clipboard peer |

> Note: Device discovery must read live from `tailscale status --json` (fallback: `/Applications/Tailscale.app/Contents/MacOS/Tailscale status --json`) rather than hardcoding IPs, matching devices dynamically by DNSName/HostName while gracefully handling offline peers.

## 2. Visual Design & UX
- **Aesthetic:** Apple-native liquid/frosted glass (`backdrop-filter: blur(...)`, subtle translucent borders, soft depth shadows), inspired by Orbit and NodeHQ.
- **Themes:** Automatic + manual **Light & Dark mode**.
- **Typography:** Clean Apple system font stack (`-apple-system, BlinkMacSystemFont, "SF Pro Display", "SF Pro Text", sans-serif`) with monospace (`"SF Mono", ui-monospace`) for telemetry and terminal views.
- **Responsive Navigation:**
  - **Mobile (iPhone / narrow iPad):** Fixed bottom tab bar with safe-area padding (`env(safe-area-inset-bottom)`) for 5 tabs: *Fleet*, *Screen*, *Terminal*, *Files*, *Agents*.
  - **Desktop (Mac mini / MacBook Air / landscape iPad):** Frosted left sidebar with live host status indicator.
- **PWA:** Full `manifest.webmanifest`, Apple touch icon, `apple-mobile-web-app-capable`, `viewport-fit=cover`, and offline shell caching.

## 3. Core Modules

### Module 1: Fleet Overview
- Live Tailscale mesh status parsed from `tailscale status --json`: online/offline badge, Tailscale IPv4, DNS name, OS, last seen, and optional latency ping.
- Live system telemetry for **Mac mini** (local) and **MacBook Air** (over SSH when online):
  - CPU usage %, memory used/total, disk used/total, uptime, battery % + charging state (MacBook Air), and top processes by CPU/RAM.
- Quick power actions for Mac mini and MacBook Air: **Lock Screen**, **Sleep**, **Restart**, and **Wake-on-LAN** (with confirmation dialog before execution).

### Module 2: Remote Screen (VNC over WebSocket)
- View and control **Mac mini** and **MacBook Air** screens in-browser via a WebSocket-to-TCP proxy targeting macOS Screen Sharing (port `5900`).
- Client uses `@novnc/novnc` (or clean RFB canvas) with scaling/fit modes.
- **Mobile Touch Trackpad:** Dedicated frosted-glass trackpad surface below the screen on touch devices (single-finger move, tap to click, two-finger tap to right-click, two-finger drag to scroll).
- **macOS Quick Shortcut Bar:** `⌘`, Spotlight (`⌘Space`), Mission Control, `Esc`, `Tab`, arrow keys, and keyboard toggle.

### Module 3: Browser Terminal (SSH/PTY over WebSocket)
- Interactive `xterm.js` terminal connected via WebSocket to local PTY (Mac mini) or SSH (MacBook Air).
- **`tmux` Integration:** List active `tmux` sessions on the target Mac and attach/create with one tap.
- **Mobile Shortcut Bar:** `Esc`, `Tab`, `Ctrl`, `Ctrl+C`, `Ctrl+D`, arrows, and common `tmux` prefix shortcuts.

### Module 4: Files & Shared Clipboard
- **File Browser:** Browse, preview (text/code/images/PDF), upload, and download files on Mac mini (and MacBook Air when reachable), jailed strictly to configured safe roots (default `$HOME`) with path-traversal protection.
- **Shared Clipboard:** Instant in-memory shared clipboard synced across all 4 devices over WebSocket — paste text/links/snippets from iPhone and copy on Mac mini (and vice versa), with optional sync to macOS `pbcopy`/`pbpaste` on the Mac mini.

### Module 5: T3 Code & Coding Agents Monitor
- Live panel inspecting active **T3 Code**, **Codex**, **Claude**, **Antigravity**, and coding agent processes/sessions running on the Mac mini.
- Shows agent/process name, working directory or project, CPU/memory, uptime, and an **Active / Idle / Possibly Stalled** indicator so you can check from iPhone if a coding agent is still making progress or got stuck.
- **Open T3 Code** links to the address found in `tailscale serve status --json`. Active and recent T3 Code threads come from its local database, opened read-only; without it the list is empty.
- Agents and threads with a project folder inside the files root can open the Terminal there. The folder is checked by the path jail and used only as the working directory.

### Module 6: Services
- `GET /api/services` lists the HTTPS routes of `tailscale serve` and the development ports (3000–9999) that programs listen on, without the parts of macOS. Served ports open from any device; the others show their local address.

## 4. Planned Directory Structure
```
fleet/
├── shared/
│   ├── types.ts          # Shared TypeScript interfaces for API & WebSockets
│   └── security.ts       # Tailscale CIDR/loopback IP guard, path jail, parser
├── server/               # Node.js + TypeScript backend (HTTP + WS proxies)
├── client/               # Vite + React + TypeScript + Tailwind PWA frontend
├── ops/                  # macOS launchd plist (com.fleet.dashboard.plist), Tailscale Serve HTTPS helper
├── tests/                # Security, parser, and API integration tests
├── SPEC.md
├── AGENTS.md
└── README.md
```

## 5. Security & Networking
- Binds strictly to Tailscale IP (auto-detected) and/or `127.0.0.1` (default port `4848`).
- Rejects non-Tailscale / non-loopback client IPs (`100.64.0.0/10`, `127.0.0.0/8`, `::1`, `fd7a:115c:a1e0::/48`).
- Zero third-party servers, zero hardcoded secrets, environment variables only for optional runtime overrides.
