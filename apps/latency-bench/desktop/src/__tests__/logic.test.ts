import { describe, expect, test } from "nsh/test";
import {
  BenchRecorder,
  benchRecorder,
  clearPayloadCache,
  describeRun,
  describeRunKey,
  echoMeta,
  formatDuration,
  MODES,
  payloadByteLength,
  payloadOf,
  SIZES,
  sizeById,
  toHex,
  type BenchRun,
} from "../../../shared/bench";

describe("latency-bench pure logic", () => {
  test("sizes cover the seven byte tiers, 0 B is the noop floor", () => {
    expect(SIZES.map((size) => size.id)).toEqual([
      "0",
      "1kb",
      "16kb",
      "128kb",
      "1mb",
      "4mb",
      "8mb",
    ]);
    expect(SIZES.map((size) => size.bytes)).toEqual([
      0,
      1024,
      16 * 1024,
      128 * 1024,
      1024 * 1024,
      4 * 1024 * 1024,
      8 * 1024 * 1024,
    ]);
    expect(sizeById("0")?.bytes).toBe(0);
    expect(sizeById("8mb")?.label).toBe("8 MB");
    expect(sizeById("nope")).toBeUndefined();
    expect(MODES.map((mode) => mode.id)).toEqual(["ack", "full"]);
  });

  test("payload byte length counts UTF-8 bytes without DOM encoders", () => {
    expect(payloadByteLength("")).toBe(0);
    expect(payloadByteLength("abc")).toBe(3);
    expect(payloadByteLength("中文")).toBe(6);
    expect(payloadByteLength("é")).toBe(2);
    expect(payloadByteLength("😀")).toBe(4);
    expect(payloadByteLength("a中😀")).toBe(1 + 3 + 4);
    expect(payloadByteLength(payloadOf(1024))).toBe(1024);
    expect(payloadByteLength(payloadOf(16 * 1024))).toBe(16 * 1024);
  });

  test("payload cache returns the same string and avoids rebuilding", () => {
    clearPayloadCache();
    const first = payloadOf(1024);
    const second = payloadOf(1024);
    expect(first.length).toBe(1024);
    expect(first === second).toBe(true);
    expect(payloadOf(0)).toBe("");
    clearPayloadCache();
    const fresh = payloadOf(1024);
    expect(fresh.length).toBe(1024);
  });

  test("duration formatting keeps sub-100ms at one decimal and rounds above", () => {
    expect(formatDuration(0)).toBe("0");
    expect(formatDuration(0.04)).toBe("0");
    expect(formatDuration(12.34)).toBe("12.3");
    expect(formatDuration(99.95)).toBe("100");
    expect(formatDuration(100)).toBe("100");
    expect(formatDuration(123.6)).toBe("124");
  });

  test("echo metadata keeps len and hex hash, malformed replies stay empty", () => {
    expect(echoMeta({ mode: "ack", len: 1024, hash: 2748 })).toEqual({ len: 1024, hash: "abc" });
    expect(echoMeta({ len: 5, hash: "1a2b" })).toEqual({ len: 5, hash: "1a2b" });
    expect(echoMeta(null)).toEqual({});
    expect(echoMeta({ len: "5", hash: {} })).toEqual({});
    expect(toHex(255)).toBe("ff");
  });

  test("run descriptions stay honest for success and failure rows", () => {
    const ok: BenchRun = {
      seq: 1,
      sizeId: "1kb",
      sizeLabel: "1 KB",
      bytes: 1024,
      mode: "ack",
      ok: true,
      tClick: 10,
      tResp: 22,
      tDone: 27,
      len: 1024,
      hash: "abc",
    };
    expect(describeRunKey(ok)).toBe("#1 · 1 KB · ack");
    expect(describeRun(ok)).toBe("命令 12 ms · 渲染 5 ms · 全环 17 ms");
    const failed: BenchRun = {
      seq: 2,
      sizeId: "0",
      sizeLabel: "0 B (noop)",
      bytes: 0,
      mode: "noop",
      ok: false,
      error: "ERR_PERMISSION_DENIED",
    };
    expect(describeRunKey(failed)).toBe("#2 · 0 B (noop) · noop");
    expect(describeRun(failed)).toBe("失败：ERR_PERMISSION_DENIED");
  });

  test("module recorder keeps an ordered raw sequence and notifies listeners", () => {
    const recorder = new BenchRecorder();
    const seen: number[] = [];
    const off = recorder.onRecord((record) => seen.push(record.seq));
    const a: BenchRun = {
      seq: recorder.nextSeq(),
      sizeId: "0",
      sizeLabel: "0 B (noop)",
      bytes: 0,
      mode: "noop",
      ok: true,
    };
    const b: BenchRun = {
      seq: recorder.nextSeq(),
      sizeId: "1kb",
      sizeLabel: "1 KB",
      bytes: 1024,
      mode: "full",
      ok: true,
    };
    recorder.push(a);
    off();
    recorder.push(b);
    expect(recorder.runs.map((run) => run.seq)).toEqual([1, 2]);
    expect(seen).toEqual([1]);
    recorder.reset();
    expect(recorder.runs.length).toBe(0);
    expect(recorder.nextSeq()).toBe(1);
    expect(benchRecorder instanceof BenchRecorder).toBe(true);
  });
});
