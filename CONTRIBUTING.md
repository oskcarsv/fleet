# Contributing

Thanks for helping. Fleet stays small on purpose: one dashboard for a few Apple devices on a private tailnet. Changes that add logins for several users, cloud relays, analytics or support for other platforms are out of scope. [AGENTS.md](./AGENTS.md) holds the rules that every change follows, and [SPEC.md](./SPEC.md) says what Fleet does.

## Set up

You need macOS, Node.js 26+, and the Xcode command line tools. Tailscale is optional for the tests.

```bash
npm install
npm run dev       # server on 4848 and Vite on http://127.0.0.1:5173
```

If Fleet already runs on this Mac as a LaunchAgent, use another port with `FLEET_PORT`. Note that `npm run build` replaces the client that a running server delivers, so build and restart together.

## Before you open a pull request

```bash
npm run lint      # types, unused code and formatting
npm test
npm run build
```

`tests/browser.test.ts` drives a headless Chromium with a made-up fleet, and is skipped without one. It finds the one that `npx playwright install chromium-headless-shell` downloads, or the program in `FLEET_TEST_BROWSER`.

`npm run format` fixes the formatting. Prettier and the TypeScript compiler are the only linters.

## Where things go

| Folder | Holds |
|---|---|
| `shared/types.ts` | Every API and WebSocket payload. Change it first; both sides import it |
| `server/routes/` | One file per area: reads the request, calls a collector or service, returns JSON |
| `server/collectors/` | Read-only data: telemetry, agents, T3 Code, services, traffic, tmux |
| `server/services/` | What acts or keeps a connection: files, clipboard, power, terminal, tmux, screen, apps, processes, T3 Code messages, live events |
| `server/security/` | IP rules and the path jail |
| `server/trust/` | Who may use Fleet: identity from Tailscale, approvals, open sessions, the waiting page |
| `server/tailscale/` | The Tailscale command line and its output |
| `server/http/`, `server/lib/` | Request guard and responses; configuration, processes, SSH, rate limit, errors |
| `client/src/features/` | One folder per area of the app |
| `client/src/components/` | Interface parts used by several features |
| `client/src/hooks/`, `client/src/lib/` | State and connections; plain functions without React |
| `client/src/styles/` | One style sheet per area. Colours come from `tokens.css` |

Features do not import from each other, except that the overview page shows the traffic, services and activity views, and `workspace` puts the remote screen next to the terminal. Collectors and services never import from `routes/`.

## Security

Anyone who reaches Fleet can open a shell, so please read [ops/SECURITY_CHECKLIST.md](./ops/SECURITY_CHECKLIST.md) before you touch the server.

- Start programs with an argument list, never through a shell string. Where a shell is unavoidable, as over SSH, quote every value with `shellQuote`.
- Resolve every path from a request with `resolveJailedPath`, or with the scripts in `remote-scripts.ts` for the other Mac.
- New routes go through `authorize` like all others. Decide by `client.trust` or `client.key`, never by a name or a header. Changes to state use `POST`.
- Throw `HttpError` for messages that a user may see. Everything else is logged and reported as a generic error.
- Never log or store clipboard text, typed keys or passwords.

Report a vulnerability privately to the maintainer, through GitHub's "Report a vulnerability" where it is available, and not in a public issue.

## Personal data

The repository is public. Use `your-mac-mini.tailnet.ts.net`, `100.64.0.x` and `02:00:00:00:00:01` in examples. `tests/privacy.test.ts` fails when a file contains something that looks like a real address, home folder or token.
