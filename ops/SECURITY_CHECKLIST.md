# Fleet Security Checklist

## Trust Model (Read First)

Fleet has **no login screen or user authentication by design**. Tailscale says which device is asking, and Fleet decides whether it is trusted:

| Device | *My devices* (`owner`, default) | *Approved only* (`approved-only`) |
|---|---|---|
| The Mac mini itself | trusted | trusted |
| Same Tailscale user and tailnet as the Mac mini, no tag, not shared | trusted | needs approval |
| Every other one: other users, tagged, shared from another tailnet | needs approval | needs approval |

**Be plain about what this means:** each trusted device, and whoever holds one unlocked, gets an interactive shell, file browser access (within `FLEET_FILES_ROOT`), VNC screen proxy access, shared clipboard access, and power actions running as the macOS user hosting Fleet. Restrict tailnet access tightly with Tailscale ACLs and never expose Fleet to the public internet.

---

## Security Controls

### 1. Strict Interface Binding
- Fleet binds **only** to `127.0.0.1` and/or auto-detected Tailscale interface IPs (`100.64.0.0/10`, `fd7a:115c:a1e0::/48`) on `FLEET_PORT` (default `4848`).
- `FLEET_HOST` accepts an optional comma-separated override list of bind addresses; every address is validated by `isAllowedBindAddress()` and non-Tailscale/non-loopback addresses (including `0.0.0.0`, `::`, LAN IPs, and hostnames) are rejected at startup.

### 2. Device Identity and Approval

**Who is asking**
- Every HTTP request and WebSocket upgrade must come from loopback or a Tailscale address (`100.64.0.0/10`, `fd7a:115c:a1e0::/48`). Fleet then asks the local Tailscale daemon, with `tailscale whois`, which device has that address. WireGuard only accepts packets from an address that are signed with the key of its device, so the address cannot be forged from another machine.
- A device is its **node ID plus node key**, in its tailnet. Host names, DNS names and everything else that a device can choose are shown, but never compared. A new key needs a new approval, and an address that moves to another device takes no trust along.
- An answer is used for a quarter of a second, so that a page with many files does not start as many programs. No answer, a late one or a strange one means `503`.
- `X-Forwarded-For` counts only when the connection comes from loopback, where Tailscale Serve is, and only if it holds exactly one Tailscale address. Serve replaces whatever the client sent. On direct connections it is ignored.
- `Tailscale-User-*` and other identity headers are **never** used. They name a user and not a device, and any local program can send them.
- A loopback request without a forwarded address is the Mac mini itself. It needs a loopback `Host`, and must not carry other traces of a proxy.

**Why port `4848` also listens on the Tailscale address:** both ways lead to the same check, and the direct one is the stronger, as no header is involved. It also keeps Fleet reachable while Serve is off. To use HTTPS only, install with `FLEET_HOST=127.0.0.1`.

**Approval**
- An unknown device sees a page without scripts that says nothing about Fleet but a pairing code: six random characters, valid for ten minutes, replaced after five wrong tries. A device gets ten codes an hour, and a trusted one may try ten codes a minute. Only opening the page asks for approval; requests that another website makes in the background do not.
- The code proves that the entry in Settings is the device in front of you. Fleet warns when a waiting device has the name of a trusted one, apart from a number at the end, or an approved one comes back with another key.
- Only trusted devices can see, approve, deny or revoke, or change who is trusted. A denied device cannot ask again for an hour, also not with a new key.
- An approval lets a device **use** Fleet. It never becomes one of the Macs that Fleet connects to: SSH, files and the Screen Sharing password only go to machines of your own Tailscale user, whatever others are called.
- **Revoking** closes the WebSockets, shells, screens and transfers of the device at once. Fleet also checks every open connection again about twice a minute, and ends it when its device was removed from the tailnet, has a new key or has expired, or when Tailscale stays silent twice in a row.
- Approvals are in `~/Library/Application Support/fleet/trust.json` (mode `0600`, replaced in one step). If the file cannot be read, nobody but the Mac mini gets in. If a revocation cannot be written, it counts all the same: Fleet empties the file, so that a restart does not bring the approval back, and tries again.
- The log has a line for each request, approval, denial, revocation and change of mode, without the codes.
- **Locked out?** `http://127.0.0.1:4848` on the Mac mini always works.

