# Fleet

A self-hosted dashboard for your Apple devices, private to your [Tailscale](https://tailscale.com) network. It runs on an always-on Mac mini and opens in any browser, or from the Home Screen of an iPhone or iPad.

It shows four kinds of devices:

- **Mac mini** (e.g. `your-mac-mini.tailnet.ts.net`) — Always-on host & primary compute node
- **MacBook Air** (e.g. `your-macbook-air.tailnet.ts.net`) — Portable macOS workstation
- **iPad Air (M3)** (e.g. `your-ipad.tailnet.ts.net`) — Tablet client
- **iPhone 17 Pro** (e.g. `your-iphone.tailnet.ts.net`) — Mobile client

Fleet finds them in `tailscale status --json`: a device is shown when its Tailscale machine name contains "mac mini", "macbook air", "ipad" or "iphone", with or without spaces and hyphens. Rename a machine in the Tailscale admin console if it is missing. It has to belong to the same Tailscale user as the Mac mini. The name never decides who may open Fleet: see [Adding a device](#adding-a-device).

## Features

- **One device selector:** in the header of every section. The choice stays while you move around and after a reload.
- **Fleet:** which devices are online, with CPU, memory, disk, battery and top processes of both Macs, Tailscale traffic per device, and lock, sleep, restart and wake. **Activity** compares CPU, memory, disk, uptime, latency and network of all devices at once.
- **Screen:** see and control a Mac from a phone, next to a large trackpad or a terminal if you like. A trackpad with the usual gestures, live typing, Mac shortcuts, pinch to zoom, and a clipboard that respects private items. From a computer, **Capture keyboard** also sends browser shortcuts such as ⌘W, see [below](#keyboard-shortcuts-on-the-remote-screen).
- **Terminal:** a shell on either Mac, and `tmux` sessions that keep running after you close Fleet. With the keys that a touch keyboard lacks.
- **Files:** browse, preview, upload and download on both Macs, plus a clipboard shared by all devices.
- **Agents:** coding agents and T3 Code threads that are active, idle or possibly stuck, with the model of each thread, what each process is for, and which process runs which thread. Providers show their logo, and apps the icon of the one installed on the Mac. You can open and quit the apps, stop an agent, and send a message to a thread.

## Architecture

```
 iPhone, iPad, Macs (browser or PWA)
        │  HTTPS and WebSocket, inside the tailnet only
        ▼
 Tailscale Serve :8443 ──► Fleet server :4848 on the Mac mini
                             │
                             ├─ http/        guard: address, Host, Origin
                             ├─ trust/       who may use Fleet: identity, approvals ──► tailscale whois
                             ├─ routes/      JSON API and WebSockets
                             ├─ collectors/  telemetry, agents, services, traffic ──► ps, lsof, tailscale
                             └─ services/    files, clipboard, power, terminal, tmux, screen,
                             │                 apps, processes, T3 messages
                                   │
                                   ├──► this Mac: file system, pseudo-terminal, Screen Sharing
                                   └──► MacBook Air: SSH and Screen Sharing over Tailscale
```

- **Server:** TypeScript that Node.js runs directly. Its only dependency is `ws`.
- **Client:** React and Vite, with xterm.js for the terminal and noVNC for the screen. `client/src` is divided into `features`, `components`, `hooks`, `lib` and `styles`.
- **Contract:** both sides share the types in `shared/types.ts`.
- **No third parties:** no cloud service, analytics or external assets. Fleet uses Tailscale and what macOS brings along.

[SPEC.md](./SPEC.md) describes every module, and [CONTRIBUTING.md](./CONTRIBUTING.md) says where things go.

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
| `npm run lint` | Types, unused code and formatting |
| `npm run format` | Formats the code |
| `ops/install-launchd.sh install` | Start Fleet at login and keep it running |
| `ops/tailscale-serve.sh enable` | HTTPS for the tailnet on port 8443 |

Use the HTTPS address on the iPhone and iPad. Installing the PWA offline shell, signing in to Remote Screen and direct clipboard access all need a secure connection.

## Set up the Macs

- **Screen:** turn on Screen Sharing on both Macs. Sign in with a macOS user name and password, on every connection.
- **MacBook Air:** turn on Remote Login and authorize the Mac mini's SSH key. Telemetry, files, and listing or killing `tmux` sessions need key login; the terminal can also ask for a password.
- **Restart:** macOS may ask once for permission to control System Events.
- **Files:** macOS may block folders such as Documents until Node.js is allowed under Privacy & Security.

## Adding a device

- **A device of your own:** sign in to Tailscale on it with the same user as the Mac mini and open Fleet. That is all.
- **Any other device,** such as one of another user in your tailnet, a tagged one, or one shared with you: open Fleet on it. It shows *Waiting for approval* and a code of six characters. On a device that can already open Fleet, go to **Settings → Devices**, choose the new one and type the code that it shows. The page there then opens Fleet by itself.

An approval gives a shell on the Mac mini, so approve only what you would hand your keyboard to. **Revoke** takes it back and closes the shells, screens and transfers of that device at once. Signing in to Tailscale again can give a device a new key; it then needs a new approval.

To approve your own devices one by one too, choose **Approved only** in the same place. If no device can open Fleet any more, `http://127.0.0.1:4848` on the Mac mini always does.

## Layouts of the Remote Screen

The layout button in the toolbar of **Screen** offers

- **Screen only:** the picture with its controls;
- **Trackpad below:** the picture above, a large trackpad and the keys below. On touch devices;
- **With terminal:** side by side, or stacked on a narrow screen.

The browser remembers the choice. While a touch device is in control, a small bar over the picture has **Click**, **Double-click** and **Right-click** for the place where the pointer is. Drag its handle to move the bar, tap the handle to fold it.

## Keyboard shortcuts on the Remote Screen

While you are in control and the pointer is over the picture, keys go to the Mac. The browser keeps some of them for itself:

| Shortcut | In a tab | With **Capture keyboard** |
|---|---|---|
| ⌘C, ⌘V, ⌘Z, arrows and most others | Mac on screen | Mac on screen |
| ⌘W, ⌘T, ⌘N | your browser | Mac on screen |
| ⌘Q | your browser | your browser |
| ⌘Tab, ⌘Space and other macOS shortcuts | your computer | your computer |

**Capture keyboard** opens full screen and uses the [Keyboard Lock API](https://developer.chrome.com/docs/capabilities/web-apis/keyboard-lock), which only Chromium browsers have. Hold Esc, or press *Release keyboard*, to leave. The table follows Chromium's source code; other browsers built on it may differ. For everything that does not arrive, **More** has a button. Fleet also asks before its tab closes while you are in control.

## Settings

All optional, as environment variables. The LaunchAgent installer copies the ones that are set when it runs.

| Variable | Default | Meaning |
|---|---|---|
| `FLEET_PORT` | `4848` | Port |
| `FLEET_HOST` | loopback and the Tailscale IPv4 | Comma-separated bind addresses; only loopback and Tailscale IPs are accepted |
| `FLEET_FILES_ROOT` | home folder | Folder that the file browser cannot leave |
| `FLEET_AIR_SSH_USER` | current user | User name on the MacBook Air |
| `FLEET_AIR_MAC` | from the local settings | An extra MAC address for Wake-on-LAN |
| `FLEET_CONFIG` | `~/Library/Application Support/fleet/config.json` | Local settings file, see below |
| `FLEET_T3_HOME` | `~/.t3` | T3 Code's folder: its database, read only, for the thread list, and its `t3` command for messages |
| `FLEET_T3_URL` | found through `tailscale serve` | Address of T3 Code when it is not served by this Mac |

### Local settings

Fleet keeps what belongs to your own network in `FLEET_CONFIG`, outside the repository and readable only by you. It creates the file when it is needed:

```json
{
  "clipboardSync": true,
  "macs": { "macbook-air": ["02:00:00:00:00:01"] }
}
```

- `clipboardSync`: share the Mac mini's clipboard from the start. Off unless you turn it on; the switch in Files is remembered here.
- `macs`: addresses for Wake-on-LAN. Fleet adds the MacBook Air's address by itself once both Macs are on the same local network, or once Remote Login is on. To add it by hand, run `networksetup -getmacaddress Wi-Fi` on the MacBook Air. If that network uses a private Wi-Fi address, add that one as well (System Settings → Wi-Fi → Details): it is the address the network sees.

The approved devices, and who may use Fleet, are in `trust.json` in the same folder. Use Settings to change them. If the file is damaged, Fleet lets nobody in but the Mac mini itself. Deleting it forgets all approvals and goes back to trusting your own devices.

Wake-on-LAN only reaches a Mac on the same local network as the Mac mini, with "Wake for network access" turned on. It does not work over Tailscale or from another network.

## Security

**Fleet has no login. Each trusted device gets a shell as the user running it.** Trusted are the devices of your own Tailscale user and those you approved. Whoever holds an unlocked one, or can sign in to your Tailscale account, has that shell too. Limit who can reach the Mac mini with Tailscale ACLs as well, and never use Tailscale Funnel for Fleet.

Fleet

- listens on loopback and the Tailscale address only, and asks the Tailscale daemon who is behind the address of every request. Tailscale ties that address to the key of the device, so another machine cannot take it;
- knows a device by its Tailscale node ID and key, never by its name or by anything it says about itself. Copying the name of a trusted device, or getting its old address, gives nothing. If Tailscale does not answer, nobody but the Mac mini itself gets in;
- checks `Host` and `Origin`, so that websites open on your devices cannot use it;
- keeps file access inside one folder, also through symbolic links, and keeps the permissions of a file that an upload replaces;
- asks before power actions, and before it opens or quits an app, stops a process or sends a message. The server accepts only listed apps, and only agent processes that it finds itself;
- keeps clipboard text in memory only, and leaves signing in to Screen Sharing to macOS;
- asks for the Screen Sharing user name and password on every connection, also after an app switch on iOS has ended one. They stay in the memory of the page until macOS has answered, and are never stored, logged or used again. Fleet only signs in the way Apple does, which encrypts them for the Mac before they leave the browser, and gives up when the Mac does not answer. When the browser goes away, Fleet ends the signed-in connection to the Mac;
- ends what it has started. Shells and SSH connections close with their page and with Fleet, `tmux` sessions and `nohup` jobs go on. A page that stays hidden for a minute disconnects, unless it mirrors the clipboard, and without viewers Fleet only reads the process list and the Tailscale status twice a minute.

Read [ops/SECURITY_CHECKLIST.md](./ops/SECURITY_CHECKLIST.md) before you install it. It lists the known limits too.

## License

[MIT](./LICENSE). The provider logos come from [LobeHub Icons](https://github.com/lobehub/lobe-icons), also MIT, and are trademarks of their owners: see [NOTICE.md](./NOTICE.md). App icons are not included. Fleet reads them from the apps on your Mac.
