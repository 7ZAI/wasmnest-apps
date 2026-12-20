import { describe, expect, test } from "nsh/test";
import {
  createUtf8StreamDecoder,
  decidePollIntervalMs,
  nextIdleStreak,
} from "../../shared/terminal/pull";

describe("终端 UTF-8 边界解码", () => {
  test("中文跨分片不产生替换字符", () => {
    const decoder = createUtf8StreamDecoder();
    const bytes = Array.from(new TextEncoder().encode("你好"));
    expect(decoder.push(bytes.slice(0, 1))).toBe("");
    expect(decoder.push(bytes.slice(1, 2))).toBe("");
    expect(decoder.push(bytes.slice(2))).toBe("你好");
    expect(decoder.flush()).toBe("");
  });

  test("4 字节 emoji 跨分片完整还原", () => {
    const decoder = createUtf8StreamDecoder();
    const bytes = Array.from(new TextEncoder().encode("a😀b"));
    expect(decoder.push(bytes.slice(0, 2))).toBe("a");
    expect(decoder.push(bytes.slice(2, 5))).toBe("😀");
    expect(decoder.push(bytes.slice(5))).toBe("b");
  });

  test("逐字节输入与整段输入等价", () => {
    const text = "终端 ready ✅\n";
    const bytes = Array.from(new TextEncoder().encode(text));
    const decoder = createUtf8StreamDecoder();
    let out = "";
    for (const byte of bytes) out += decoder.push([byte]);
    expect(out).toBe(text);
  });
});

describe("终端轮询节奏", () => {
  test("有数据立即回快档，空闲达到阈值降慢档", () => {
    expect(decidePollIntervalMs({ idleStreak: 9, hasMore: true })).toBe(50);
    expect(decidePollIntervalMs({ idleStreak: 4, hasMore: false })).toBe(50);
    expect(decidePollIntervalMs({ idleStreak: 5, hasMore: false })).toBe(250);
    expect(decidePollIntervalMs({ idleStreak: 99, hasMore: false, parked: true })).toBe(50);
  });

  test("空闲计数有数据清零", () => {
    expect(nextIdleStreak(3, true)).toBe(0);
    expect(nextIdleStreak(3, false)).toBe(4);
  });
});