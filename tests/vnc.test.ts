import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, type AddressInfo, type Socket } from "node:net";
import { after, before, describe, test } from "node:test";
import { WebSocket, WebSocketServer } from "ws";
import { proxyVnc } from "../server/services/vnc.ts";
import type { FleetDevice } from "../shared/types.ts";

/** Unlike once(), it does not mind the error of writing to a connection that is gone. */
const closed = (socket: Socket) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("The connection to the Mac stayed open")), 1500);
    socket.once("close", () => {
      clearTimeout(timer);
      resolve();
    });
    if (socket.destroyed) socket.emit("close");
  });

describe("Screen Sharing proxy", () => {
  // Keeps sending after the other side has ended, like a screen that changes.
  const sockets = new Set<Socket>();
  const mac = createServer({ allowHalfOpen: true }, (socket) => {
    sockets.add(socket);
    const timer = setInterval(() => socket.write("picture"), 10);
    socket.on("error", () => {});
    socket.on("close", () => clearInterval(timer));
  });
  const proxy = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  before(async () => {
    mac.listen(0, "127.0.0.1");
    await Promise.all([once(mac, "listening"), once(proxy, "listening")]);
    const device = { online: true, isHost: true, name: "Mac" } as FleetDevice;
    proxy.on("connection", (ws) => proxyVnc(ws, device, (mac.address() as AddressInfo).port));
  });
  after(() => {
    for (const socket of sockets) socket.destroy();
    proxy.close();
    mac.close();
  });

  for (const how of ["close", "terminate"] as const) {
    test(`ends the signed-in connection when the browser goes away (${how})`, async () => {
      const upstream = once(mac, "connection") as Promise<[Socket]>;
      const browser = new WebSocket(`ws://127.0.0.1:${(proxy.address() as AddressInfo).port}`);
      const [socket] = await upstream;
      await once(browser, "message");
      browser[how]();
      await closed(socket);
    });
  }

  test("has a limit, and room again once a browser has gone", async () => {
    const url = `ws://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
    const browsers = Array.from({ length: 16 }, () => new WebSocket(url));
    await Promise.all(browsers.map((browser) => once(browser, "message")));
    const [code] = (await once(new WebSocket(url), "close")) as [number];
    assert.equal(code, 4503);
    const freed = [...sockets].filter((socket) => !socket.destroyed);
    for (const browser of browsers) browser.terminate();
    await Promise.all(freed.map(closed));
    const next = new WebSocket(url);
    await once(next, "message");
    next.terminate();
  });

  test("never shares a connection between two browsers", async () => {
    sockets.clear();
    const url = `ws://127.0.0.1:${(proxy.address() as AddressInfo).port}`;
    const browsers = [new WebSocket(url), new WebSocket(url)];
    await Promise.all(browsers.map((browser) => once(browser, "message")));
    assert.equal(sockets.size, 2);
    for (const browser of browsers) browser.terminate();
    await Promise.all([...sockets].map(closed));
  });
});
