import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { findSelfDnsName, findSelfTailscaleIps, parseTailscaleStatus } from "../server/tailscale/status.ts";

function makeFullStatusFixture() {
  return {
    BackendState: "Running",
    Self: {
      HostName: "lab-mac-mini",
      DNSName: "lab-mac-mini.tail00001.ts.net.",
      OS: "macOS",
      TailscaleIPs: ["fd7a:115c:a1e0::10", "100.64.10.1"],
      Online: true,
      LastSeen: "0001-01-01T00:00:00Z",
    },
    Peer: {
      "nodekey:iphone": {
        HostName: "localhost",
        DNSName: "lab-iphone17.tail00001.ts.net.",
        OS: "iOS",
        TailscaleIPs: ["100.64.10.4", "fd7a:115c:a1e0::14"],
        Online: true,
        LastSeen: "2026-12-28T01:00:00Z",
      },
      "nodekey:extra-linux": {
        HostName: "build-server",
        DNSName: "build-server.tail00001.ts.net.",
        OS: "linux",
        TailscaleIPs: ["100.64.10.99"],
        Online: true,
        LastSeen: "2026-12-28T01:00:00Z",
      },
      "nodekey:air": {
        HostName: "lab-macbook-air",
        DNSName: "lab-macbook-air.tail00001.ts.net.",
        OS: "macOS",
        TailscaleIPs: ["100.64.10.2", "fd7a:115c:a1e0::12"],
        Online: false,
        LastSeen: "2026-12-27T18:30:00Z",
      },
      "nodekey:ipad": {
        HostName: "localhost",
        DNSName: "lab-ipad-air.tail00001.ts.net.",
        OS: "iOS",
        TailscaleIPs: ["100.64.10.3", "fd7a:115c:a1e0::13"],
        Online: true,
        LastSeen: "0001-01-01T00:00:00Z",
      },
    },
  };
}

