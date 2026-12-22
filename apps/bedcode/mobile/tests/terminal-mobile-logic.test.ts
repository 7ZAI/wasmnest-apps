import { expect, test } from "nsh/test";
import {
  addCustomCommand,
  completionCandidates,
  normalizeCustomCommands,
  removeCustomCommand,
} from "../../shared/mobile/terminal/logic";

test("移动终端补全：仅 `/` 开头给出候选，前缀匹配且去重限流", () => {
  const pool = ["/deploy", "/deploy", "/detail", "cargo build", "/dev"];
  expect(completionCandidates("ls", pool)).toEqual([]);
  expect(completionCandidates("/de", pool)).toEqual(["/deploy", "/detail", "/dev"]);
  expect(completionCandidates("/deploy", pool)).toEqual(["/deploy"]);
  expect(completionCandidates("  /dev", pool)).toEqual(["/dev"]);
  expect(completionCandidates("/", ["/a", "/b", "/c"], 2)).toEqual(["/a", "/b"]);
});

test("移动终端自定义命令：持久化值归一化与增删", () => {
  expect(normalizeCustomCommands(undefined)).toEqual([]);
  expect(normalizeCustomCommands([{ id: "x", command: "  /deploy  " }, { command: "" }, 3])).toEqual([
    { id: "x", command: "/deploy" },
  ]);

  const base = normalizeCustomCommands([{ id: "a", command: "/one" }]);
  const added = addCustomCommand(base, "  /two  ");
  expect(added.map((c) => c.command)).toEqual(["/one", "/two"]);
  expect(addCustomCommand(base, "   ").length).toBe(1);
  expect(removeCustomCommand(added, added[1]!.id).map((c) => c.command)).toEqual(["/one"]);
});