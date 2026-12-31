import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, stat, writeFile } from "node:fs/promises";
import type { IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, describe, test, type TestContext } from "node:test";
import { DOMAIN, fakeNetwork, machine, Tailnet, type Machine } from "./support/fake-tailnet.ts";

const base = await mkdtemp(join(tmpdir(), "fleet-trust-"));
process.env.FLEET_CONFIG = join(base, "config.json");
const { authorize, clientAddress } = await import("../server/http/guard.ts");
const { WhoIs, parseWhois } = await import("../server/trust/identity.ts");
const { TrustStore } = await import("../server/trust/store.ts");
const { ApprovalRequired, Trust } = await import("../server/trust/trust.ts");
const { waitingPage } = await import("../server/trust/waiting-page.ts");
after(() => rm(base, { recursive: true, force: true }));
const FILE = join(base, "trust.json");
const PHONE = "100.64.0.9";
const OTHER = "100.64.0.20";

beforeEach((t) => {
  (t as TestContext).mock.method(console, "log", () => {});
  (t as TestContext).mock.method(console, "error", () => {});
  return rm(FILE, { force: true });
});

const other = (more: Partial<Machine> = {}) =>
  machine("guest", 20, { user: 2, login: "guest@example.com", ...more });

/** A host with an iPhone of the owner. The answers of WhoIs are never reused, unless the test says so. */
async function start(peers: Machine[] = [], reuse = false) {
  const tailnet = new Tailnet();
  tailnet.peers = [machine("iphone", 9), ...peers];
  const network = await fakeNetwork(tailnet);
  await network.refresh(true);
  const clock = { now: Date.UTC(2026, 0, 1) };
  const make = () => {
    const whois = new WhoIs(tailnet.whois);
    if (!reuse) whois.find = async (ip) => new WhoIs(tailnet.whois).find(ip);
    return new Trust(network, whois, new TrustStore(), () => clock.now);
  };
  const trust = make();
  const host = await trust.admit("127.0.0.1");
  /** What a device gets: how it is trusted, its code, or the reason of a refusal. */
  const visit = async (ip: string, by = trust) => {
    try {
      return (await by.admit(ip)).trust;
    } catch (error) {
      if (error instanceof ApprovalRequired) return { code: by.ask(error) };
      return (error as { code: string }).code;
    }
  };
  const codeFor = async (ip: string) => {
    const answer = await visit(ip);
    assert.ok(typeof answer === "object", `Expected a code, got ${JSON.stringify(answer)}`);
    return answer.code!;
  };
  const approve = async (ip: string, id: string) => trust.approve(host, id, await codeFor(ip));
  return { tailnet, network, clock, trust, make, host, visit, codeFor, approve };
}
const isPending = (answer: unknown) => typeof answer === "object" && !!(answer as { code: string }).code;

describe("devices of the owner", () => {
  test("get in at once, over IPv4 and IPv6 and under any name", async () => {
    const { visit, trust } = await start([machine("toaster", 10, { hostName: "x", os: "linux" })]);
    for (const ip of [PHONE, "fd7a:115c:a1e0::9", "::ffff:" + PHONE, "100.64.0.10"])
      assert.equal(await visit(ip), "owner", ip);
    assert.equal(await visit("100.64.0.1"), "host");
    assert.deepEqual(
      trust.state(await trust.admit(PHONE)).owned.map(({ name }) => name),
      ["iphone", "toaster"],
    );
  });

  test("do not include tagged, shared or foreign machines, or those of others", async () => {
    const { visit, trust, tailnet } = await start();
    const cases: Partial<Machine>[] = [
      { user: 2 },
      { tags: ["tag:server"] },
      { sharer: 5 },
      // The same person can own another tailnet, and share a machine from there.
      { dnsName: "iphone.tail001.ts.net." },
      { dnsName: `iphone.x.${DOMAIN}.` },
      { dnsName: "" },
    ];
    for (const [i, more] of cases.entries()) {
      tailnet.peers = [machine("macbook-air", 9), other({ user: 1, id: `x${i}`, ...more })];
      assert.notEqual(await visit(OTHER), "owner", JSON.stringify(more));
      assert.equal(await visit(PHONE), "owner");
    }
    assert.ok(trust.pendingCount > 0);
  });

  test("are told apart from users with almost the same number", async () => {
    const { tailnet, network, visit } = await start();
    tailnet.self.user = "9007199254740993";
    tailnet.peers = [
      machine("iphone", 9, { user: "9007199254740993" }),
      other({ user: "9007199254740992" }), // The same one after rounding.
    ];
    await network.refresh(true);
    assert.equal(await visit(PHONE), "owner");
    assert.ok(isPending(await visit(OTHER)));
  });

  test("do not exist when the host is tagged", async () => {
    const { tailnet, network, visit } = await start();
    tailnet.self.tags = ["tag:host"];
    await network.refresh(true);
    assert.ok(isPending(await visit(PHONE)));
  });
});

