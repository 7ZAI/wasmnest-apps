import { describe, expect, test } from "nsh/test";
import {
  RELAY_CONTROL_PROTOCOL,
  base58Decode,
  decodeEd25519PeerId,
  parseRelayAddr,
  parseRelayImport,
  resolvePeerIdentity,
} from "../../../shared/relay/relayImport";
import {
  RELAY_DEFAULT_PORT,
  RELAY_DEFAULT_VERSION,
  RELAY_IMAGE_REPO,
  buildComposeText,
  buildDockerText,
  buildRelayDeployText,
  buildSystemdText,
  validateAdvertiseHost,
  validateRelayVersion,
} from "../../../shared/relay/relayDeploy";
import {
  parseRelayConfigShare,
  relayImportFromShare,
  relayPeerIdOf,
} from "../../../shared/relay/relayShare";
import {
  effectiveAllowWan,
  isProbeReport,
  partitionWanRows,
  probeErrorKey,
  splitWireError,
  toStoredRelay,
} from "../../../shared/logic";
import { MESSAGES, normalizeLocale, translate } from "../../../shared/i18n";

const PEER_ID = "12D3KooWEgB32or8rjD4jBv6KdABzehxstZ4oFVJV934U9GU387H";
const FINGERPRINT = "d842779d48acb8694b01b0091b72e4b81f7a52bad4bca0ee03cf14e3c689cadb";
const ADDR = `/dns4/relay.example.com/tcp/4001/p2p/${PEER_ID}`;
const ADDR_IP = `/ip4/203.0.113.10/tcp/4001/p2p/${PEER_ID}`;

function payload(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    v: 1,
    kind: "wasmnest-relay",
    relay_version: "0.0.1",
    peer_id: PEER_ID,
    peer_id_sha256: FINGERPRINT,
    control_protocol: RELAY_CONTROL_PROTOCOL,
    addrs: [ADDR],
    access: { mode: "open" },
    quota: { max_circuit_bytes: 1073741824, max_circuit_duration_secs: 3600 },
    ...overrides,
  };
}