### 3. Origin & Host Header Checks
- The server validates the `Host` header against known local/Tailscale hosts (rejecting unknown `Host` values to defend against DNS rebinding).
- Cross-origin WebSocket upgrades and state-mutating HTTP requests (`POST`, etc.) with a missing or mismatched `Origin` header are rejected.
- Behind the HTTPS proxy, pages loaded over plain HTTP do not count as Fleet's own.
- A request whose body stops arriving for two minutes is ended.

### 4. File Browser Jail (`FLEET_FILES_ROOT`)
- On the Mac mini, all file paths are resolved through `resolveJailedPath()` (rejecting NUL bytes, path traversal, sibling-prefix tricks, and symlink escapes) and upload filenames are validated by `sanitizeFilename()`.
- Local files are opened without following links, so a link swapped in after the check does not help. For the MacBook Air, a shell script resolves the path with `realpath` and applies the same rule, but it cannot rule out such a swap (see Known Limits).
- A file that an upload replaces passes its permissions on, so a private file stays private.
- **Default root is `$HOME`**, which includes dotfiles such as `~/.ssh`, `~/.zshrc`, and `~/.aws`.
- To narrow file access to a dedicated folder (for example `~/Documents` or `~/Shared`), set `FLEET_FILES_ROOT`:
  ```bash
  FLEET_FILES_ROOT="$HOME/Shared" ops/install-launchd.sh install
  ```

### 5. Shared Clipboard & macOS Pasteboard Sync
- The in-memory shared clipboard is synced over WebSockets only between connected tailnet devices.
- Two-way mirroring to the Mac mini's native `pbcopy`/`pbpaste` pasteboard is **off by default** and must be toggled on explicitly. It then applies to every device until it is switched off. The choice, never the content, is remembered in the local settings file.
- While it is on, anything copied on the Mac is shared. Items that password managers mark as concealed are skipped, but do not rely on every app marking them.
- Remote Screen can also send to or get from the clipboard of the Mac on screen, once per tap. Private items are refused unless you allow it for that transfer. Text sent as private is marked concealed on the Mac.
- Clipboard content stays in memory. It is never written to disk or to a log. The history holds up to 25 texts and about 2 MB; older ones drop out.

### 6. Confirmed Power Actions
- `POST /api/power` (`lock`, `sleep`, `restart`, `wake`) requires an explicit confirmation payload (`"confirm": true`) after a UI confirmation dialog.
- Optional MacBook Air settings are never hardcoded: `FLEET_AIR_SSH_USER` and `FLEET_AIR_MAC` are environment variables.
- Wake-on-LAN addresses live in `~/Library/Application Support/fleet/config.json` (mode `0600`), outside the repository. No API returns them. If you point `FLEET_CONFIG` elsewhere, keep it out of the repository; `config.json` is in `.gitignore` as a safeguard.

### 7. Tailnet-Only HTTPS (No Funnel)
- Use `ops/tailscale-serve.sh` to proxy HTTPS on port `8443` (override via `FLEET_HTTPS_PORT`) to `http://127.0.0.1:4848`.
- Port `443` is left untouched for any other service already served on the Mac mini. The helper inspects `tailscale serve status --json` and refuses to overwrite or disable a port owned by another target.
- **Never enable Tailscale Funnel** for Fleet — Funnel exposes local services to the public internet, which would expose an unauthenticated shell on this machine.

### 8. Tailscale ACL Suggestion
Fleet refuses other devices by itself. As a second layer, restrict port `4848` and `8443` on the Mac mini to the devices that should use it. In the Tailscale admin console Access Controls (HuJSON):
```json
{
  "acls": [
    {
      "action": "accept",
      "src": [
        "tag:fleet-device"
      ],
      "dst": [
        "tag:fleet-host:4848",
        "tag:fleet-host:8443"
      ]
    }
  ]
}
```
Replace the tags with your own, or with explicit users. A tagged device belongs to no user, so Fleet asks for its approval.

