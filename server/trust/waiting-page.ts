import { readFileSync } from "node:fs";
import type { ServerResponse } from "node:http";
import type { NodeIdentity } from "./identity.ts";

/** The colours of the app. Without a script, only the system can choose between them. */
const TOKENS =
  readFileSync(new URL("../../client/src/styles/tokens.css", import.meta.url), "utf8").replace(
    ':root[data-theme="dark"] {',
    "@media (prefers-color-scheme: dark) { :root {",
  ) + "}";

const STYLE = `
* { margin: 0; box-sizing: border-box; overflow-wrap: anywhere; }
body { min-height: 100dvh; display: grid; place-items: center; padding: 24px 16px; }
main { width: min(100%, 420px); padding: 28px; background: var(--solid); border: 1px solid var(--line); border-radius: 15px; }
h1 { font-size: 20px; font-weight: 650; letter-spacing: -0.025em; }
p { margin-top: 10px; color: var(--sub); }
output { display: block; margin: 22px 0; padding: 18px; text-align: center; background: var(--well); border-radius: 12px;
  font: 600 32px/1.2 "SF Mono", ui-monospace, monospace; letter-spacing: 0.12em; }
dl { margin-top: 18px; padding-top: 14px; border-top: 1px solid var(--line); display: grid; grid-template-columns: auto 1fr; gap: 6px 18px; }
dt { color: var(--sub); }
dd { text-align: right; }`;

const escape = (text: string) => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** What a device sees instead of the app. It holds no script and tells only what is about the device itself. */
export function waitingPage(node: NodeIdentity, pairingCode: string | null): string {
  const text = pairingCode
    ? `<h1>Waiting for approval</h1>
<p>On a device that can already open Fleet, go to Settings, choose this device and enter the code.</p>
<output aria-label="Pairing code">${pairingCode.slice(0, 3)}-${pairingCode.slice(3)}</output>
<p>The code is valid for ten minutes. Fleet opens here once you are approved.</p>`
    : `<h1>Not approved</h1>
<p>This device cannot ask for approval at the moment. Try again in an hour.</p>`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta http-equiv="refresh" content="${pairingCode ? 5 : 60}">
<title>Fleet</title>
<style>${TOKENS}${STYLE}</style>
</head>
<body>
<main>
${text}
<dl><dt>Device</dt><dd>${escape(node.name)}</dd><dt>Account</dt><dd>${escape(node.login || "Tagged device")}</dd></dl>
</main>
</body>
</html>
`;
}

/** With status 200, because the offline shell shows the app in place of an error. */
export function sendWaitingPage(res: ServerResponse, node: NodeIdentity, pairingCode: string | null): void {
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
  );
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(waitingPage(node, pairingCode));
}