function base64Url(text: string): string {
  let binary = "";
  for (const byte of new TextEncoder().encode(text)) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function shareUri(body: Record<string, unknown>): string {
  return `wasmnest://relay-config/${base64Url(JSON.stringify(body))}`;
}

describe("relay import payload", () => {
  test("base58 / ed25519 PeerId decode and fingerprint", async () => {
    expect([...(base58Decode("1") ?? [])]).toEqual([0]);
    expect([...(base58Decode("2") ?? [])]).toEqual([1]);
    expect(base58Decode("0OIl")).toBeNull();
    expect(decodeEd25519PeerId(PEER_ID)?.length).toBe(32);
    const identity = await resolvePeerIdentity(PEER_ID);
    expect(identity?.fingerprint).toBe(FINGERPRINT);
    expect(decodeEd25519PeerId("12D3KooW")).toBeNull();
    expect(decodeEd25519PeerId("not-a-peer-id")).toBeNull();
    expect(await resolvePeerIdentity("not-a-peer-id")).toBeNull();
  });

  test("relay address shape validation", () => {
    expect(parseRelayAddr(ADDR)).toEqual({ ok: true, peerId: PEER_ID });
    expect(parseRelayAddr(ADDR_IP)).toEqual({ ok: true, peerId: PEER_ID });
    expect(parseRelayAddr(`/ip6/2001:db8::1/tcp/4001/p2p/${PEER_ID}`)).toEqual({
      ok: true,
      peerId: PEER_ID,
    });
    expect(parseRelayAddr(`${ADDR}/p2p-circuit`)).toEqual({
      ok: false,
      errorKey: "relay.error.addrShape",
    });
    expect(parseRelayAddr(`${ADDR}/ws`)).toEqual({ ok: false, errorKey: "relay.error.addrShape" });
    expect(parseRelayAddr(`/dns4/relay.example.com/tcp/4001`)).toEqual({
      ok: false,
      errorKey: "relay.error.addrShape",
    });
    expect(parseRelayAddr(`/dns4/relay.example.com/tcp/0/p2p/${PEER_ID}`)).toEqual({
      ok: false,
      errorKey: "relay.error.addrShape",
    });
    expect(parseRelayAddr("/dns4/relay.example.com/tcp/4001/p2p/abc")).toEqual({
      ok: false,
      errorKey: "relay.error.peerId",
    });
  });

  test("JSON payload parses to camelCase and recomputes fingerprint", async () => {
    const result = await parseRelayImport(JSON.stringify(payload()));
    expect(result).toEqual({
      ok: true,
      value: {
        relayAddrs: [ADDR],
        peerId: PEER_ID,
        peerIdSha256: FINGERPRINT,
        accessMode: "open",
        relayVersion: "0.0.1",
        controlProtocol: RELAY_CONTROL_PROTOCOL,
        quota: { maxCircuitBytes: 1073741824, maxCircuitDurationSecs: 3600 },
        source: "json",
      },
    });
    expect(await parseRelayImport(JSON.stringify(payload({ v: 2 })))).toEqual({
      ok: false,
      errorKey: "relay.error.version",
      detail: "v=2",
    });
    expect(await parseRelayImport(JSON.stringify(payload({ kind: "other" })))).toMatchObject({
      ok: false,
      errorKey: "relay.error.kind",
    });
    expect(
      await parseRelayImport(
        JSON.stringify(payload({ control_protocol: "/wasmnest/relay-control/2" })),
      ),
    ).toMatchObject({ ok: false, errorKey: "relay.error.controlProtocol" });
    expect(
      await parseRelayImport(JSON.stringify(payload({ peer_id_sha256: "0".repeat(64) }))),
    ).toEqual({ ok: false, errorKey: "relay.error.fingerprintMismatch" });
    expect(
      await parseRelayImport(JSON.stringify(payload({ peer_id_sha256: undefined }))),
    ).toEqual({ ok: false, errorKey: "relay.error.fingerprintMissing" });
  });

  test("multi-peer and mismatched address peers are rejected", async () => {
    const otherPeer = "12D3KooWD3eckifWpRn9wQpMG9R9hX3sD158z7EqHWmweQAJU5SA";
    expect(
      await parseRelayImport(
        JSON.stringify(payload({ addrs: [`/dns4/relay.example.com/tcp/4001/p2p/${otherPeer}`] })),
      ),
    ).toMatchObject({ ok: false, errorKey: "relay.error.addrPeer" });
    expect(
      await parseRelayImport(
        JSON.stringify(payload({ addrs: [ADDR, `/ip4/203.0.113.10/tcp/4001/p2p/${otherPeer}`] })),
      ),
    ).toMatchObject({ ok: false, errorKey: "relay.error.multiPeer" });
    expect(await parseRelayImport(JSON.stringify(payload({ access: { mode: "closed" } })))).toEqual(
      { ok: false, errorKey: "relay.error.access" },
    );
    expect(
      await parseRelayImport(
        JSON.stringify(payload({ quota: { max_circuit_bytes: -1, max_circuit_duration_secs: 1 } })),
      ),
    ).toEqual({ ok: false, errorKey: "relay.error.quota" });
    expect(await parseRelayImport(JSON.stringify(payload({ addrs: [] })))).toEqual({
      ok: false,
      errorKey: "relay.error.addrs",
    });
  });

  test("text payload (print-addrs) and metadata validation", async () => {
    const text = [
      ADDR,
      `peerId: ${PEER_ID}`,
      `peerIdSha256: ${FINGERPRINT}`,
      "access: open",
      `controlProtocol: ${RELAY_CONTROL_PROTOCOL}`,
    ].join("\n");
    expect(await parseRelayImport(text)).toEqual({
      ok: true,
      value: {
        relayAddrs: [ADDR],
        peerId: PEER_ID,
        peerIdSha256: FINGERPRINT,
        accessMode: "open",
        relayVersion: null,
        controlProtocol: RELAY_CONTROL_PROTOCOL,
        quota: null,
        source: "text",
      },
    });
    expect(await parseRelayImport(ADDR_IP)).toMatchObject({
      ok: true,
      value: {
        relayAddrs: [ADDR_IP],
        peerId: PEER_ID,
        peerIdSha256: FINGERPRINT,
        accessMode: null,
        controlProtocol: null,
        source: "text",
      },
    });
    expect(
      await parseRelayImport(
        [ADDR, "peerId: 12D3KooWD3eckifWpRn9wQpMG9R9hX3sD158z7EqHWmweQAJU5SA"].join("\n"),
      ),
    ).toMatchObject({ ok: false, errorKey: "relay.error.addrPeer" });
    expect(await parseRelayImport([ADDR, "hello world"].join("\n"))).toEqual({
      ok: false,
      errorKey: "relay.error.line",
      detail: "hello world",
    });
    expect(
      await parseRelayImport([ADDR, `peerIdSha256: ${"a".repeat(64)}`].join("\n")),
    ).toEqual({ ok: false, errorKey: "relay.error.fingerprintMismatch" });
    expect(await parseRelayImport("   ")).toEqual({ ok: false, errorKey: "relay.error.empty" });
    expect(await parseRelayImport("{ not json")).toEqual({
      ok: false,
      errorKey: "relay.error.json",
    });
    const dup = await parseRelayImport("peerId: a\npeerId: b");
    expect(dup.ok).toBe(false);
    if (!dup.ok) {
      expect(dup.errorKey).toBe("relay.error.metadata");
      expect(dup.detail).toBe("line 2: peerId");
    }
  });

  test("toStoredRelay keeps snake/camel shape and importedAt", () => {
    const stored = toStoredRelay(
      {
        relayAddrs: [ADDR],
        peerId: PEER_ID,
        peerIdSha256: FINGERPRINT,
        accessMode: "open",
        relayVersion: null,
        controlProtocol: null,
        quota: null,
        source: "text",
      },
      new Date("2026-11-08T00:00:00.000Z"),
    );
    expect(stored.importedAt).toBe("2026-11-08T00:00:00.000Z");
    expect(stored.relayAddrs).toEqual([ADDR]);
    expect(stored.version).toBe(1);
  });
});

describe("relay deploy text", () => {
  const INPUT = { advertise: "relay.example.com", port: 4001, version: RELAY_DEFAULT_VERSION };

  test("input validation rejects invalid hosts, ports and tags", () => {
    expect(validateAdvertiseHost("relay.example.com")).toBe(true);
    expect(validateAdvertiseHost("203.0.113.10")).toBe(true);
    expect(validateAdvertiseHost("2001:db8::1")).toBe(true);
    expect(validateAdvertiseHost("relay.example.com/path")).toBe(false);
    expect(validateAdvertiseHost("relay example.com")).toBe(false);
    expect(validateAdvertiseHost("")).toBe(false);
    expect(validateRelayVersion("0.0.1")).toBe(true);
    expect(validateRelayVersion("0.0.1-rc.1")).toBe(true);
    expect(validateRelayVersion("bad tag")).toBe(false);
    expect(buildComposeText({ ...INPUT, advertise: "/bad" })).toEqual({
      ok: false,
      errorKey: "relay.deploy.invalidAdvertise",
    });
    expect(buildComposeText({ ...INPUT, port: 0 })).toEqual({
      ok: false,
      errorKey: "relay.deploy.invalidPort",
    });
    expect(buildComposeText({ ...INPUT, version: "x y" })).toEqual({
      ok: false,
      errorKey: "relay.deploy.invalidTag",
    });
  });

  test("compose / docker / systemd texts", () => {
    const compose = buildComposeText({ ...INPUT, port: 4100, version: "0.2.0" });
    expect(compose.ok).toBe(true);
    if (compose.ok) {
      expect(compose.text).toContain(`image: ${RELAY_IMAGE_REPO}:0.2.0`);
      expect(compose.text).toContain('"4100:4001/tcp"');
      expect(compose.text).toContain(
        "docker compose run --rm relay init --dir /data --advertise relay.example.com",
      );
      expect(compose.text.toLowerCase()).not.toContain("token=");
    }
    const docker = buildDockerText(INPUT);
    expect(docker.ok).toBe(true);
    if (docker.ok) {
      expect(docker.text.indexOf("init --dir /data")).toBeGreaterThan(-1);
      expect(docker.text).toContain(`-p ${RELAY_DEFAULT_PORT}:4001/tcp`);
    }
    const systemd = buildSystemdText(INPUT);
    expect(systemd.ok).toBe(true);
    if (systemd.ok) {
      expect(systemd.text).not.toContain("需同步编辑");
    }
    const custom = buildSystemdText({ ...INPUT, port: 4100 });
    expect(custom.ok).toBe(true);
    if (custom.ok) {
      expect(custom.text).toContain("你选择了 4100");
    }
    const dispatched = buildRelayDeployText("docker", INPUT);
    expect(dispatched.ok ? dispatched.text : "").toContain("Docker 单命令");
  });
});

describe("probe and wan helpers", () => {
  test("splitWireError and probeErrorKey do not guess", () => {
    expect(splitWireError("relay-unreachable: 127.0.0.1:4001 → 拒绝连接")).toEqual({
      code: "relay-unreachable",
      detail: "127.0.0.1:4001 → 拒绝连接",
    });
    expect(splitWireError("probe-rate-limited:")).toEqual({
      code: "probe-rate-limited",
      detail: "",
    });
    expect(splitWireError("something exploded")).toEqual({
      code: "",
      detail: "something exploded",
    });
    expect(splitWireError("permission denied: tunnel:probe").code).toBe("permission");
    expect(probeErrorKey("relay-unreachable")).toBe("relay.probe.errorUnreachable");
    expect(probeErrorKey("tunnel-unavailable")).toBe("relay.probe.unsupported");
    expect(probeErrorKey("weird-code")).toBe("relay.probe.errorUnknown");
  });

  test("isProbeReport validates required fields", () => {
    const report = {
      v: 1,
      addr: ADDR,
      peerId: PEER_ID,
      peerIdSha256: "ab".repeat(32),
      handshakeMs: 12,
      rttMs: null,
      checkedAt: "2026-11-10T13:26:37Z",
    };
    expect(isProbeReport(report)).toBe(true);
    expect(isProbeReport({ ...report, rttMs: 42 })).toBe(true);
    expect(isProbeReport(null)).toBe(false);
    expect(isProbeReport({ ...report, peerId: 42 })).toBe(false);
    expect(isProbeReport({ ...report, handshakeMs: "12" })).toBe(false);
  });

  test("effectiveAllowWan and partitionWanRows", () => {
    expect(effectiveAllowWan(null)).toBe(true);
    expect(effectiveAllowWan({ allowWan: false, note: "", updatedAt: "x" })).toBe(false);
    const policy = {
      "com.wasmnest.bedcode": { allowWan: true, note: "", updatedAt: "t1" },
      "com.wasmnest.auth-center": { allowWan: true, note: "", updatedAt: "t2" },
      "com.wasmnest.gone": { allowWan: true, note: "", updatedAt: "t3" },
    };
    const hosts = [
      { id: "com.wasmnest.bedcode", name: "BedCode", kind: "business-app" },
      { id: "com.wasmnest.auth-center", name: "Auth Center", kind: "internal-business" },
    ];
    const loaded = partitionWanRows(policy, hosts, true);
    expect(loaded.rows.map((row) => row.pluginId)).toEqual(["com.wasmnest.bedcode"]);
    expect(loaded.rows[0].name).toBe("BedCode");
    expect(loaded.orphans.map((row) => row.pluginId)).toEqual([
      "com.wasmnest.auth-center",
      "com.wasmnest.gone",
    ]);
    const unloaded = partitionWanRows(policy, [], false);
    expect(unloaded.rows).toHaveLength(3);
    expect(unloaded.orphans).toHaveLength(0);
  });
});

describe("relay share parsing (mobile path)", () => {
  test("parses v1 share and derives fingerprint from PeerId", async () => {
    const parsed = parseRelayConfigShare(
      shareUri({
        v: 1,
        kind: "ft-relay-config",
        relayAddrs: [ADDR],
        room: "room_1",
        wanPolicy: "allowed",
        generatedAt: 1,
      }),
    );
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.share.relayAddrs).toEqual([ADDR]);
    expect(parsed.share.room).toBe("room_1");
    const imported = await relayImportFromShare(parsed.share);
    expect(imported?.peerId).toBe(PEER_ID);
    expect(imported?.peerIdSha256).toBe(FINGERPRINT);
    expect(imported?.source).toBe("text");
    expect(relayPeerIdOf(ADDR)).toBe(PEER_ID);
  });

  test("rejects unknown version, wrong kind and circuit addresses", () => {
    expect(
      parseRelayConfigShare(shareUri({ v: 2, kind: "ft-relay-config", relayAddrs: [ADDR] })),
    ).toEqual({ ok: false, reason: "version-unsupported" });
    expect(parseRelayConfigShare(shareUri({ v: 1, kind: "other", relayAddrs: [ADDR] }))).toEqual({
      ok: false,
      reason: "malformed",
    });
    expect(
      parseRelayConfigShare(
        shareUri({ v: 1, kind: "ft-relay-config", relayAddrs: [`${ADDR}/p2p-circuit`] }),
      ),
    ).toEqual({ ok: false, reason: "address-invalid" });
  });

  test("multiple relay peers in one share are not merged", async () => {
    const other = ADDR.replace(PEER_ID, "12D3KooWBSCkgKRqQWpPhGGC61TfEWno22bcEGXxQvohhPbQBkud");
    const imported = await relayImportFromShare({
      relayAddrs: [ADDR, other],
      room: "",
      wanPolicy: "allowed",
      deviceName: "",
      generatedAt: 0,
    });
    expect(imported).toBeNull();
  });
});

describe("i18n catalogues", () => {
  test("zh-CN and en expose the same keys and interpolate params", () => {
    const zh = Object.keys(MESSAGES["zh-CN"]).sort();
    const en = Object.keys(MESSAGES.en).sort();
    expect(zh).toEqual(en);
    expect(normalizeLocale("en-US")).toBe("en");
    expect(normalizeLocale("zh-CN")).toBe("zh-CN");
    expect(translate("zh-CN", "relay.state.configured", { count: 2 })).toBe("已配置 2 个地址");
    expect(translate("en", "relay.state.configured", { count: 2 })).toBe("2 address(es) configured");
    expect(translate("en", "missing.key")).toBe("missing.key");
  });
});