### 9. SSH Keys for the MacBook Air
- Enable **Remote Login** on the MacBook Air (*System Settings → General → Sharing → Remote Login*), restricted to your macOS user account.
- Create an Ed25519 key on the Mac mini, unless it has one, and authorize it on the MacBook Air. Fleet uses the default SSH identity (or the one set in `~/.ssh/config`):
  ```bash
  ssh-keygen -t ed25519
  ssh-copy-id <macbook-air-tailscale-host>
  ```
- Verify non-interactive SSH works (`ssh -o BatchMode=yes <macbook-air-tailscale-host> uptime`). Set `FLEET_AIR_SSH_USER` if the MacBook Air username differs from the Mac mini.

### 10. macOS Screen Sharing (VNC) Setup
- On both Macs, enable **Screen Sharing** (*System Settings → General → Sharing → Screen Sharing*) and restrict access to your user account.
- Screen Sharing itself also listens on the local network, protected by the macOS password. Fleet proxies WebSocket `/ws/vnc` to TCP port `5900` over localhost (Mac mini) or Tailscale IP (MacBook Air).
- Never store VNC passwords in Fleet source files, plists, or environment variables.
- Fleet asks for the user name and password on every connection and keeps neither. If your browser offers to save the password, decline: Fleet asks it not to fill passwords in, but cannot prevent it from saving them.

### 11. Apps, Agents and T3 Code Threads
- `POST /api/apps`, `/api/agents/stop` and `/api/t3/message` pass the same guard as every request, need `"confirm": true` after a dialog, and share a limit of 20 actions a minute per client.
- **Apps:** only the bundle identifiers in `server/services/installed-apps.ts`, only as `open` or `quit`, and only the copy that Fleet found in the app folders. Programs start with argument lists, never through a shell.
- **Processes:** a request names an entry of Fleet's own agent list, never a bare PID. Before the signal, the server reads the process again and compares PID, start time and a fingerprint of the full command. Fleet and its parent processes are refused. SIGKILL is accepted only for a process that kept running after a SIGTERM. If the processes cannot be read, nothing is stopped.
- **T3 Code:** quitting it or stopping its server needs `"stopThreads": true` as well, because running threads can end with it.
- **Messages** go to T3 Code's own `t3` command through standard input, so they never appear in the process list. T3 Code gives that command a short-lived session; Fleet neither sees nor stores a T3 Code credential.
- The log names the action, the app, process or thread, and the client. It never holds message text or command lines.

### 12. Nothing Left Running
- Every program that Fleet starts has a time limit or ends with the connection it serves. On a stop, Fleet closes terminals and waits up to three seconds, then ends the programs that are left.
- Closing a terminal hangs its shell up, by force after two seconds. `tmux` sessions and `nohup` jobs go on, on purpose.
- SSH connections are never shared or kept (`ControlMaster=no`), whatever `~/.ssh/config` says.
- At most 32 terminals and 16 remote screens can be open at once.
- A page that stays hidden for a minute disconnects, unless it mirrors the clipboard. Without viewers, only `ps` (every 30 seconds) and `tailscale status` run.

---

## Known Limits

These are accepted on purpose. Each needs access that already gives as much, or a design that Fleet does not have.

