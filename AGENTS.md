# AGENTS.md

Repository conventions for all coding agents working on `fleet`.

## Core Rules
1. **Strict Scope:** This dashboard is exclusively for 4 Apple devices (Mac mini, MacBook Air, iPad Air, iPhone 17 Pro) over a private Tailscale network. Do not add multi-tenant auth, cloud relays, or third-party analytics.
2. **Branding:** The app name is simply **Fleet** (`fleet`). Do not include personal names in the UI title, package names, launchd identifiers, or branding.
3. **Security First:**
   - Bind HTTP/WebSocket servers strictly to Tailscale IP (`100.64.0.0/10`) or `127.0.0.1`. Never bind to `0.0.0.0` by default.
   - Never hardcode credentials, SSH keys, VNC passwords, or Tailscale auth keys in source files.
   - Always sanitize file paths against traversal attacks in the file browser/transfer endpoints.
   - Destructive power actions (sleep, restart, shutdown) must require explicit confirmation.
4. **Cleanliness:**
   - Never leave temporary scripts, `.bak` files, debug dumps, or scratch files inside or outside the repo.
   - Keep commits focused and well-structured.
5. **Shared Contracts:**
   - All API and WebSocket payload types live in `shared/types.ts`. Keep server and client strictly aligned.
6. **Runtime:**
   - Target Node.js 26+ (`node -v` on Mac mini is `v26.13.1`) and `npm`.
   - Keep dependencies lean and avoid fragile native C++ addons when a pure-JS or standard CLI/SSH bridge works cleanly.