describe("parseTailscaleStatus", () => {
  it("ignores machines shared from another tailnet, whatever they are called", () => {
    const status = makeFullStatusFixture();
    const impostor = {
      ...status.Peer["nodekey:air"],
      DNSName: "macbook-air.tailnet.ts.net.",
      TailscaleIPs: ["100.64.10.66"],
      Online: true,
    };
    const airOf = (raw: object) => parseTailscaleStatus(raw).find((device) => device.id === "macbook-air");
    const shared = { ...status, Peer: { ...status.Peer, "nodekey:impostor": impostor } };
    for (const known of [
      { MagicDNSSuffix: "tail00001.ts.net" },
      { CurrentTailnet: { MagicDNSSuffix: "tail00001.ts.net" } },
    ]) {
      assert.equal(airOf({ ...shared, ...known })?.tailscaleIp, "100.64.10.2");
    }
    const sharee = { ...status, Peer: { "nodekey:sharee": { ...impostor, ShareeNode: true } } };
    assert.equal(airOf(sharee)?.tailscaleIp, "");
  });

  it("returns 4 devices in canonical order with neutral labels and stripped DNS dots", () => {
    const devices = parseTailscaleStatus(makeFullStatusFixture());

    assert.equal(devices.length, 4);
    assert.deepEqual(
      devices.map((d) => d.id),
      ["mac-mini", "macbook-air", "ipad-air", "iphone"],
    );
    assert.deepEqual(
      devices.map((d) => d.name),
      ["Mac mini", "MacBook Air", "iPad Air", "iPhone 17 Pro"],
    );

    const [mini, air, ipad, iphone] = devices;
    assert.ok(mini && air && ipad && iphone);

    assert.deepEqual(mini, {
      id: "mac-mini",
      name: "Mac mini",
      dnsName: "lab-mac-mini.tail00001.ts.net",
      tailscaleIp: "100.64.10.1",
      os: "macOS",
      online: true,
      isHost: true,
      lastSeen: null,
      latencyMs: null,
      supportsVnc: true,
      supportsTerminal: true,
      supportsTelemetry: true,
    });

    assert.deepEqual(air, {
      id: "macbook-air",
      name: "MacBook Air",
      dnsName: "lab-macbook-air.tail00001.ts.net",
      tailscaleIp: "100.64.10.2",
      os: "macOS",
      online: false,
      isHost: false,
      lastSeen: "2026-12-27T18:30:00Z",
      latencyMs: null,
      supportsVnc: true,
      supportsTerminal: true,
      supportsTelemetry: true,
    });

    assert.deepEqual(ipad, {
      id: "ipad-air",
      name: "iPad Air",
      dnsName: "lab-ipad-air.tail00001.ts.net",
      tailscaleIp: "100.64.10.3",
      os: "iOS",
      online: true,
      isHost: false,
      lastSeen: null,
      latencyMs: null,
      supportsVnc: false,
      supportsTerminal: false,
      supportsTelemetry: false,
    });

    assert.deepEqual(iphone, {
      id: "iphone",
      name: "iPhone 17 Pro",
      dnsName: "lab-iphone17.tail00001.ts.net",
      tailscaleIp: "100.64.10.4",
      os: "iOS",
      online: true,
      isHost: false,
      lastSeen: "2026-12-28T01:00:00Z",
      latencyMs: null,
      supportsVnc: false,
      supportsTerminal: false,
      supportsTelemetry: false,
    });
  });

  it("accepts a JSON string input", () => {
    const json = JSON.stringify(makeFullStatusFixture());
    const devices = parseTailscaleStatus(json);
    assert.equal(devices.length, 4);
    assert.equal(devices[0]?.online, true);
    assert.equal(devices[0]?.tailscaleIp, "100.64.10.1");
  });

  it("falls back to HostName with space/case normalization when DNSName does not match", () => {
    const devices = parseTailscaleStatus({
      BackendState: "Running",
      Self: {
        HostName: "Work Mac mini",
        DNSName: "node-01.tail00001.ts.net.",
        OS: "macOS",
        TailscaleIPs: ["100.64.20.1"],
        Online: true,
      },
      Peer: {
        "nodekey:1": {
          HostName: "Portable MacBook Air",
          DNSName: "",
          OS: "macOS",
          TailscaleIPs: ["100.64.20.2"],
          Online: true,
        },
        "nodekey:2": {
          HostName: "Tablet iPad Air",
          DNSName: "node-03.tail00001.ts.net.",
          OS: "iOS",
          TailscaleIPs: ["100.64.20.3"],
          Online: true,
        },
      },
    });

    assert.equal(devices[0]?.tailscaleIp, "100.64.20.1");
    assert.equal(devices[0]?.isHost, true);
    assert.equal(devices[1]?.tailscaleIp, "100.64.20.2");
    assert.equal(devices[2]?.tailscaleIp, "100.64.20.3");
    // Missing iPhone produces an offline placeholder.
    assert.deepEqual(devices[3], {
      id: "iphone",
      name: "iPhone 17 Pro",
      dnsName: "",
      tailscaleIp: "",
      os: "iOS",
      online: false,
      isHost: false,
      lastSeen: null,
      latencyMs: null,
      supportsVnc: false,
      supportsTerminal: false,
      supportsTelemetry: false,
    });
  });

  it("prefers an online peer when multiple peers match the same device", () => {
    const devices = parseTailscaleStatus({
      BackendState: "Running",
      Self: {
        HostName: "lab-mac-mini",
        DNSName: "lab-mac-mini.tail00001.ts.net.",
        OS: "macOS",
        TailscaleIPs: ["100.64.30.1"],
        Online: true,
      },
      Peer: {
        "nodekey:air-old": {
          HostName: "old-macbook-air",
          DNSName: "old-macbook-air.tail00001.ts.net.",
          OS: "macOS",
          TailscaleIPs: ["100.64.30.20"],
          Online: false,
          LastSeen: "2026-01-01T00:00:00Z",
        },
        "nodekey:air-new": {
          HostName: "new-macbook-air",
          DNSName: "new-macbook-air.tail00001.ts.net.",
          OS: "macOS",
          TailscaleIPs: ["100.64.30.21"],
          Online: true,
          LastSeen: "0001-01-01T00:00:00Z",
        },
      },
    });

    const air = devices[1];
    assert.ok(air);
    assert.equal(air.online, true);
    assert.equal(air.tailscaleIp, "100.64.30.21");
    assert.equal(air.dnsName, "new-macbook-air.tail00001.ts.net");
  });

  it("marks all devices offline when BackendState is not Running", () => {
    const fixture = makeFullStatusFixture();
    fixture.BackendState = "Stopped";

    const devices = parseTailscaleStatus(fixture);
    assert.equal(devices.length, 4);
    assert.equal(
      devices.every((d) => d.online === false),
      true,
    );
  });

  it("returns 4 offline placeholders on malformed input without throwing", () => {
    const malformedInputs: unknown[] = [
      null,
      undefined,
      "",
      "{not valid json",
      42,
      [],
      { BackendState: "Running", Self: "bad", Peer: 123 },
    ];

    for (const input of malformedInputs) {
      const devices = parseTailscaleStatus(input);
      assert.equal(devices.length, 4);
      assert.deepEqual(
        devices.map((d) => d.id),
        ["mac-mini", "macbook-air", "ipad-air", "iphone"],
      );
      assert.equal(
        devices.every((d) => d.online === false && d.dnsName === "" && d.tailscaleIp === ""),
        true,
      );
    }
  });
});

describe("findSelfTailscaleIps and findSelfDnsName", () => {
  it("extracts valid Tailscale IPs of Self and filters out non-Tailscale IPs", () => {
    const ips = findSelfTailscaleIps({
      Self: {
        TailscaleIPs: ["100.64.10.1", "fd7a:115c:a1e0::10", "192.168.77.100", "100.64.10.1", "not-an-ip"],
      },
    });

    assert.deepEqual(ips, ["100.64.10.1", "fd7a:115c:a1e0::10"]);
    assert.deepEqual(findSelfTailscaleIps("{invalid"), []);
    assert.deepEqual(findSelfTailscaleIps(null), []);
  });

  it("extracts Self DNSName without trailing dot", () => {
    assert.equal(
      findSelfDnsName({
        Self: { DNSName: "lab-mac-mini.tail00001.ts.net." },
      }),
      "lab-mac-mini.tail00001.ts.net",
    );
    assert.equal(
      findSelfDnsName(JSON.stringify({ Self: { DNSName: "demo.tail00001.ts.net." } })),
      "demo.tail00001.ts.net",
    );
    assert.equal(findSelfDnsName({ Self: { DNSName: "" } }), null);
    assert.equal(findSelfDnsName({ Self: {} }), null);
    assert.equal(findSelfDnsName("{bad"), null);
  });
});