- **Other macOS accounts on the Mac mini** can reach `127.0.0.1:4848`, and so a shell as your user. Do not run Fleet on a Mac with accounts you do not trust. Only a login, or a Unix socket behind Tailscale Serve, would change this.
- **Plain HTTP on port `4848`** is encrypted by Tailscale between devices, but the browser treats the page as insecure. Prefer the HTTPS address, and cover both ports in the ACLs.
- **Files on the MacBook Air:** a shell cannot check and open a path in one step. Someone who can already change files in that account could swap a folder in between. The same holds for the last step of an upload on the Mac mini.
- **SSH host keys** are trusted on first use (`accept-new`). Connect once by hand and compare the key if that matters to you.
- **Your own Tailscale account:** in the default mode, whoever can sign in to it, or administers the tailnet, can add a device that Fleet trusts. Protect the account with a second factor, turn on device approval or Tailnet Lock, or choose *Approved only*.
- **The waiting list** holds 20 devices, and 5 of one user. Somebody with that many machines on your tailnet can keep others from asking for ten minutes. Trusted devices notice nothing.
- **Tailscale itself** vouches for every identity. Fleet cannot notice a control server or a local daemon that lies.
- **A copied device key:** someone who takes the Tailscale state file off a trusted device is that device for Tailscale, and so for Fleet. Remove the machine in the Tailscale console if one is lost.
- **After a revocation,** `tmux` sessions and `nohup` jobs that the device started go on, and so does whatever it changed on the Macs. It had a shell: check `~/.ssh/authorized_keys` and login items if you no longer trust its owner.
- **Actions per minute** are limited for apps, agents and messages only. A shell can do the rest anyway. A program on the Mac mini can claim another client address, but has the same rights already.
- **Processes of other macOS accounts** show up in the process list, as they do in `ps`, with secrets in their arguments masked. The folder and branch of an agent are shown even outside `FLEET_FILES_ROOT`, but cannot be opened there.
- **Agents are recognised by program name.** A script called `codex.js` counts as Codex. The list shows the full command, and nothing is stopped without a confirmation.
- **A lost connection to the MacBook Air** ends on the Mac mini within a minute. What ran on the Air ends when its own SSH server notices, which can take hours unless you set `ClientAliveInterval` there.
- **New uploads** can be read by other accounts on that Mac if their folder can (mode `0644`, the usual default). Logs are in `~/Library`, which macOS keeps private.
- **Learned network addresses** come from the local network and could be forged there. The worst result is a wake packet for the wrong machine; hardware addresses you added are never dropped.
- **Upload space:** one upload is limited to 10 GB, but there is no limit for all uploads together.
- **Watch mode and private clipboard items** protect against mistakes, not against a hostile device among the trusted ones, which could open a shell anyway.
- **Stopping a process:** macOS cannot check and signal a process in one step. A PID reused within the milliseconds in between would get the signal.
- **Messages to T3 Code** make an agent act with the rights that its thread has. A device that can reach Fleet could do as much in the shell.
- **PDF previews** rely on the browser's own viewer, because it does not work in a sandbox.

---

## Verification Commands

Run these on the Mac mini after starting Fleet to verify each control:

1. **Confirm binding is loopback/Tailscale only (never `*` or `0.0.0.0`):**
   ```bash
   lsof -nP -iTCP:4848 -sTCP:LISTEN
   ```
   Every `NAME` column entry must show `127.0.0.1:4848` or `100.x.y.z:4848` (or `[fd7a:115c:a1e0::...]:4848`), never `*:4848`.

2. **Confirm valid local health check succeeds:**
   ```bash
   curl -i http://127.0.0.1:4848/api/health
   ```
   Expect `HTTP/1.1 200 OK`.

3. **Confirm unknown `Host` header is rejected:**
   ```bash
   curl -i -H 'Host: evil.example.com' http://127.0.0.1:4848/api/health
   ```
   Expect `403`.

4. **Confirm cross-origin mutation is rejected:**
   ```bash
   curl -i -X POST \
     -H 'Origin: https://evil.example.com' \
     -H 'Content-Type: application/json' \
     -d '{"deviceId":"mac-mini","action":"lock","confirm":false}' \
     http://127.0.0.1:4848/api/power
   ```
   Expect `403`.

5. **Confirm unconfirmed power action is rejected:**
   ```bash
   curl -i -X POST \
     -H 'Origin: http://127.0.0.1:4848' \
     -H 'Content-Type: application/json' \
     -d '{"deviceId":"mac-mini","action":"lock","confirm":false}' \
     http://127.0.0.1:4848/api/power
   ```
   Expect `400`.

6. **Confirm path traversal is rejected without leaking existence:**
   ```bash
   curl -i 'http://127.0.0.1:4848/api/files?device=mac-mini&path=/etc/passwd'
   ```
   Expect `403`.

7. **Confirm that other tailnet machines are refused:**
   ```bash
   curl -i -H 'X-Forwarded-For: 100.127.255.254' http://127.0.0.1:4848/api/health
   ```
   Expect `503` and `identity_unknown`, as Tailscale knows no such device. From a real device that is not trusted, expect the page *Waiting for approval*, and `403` with `approval_required` from `/api/health`.

8. **Confirm Tailscale Serve exposes only the Fleet port on the tailnet (no public internet access, port 443 untouched):**
   ```bash
   tailscale serve status
   ```
   Verify `https://<host>:8443` proxies to `http://127.0.0.1:4848` and says `(tailnet only)`, not public/internet.