describe("posing as another device", () => {
  test("does not work with a name, whoever reports it", async () => {
    const fakes = [
      other({ dnsName: `iphone.${DOMAIN}.`, hostName: "iphone" }),
      other({ dnsName: `mac-mini.${DOMAIN}.`, hostName: "mac-mini", os: "macOS" }),
      other({
        dnsName: "iphone.tail001.ts.net.",
        hostName: `iphone.${DOMAIN}`,
        login: "owner@example.com",
      }),
    ];
    for (const fake of fakes) {
      const { visit, trust, host } = await start([fake]);
      assert.ok(isPending(await visit(OTHER)));
      assert.equal(trust.state(host).pending[0]!.warning, "same-name");
    }
  });

  test("does not work with the address of an approved device", async () => {
    const { tailnet, visit, approve } = await start([other()]);
    await approve(OTHER, "n20");
    assert.equal(await visit(OTHER), "approved");
    tailnet.peers = [other({ id: "n21", key: "b" })];
    assert.ok(isPending(await visit(OTHER)));
    // Neither with its ID and another key, nor with its key and another ID.
    tailnet.peers = [other({ key: "b" })];
    assert.ok(isPending(await visit(OTHER)));
    tailnet.peers = [other({ id: "n21" })];
    assert.ok(isPending(await visit(OTHER)));
  });

  test("does not work with a stale answer of Tailscale", async (t) => {
    t.mock.timers.enable({ apis: ["Date"] });
    const { tailnet, trust, approve } = await start([other()], true);
    let now = 0;
    t.mock.method(performance, "now", () => now);
    await approve(OTHER, "n20");
    now += 300;
    assert.equal((await trust.admit(OTHER)).trust, "approved");
    tailnet.peers = [other({ id: "n21", key: "b" })];
    now += 300; // Longer than an answer counts.
    await assert.rejects(trust.admit(OTHER), { code: "approval_required" });
  });

  test("does not work with an answer about another address", async () => {
    const tailnet = new Tailnet();
    const text = await tailnet.whois("100.64.0.1");
    assert.ok(parseWhois(text, "100.64.0.1"));
    assert.equal(parseWhois(text, PHONE), null);
    for (const wrong of [
      "",
      "null",
      "[]",
      "{}",
      text.replace("nodekey:", "x"),
      text.replace('"ID":1', '"ID":2'),
    ])
      assert.equal(parseWhois(wrong, "100.64.0.1"), null, wrong);
  });

  test("does not reach the log or the page with odd characters", async () => {
    const text = (await new Tailnet().whois("100.64.0.1")).replace(
      "owner@example.com",
      "a\\n\\u202etrust: <b>",
    );
    const node = parseWhois(text, "100.64.0.1")!;
    assert.equal(node.login, "a trust: <b>");
    const page = waitingPage(node, "ABC234");
    assert.ok(page.includes("a trust: &#60;b&#62;") && page.includes("ABC-234"));
    assert.doesNotMatch(page, /<script|<b>/);
    // The dark colours have to end up inside of the media query.
    assert.match(page, /prefers-color-scheme: dark\) \{ :root \{[^}]*--base: #09090b[^}]*\}\s*\}/);
  });
});

describe("without an answer of Tailscale", () => {
  test("only the host itself gets in", async () => {
    const { tailnet, visit, approve } = await start([other()]);
    await approve(OTHER, "n20");
    for (const how of ["error", "garbage"] as const) {
      tailnet.broken = how;
      for (const ip of [PHONE, OTHER, "100.64.0.1"]) assert.equal(await visit(ip), "identity_unknown");
      for (const ip of ["127.0.0.1", "::1"]) assert.equal(await visit(ip), "host");
    }
  });

  test("a failed status keeps the last one", async () => {
    const { tailnet, network, visit } = await start();
    tailnet.statusBroken = true;
    await network.refresh(true);
    assert.equal(await visit(PHONE), "owner");
    assert.deepEqual(network.selfIps, tailnet.self.ips);
    assert.equal(network.deviceForNode("n9")?.id, "iphone");
  });

  test("nobody gets in before the first status", async () => {
    const tailnet = new Tailnet();
    tailnet.statusBroken = true;
    const trust = new Trust(await fakeNetwork(tailnet), new WhoIs(tailnet.whois), new TrustStore());
    await assert.rejects(trust.admit("100.64.0.1"), { code: "approval_required" });
    assert.equal((await trust.admit("127.0.0.1")).trust, "host");
  });
});

describe("pairing codes", () => {
  test("approve the device that shows them, and are never listed", async () => {
    const { trust, host, visit, codeFor } = await start([other()]);
    const code = await codeFor(OTHER);
    assert.match(code, /^[2-9A-HJ-NP-Z]{6}$/);
    assert.equal(await codeFor("fd7a:115c:a1e0::20"), code); // The same device.
    const { pending } = trust.state(host);
    const { login, address, tailnet, warning } = pending[0]!;
    assert.deepEqual([login, tailnet, warning], ["guest@example.com", DOMAIN, null]);
    assert.equal(address, "fd7a:115c:a1e0::20");
    assert.ok(!JSON.stringify(trust.state(host)).includes(code));
    trust.approve(host, "n20", `${code.slice(0, 3).toLowerCase()}-${code.slice(3)} `);
    assert.equal(await visit(OTHER), "approved");
    assert.throws(() => trust.approve(host, "n20", code), { code: "not_found" });
  });

  test("belong to one device", async () => {
    const { trust, host, codeFor } = await start([other(), other({ ...machine("guest", 21), user: 3 })]);
    const [first, second] = [await codeFor(OTHER), await codeFor("100.64.0.21")];
    assert.notEqual(first, second);
    assert.throws(() => trust.approve(host, "n20", second), { code: "wrong_code" });
  });

  test("end after ten minutes and after five wrong ones", async () => {
    const { trust, host, clock, codeFor } = await start([other()]);
    const first = await codeFor(OTHER);
    clock.now += 10 * 60_000;
    assert.throws(() => trust.approve(host, "n20", first), { code: "not_found" });
    const second = await codeFor(OTHER);
    assert.notEqual(second, first);
    for (let i = 0; i < 5; i++)
      assert.throws(() => trust.approve(host, "n20", i ? "AAAAAA" : ""), { code: "wrong_code" });
    assert.throws(() => trust.approve(host, "n20", second), { code: "not_found" });
    assert.notEqual(await codeFor(OTHER), second);
  });

  test("cannot be tried or made without end", async () => {
    const { trust, host, clock, visit, tailnet } = await start([other()]);
    // Five wrong ones use a code up.
    for (let round = 0; round < 5; round++) {
      for (let i = 0; i < 10; i++) {
        assert.ok(isPending(await visit(OTHER)));
        assert.throws(() => trust.approve(host, "n20", "AAAAAA"), { code: "wrong_code" });
      }
      assert.throws(() => trust.approve(host, "n20", "AAAAAA"), { code: "rate_limited" });
      clock.now += 60_000;
    }
    // That were ten codes. A new key does not help.
    assert.deepEqual(await visit(OTHER), { code: null });
    tailnet.peers = [other({ key: "b" })];
    assert.deepEqual(await visit(OTHER), { code: null });
    clock.now += 60 * 60_000;
    assert.ok(isPending(await visit(OTHER)));
  });

  test("are kept for a few devices of each user only", async () => {
    const many = Array.from({ length: 8 }, (_, i) => machine("m" + i, 30 + i, { user: 2 }));
    const { trust, visit } = await start([...many, machine("late", 50, { user: 3 })]);
    for (const { ips } of many) await visit(ips[0]!);
    assert.equal(trust.pendingCount, 5);
    assert.ok(isPending(await visit("100.64.0.50")));
  });

  test("are gone for an hour after a refusal", async () => {
    const { trust, host, clock, visit } = await start([other()]);
    await visit(OTHER);
    trust.deny(host, "n20");
    assert.deepEqual(await visit(OTHER), { code: null });
    clock.now += 60 * 60_000;
    assert.ok(isPending(await visit(OTHER)));
  });

  test("follow the key of a device, which takes one place only", async () => {
    const { trust, host, tailnet, visit, codeFor } = await start([other()]);
    const first = await codeFor(OTHER);
    tailnet.peers = [other({ key: "b" })];
    const second = await codeFor(OTHER);
    assert.notEqual(second, first);
    assert.equal(trust.state(host).pending.length, 1);
    assert.throws(() => trust.approve(host, "n20", first), { code: "wrong_code" });
    trust.deny(host, "n20");
    tailnet.peers = [other({ key: "c" })];
    assert.deepEqual(await visit(OTHER), { code: null });
  });

  test("are not given to a device with an expired key", async () => {
    const { trust, visit } = await start([other({ expired: true })]);
    assert.equal(await visit(OTHER), "key_expired");
    assert.equal(trust.pendingCount, 0);
  });

  test("come with a warning about similar names", async () => {
    const names = ["iphone-1", "Mac-Mini-2", "iphone-pro"];
    const { trust, host, visit } = await start(names.map((name, i) => machine(name, 30 + i, { user: 2 })));
    for (const i of names.keys()) await visit("100.64.0.3" + i);
    assert.deepEqual(
      trust.state(host).pending.map(({ warning }) => warning),
      ["same-name", "same-name", null],
    );
    trust.setMode(host, "approved-only");
    await visit(PHONE); // Does not resemble itself.
    assert.equal(trust.state(host).pending.at(-1)!.warning, null);
  });

  test("do not let a device approve itself", async () => {
    const { trust, host, tailnet, codeFor } = await start([other()]);
    const code = await codeFor(OTHER);
    const node = (await new WhoIs(tailnet.whois).find(OTHER))!;
    const itself = { ...host, trust: "approved" as const, node, key: node.id };
    assert.throws(() => trust.approve(itself, "n20", code), { code: "forbidden" });
  });
});

describe("approvals", () => {
  test("end with a new key, and say so", async () => {
    const { tailnet, trust, host, visit, approve } = await start([other()]);
    await approve(OTHER, "n20");
    tailnet.peers = [other({ key: "b" })];
    assert.ok(isPending(await visit(OTHER)));
    assert.equal(trust.state(host).pending[0]!.warning, "key-changed");
    await approve(OTHER, "n20");
    assert.equal(await visit(OTHER), "approved");
    assert.equal(trust.state(host).approved.length, 1);
    // The old key is worth nothing any more.
    tailnet.peers = [other()];
    assert.ok(isPending(await visit(OTHER)));
  });

  test("outlast a new name, but not a move to another tailnet", async () => {
    const { tailnet, network, trust, host, visit, approve } = await start([other()]);
    await approve(OTHER, "n20");
    tailnet.peers = [other({ dnsName: `renamed.${DOMAIN}.`, hostName: "renamed" })];
    assert.equal(await visit(OTHER), "approved");
    tailnet.peers = [other({ dnsName: "guest.tail001.ts.net.", sharer: 1 })];
    assert.ok(isPending(await visit(OTHER)));
    tailnet.peers = [other()];
    tailnet.id = "T2"; // Now the host has moved.
    await network.refresh(true);
    assert.ok(isPending(await visit(OTHER)));
    assert.equal(trust.state(host).approved[0]!.active, false);
  });

  test("are possible for shared and tagged machines", async () => {
    for (const more of [{ dnsName: "guest.tail001.ts.net.", sharer: 1 }, { tags: ["tag:ci"] }]) {
      const { visit, approve } = await start([other(more)]);
      await approve(OTHER, "n20");
      assert.equal(await visit(OTHER), "approved");
      await rm(FILE);
    }
  });

  test("are kept in a private file, which is replaced as a whole", async () => {
    const { trust, host, make, visit, approve } = await start([other()]);
    await writeFile(FILE, "{}", { mode: 0o644 });
    await approve(OTHER, "n20");
    assert.equal((await stat(FILE)).mode & 0o777, 0o600);
    assert.deepEqual(await readdir(base), ["trust.json"]);
    assert.equal(await visit(OTHER, make()), "approved");
    trust.revoke(host, "n20");
    assert.ok(isPending(await visit(OTHER, make())));
    assert.throws(() => trust.revoke(host, "n20"), { code: "not_found" });
  });

  test("are off, as is the trust in the owner, when the file is damaged", async () => {
    for (const text of ["", "{", "[]", '{"trust":"everyone","approved":[]}', '{"trust":"owner"}']) {
      await writeFile(FILE, text);
      const { visit } = await start();
      assert.ok(isPending(await visit(PHONE)), text);
      assert.equal(await visit("127.0.0.1"), "host");
    }
    await writeFile(FILE, '{"trust":"owner","approved":[{"id":"n20"}, null]}');
    const { visit } = await start([other()]);
    assert.ok(isPending(await visit(OTHER)));
    assert.equal(await visit(PHONE), "owner");
  });

  test("are not given when they cannot be saved, but taken in any case", async () => {
    const { trust, host, codeFor, visit, approve, make } = await start([other()]);
    const code = await codeFor(OTHER);
    const { save } = TrustStore.prototype;
    TrustStore.prototype.save = () => {
      throw Object.assign(new Error("full"), { code: "not_saved" });
    };
    try {
      assert.throws(() => trust.approve(host, "n20", code), { code: "not_saved" });
      assert.ok(isPending(await visit(OTHER)));
      TrustStore.prototype.save = save;
      await approve(OTHER, "n20");
      TrustStore.prototype.save = () => {
        throw Object.assign(new Error("full"), { code: "not_saved" });
      };
      assert.throws(() => trust.revoke(host, "n20"), { code: "not_saved" });
      assert.ok(isPending(await visit(OTHER)));
      // After a restart, the old file must not count.
      assert.ok(isPending(await visit(OTHER, make())));
      assert.ok(isPending(await visit(PHONE, make())));
    } finally {
      TrustStore.prototype.save = save;
    }
    await trust.recheck(); // Saves it now.
    assert.equal(await visit(PHONE, make()), "owner");
    assert.ok(isPending(await visit(OTHER, make())));
  });

  test("leave a trace in the log, without the code", async (t) => {
    const log = t.mock.method(console, "log", () => {});
    const { trust, host, codeFor } = await start([other()]);
    const code = await codeFor(OTHER);
    assert.throws(() => trust.approve(host, "n20", "AAAAAA"));
    trust.approve(host, "n20", code);
    trust.revoke(host, "n20");
    const lines = log.mock.calls.map((call) => String(call.arguments[0]));
    for (const word of ["refused", "wrong code", "approved by 127.0.0.1", "revoked by"])
      assert.ok(
        lines.some((line) => line.includes(word)),
        word,
      );
    assert.ok(!lines.join().includes(code));
  });
});

describe("strict mode", () => {
  test("asks the owner's devices too, except the one that turned it on", async () => {
    const { trust, host, visit, approve, make } = await start([machine("ipad", 10), other()]);
    await approve(OTHER, "n20");
    trust.setMode(await trust.admit(PHONE), "approved-only");
    assert.equal(await visit(PHONE), "approved");
    assert.equal(await visit(OTHER), "approved");
    assert.ok(isPending(await visit("100.64.0.10")));
    assert.equal(await visit("127.0.0.1"), "host");
    assert.equal(await visit("100.64.0.1"), "host");
    assert.deepEqual(trust.state(host).owned, []);
    assert.ok(isPending(await visit("100.64.0.10", make())));
    trust.setMode(host, "owner");
    assert.equal(await visit("100.64.0.10"), "owner");
  });
});

describe("open connections", () => {
  test("end with the trust, and only those", async () => {
    const { trust, host, approve } = await start([other(), machine("ipad", 10)]);
    await approve(OTHER, "n20");
    const ended: string[] = [];
    const open = async (ip: string) => trust.sessions.add(await trust.admit(ip), () => void ended.push(ip));
    for (const ip of [OTHER, "fd7a:115c:a1e0::20", PHONE, "127.0.0.1"]) await open(ip);
    (await open(OTHER))(); // Closed before.
    trust.revoke(host, "n20");
    assert.deepEqual(ended.splice(0), [OTHER, "fd7a:115c:a1e0::20"]);
    trust.setMode(host, "approved-only");
    assert.deepEqual(ended, [PHONE]);
  });

  test("do not start when the trust has ended in the meantime", async () => {
    const { trust, host, approve } = await start([other()]);
    await approve(OTHER, "n20");
    const client = await trust.admit(OTHER);
    trust.revoke(host, "n20");
    assert.throws(() => trust.open(client, () => {}), { code: "approval_required" });
    assert.deepEqual(trust.sessions.clients, []);
  });

  test("are checked again: another machine ends them at once, a failure of Tailscale the second time", async () => {
    const { trust, tailnet } = await start([machine("ipad", 10)]);
    const ended: string[] = [];
    const open = async (ip: string) => trust.sessions.add(await trust.admit(ip), () => void ended.push(ip));
    await open(PHONE);
    await open("100.64.0.10");
    await trust.recheck();
    assert.deepEqual(ended, []);
    // Also when the new one would be trusted itself.
    tailnet.peers = [machine("iphone", 9, { key: "c" }), machine("ipad", 10)];
    await trust.recheck();
    assert.deepEqual(ended.splice(0), [PHONE]);
    tailnet.broken = "error";
    await trust.recheck();
    tailnet.broken = false;
    await trust.recheck();
    tailnet.broken = "error";
    await trust.recheck();
    assert.deepEqual(ended, []);
    await trust.recheck();
    assert.deepEqual(ended, ["100.64.0.10"]);
  });
});

describe("the address of a request", () => {
  const from = (remoteAddress: string, headers: Record<string, string> = {}) =>
    ({ socket: { remoteAddress }, headers, url: "/api/health", method: "GET" }) as unknown as IncomingMessage;
  const address = (peer: string, headers?: Record<string, string>) => {
    try {
      return clientAddress(from(peer, headers));
    } catch (error) {
      return (error as { code: string }).code;
    }
  };

  test("is the one of the connection. Only this Mac may forward another", () => {
    const claims = {
      "x-forwarded-for": PHONE,
      "x-real-ip": PHONE,
      forwarded: `for=${PHONE}`,
      "tailscale-user-login": "owner@example.com",
      "tailscale-user-name": "Owner",
    };
    assert.equal(address(OTHER, claims), OTHER);
    assert.equal(address("::ffff:" + OTHER, claims), OTHER);
    assert.equal(address(OTHER, { "x-forwarded-for": "127.0.0.1" }), OTHER);
    assert.equal(address("127.0.0.1", claims), PHONE);
    assert.equal(address("192.168.1.5", claims), "ip_forbidden");
  });

  test("has to be exactly one, and a proxy without one is not this Mac", () => {
    for (const list of [`127.0.0.1`, `${PHONE}, ${OTHER}`, `${PHONE},`, "", "localhost", "203.0.113.9"])
      assert.equal(address("127.0.0.1", { "x-forwarded-for": list }), "ip_forbidden", list);
    for (const name of ["x-forwarded-host", "x-forwarded-proto", "forwarded", "via", "tailscale-user-login"])
      assert.equal(address("::1", { [name]: "x" }), "ip_forbidden", name);
    assert.equal(address("127.0.0.1"), "127.0.0.1");
  });

  test("decides alone who somebody is", async () => {
    const { network, trust } = await start([other()]);
    const visit = (request: IncomingMessage) => authorize(request, network, trust, "http");
    const host = "100.64.0.1:4848";
    const claims = { host, "x-forwarded-for": PHONE, "tailscale-user-login": "owner@example.com" };
    await assert.rejects(visit(from(OTHER, claims)), { code: "approval_required" });
    assert.equal((await visit(from(PHONE, { host }))).trust, "owner");
    assert.equal((await visit(from("127.0.0.1", { host: "localhost:4848" }))).trust, "host");
    // A proxy that says nothing would bring its own host name.
    await assert.rejects(visit(from("127.0.0.1", { host })), { code: "host_forbidden" });
  });
});
