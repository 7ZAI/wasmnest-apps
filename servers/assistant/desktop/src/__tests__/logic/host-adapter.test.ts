import { describe, expect, test } from "nsh/test";
import { mapHostPlugins } from "../../../../shared/env";

describe("NSH 宿主适配：apps.list 映射", () => {
  test("映射 PluginInfo 字段与 service 类型", () => {
    const mapped = mapHostPlugins([
      { id: "com.wasmnest.monitor", name: "Monitor", version: "0.0.1", state: "active", service: true },
      { id: "com.wasmnest.bed", name: "Bed", version: "1.0.0", state: "enabled", service: false },
      { id: "bad", name: 42 },
      null,
    ]);
    expect(mapped).toHaveLength(3);
    expect(mapped[0]).toMatchObject({
      id: "com.wasmnest.monitor",
      name: "Monitor",
      version: "0.0.1",
      kind: "service",
      state: "active",
      tools: [],
    });
    expect(mapped[1].kind).toBe("app");
    expect(mapped[1].state).toBe("enabled");
    expect(mapped[2].name).toBe("bad");
    expect(mapped[2].state).toBe("unknown");
  });

  test("宿主若回传 contributes.assistantTools 则装配为工具描述符", () => {
    const mapped = mapHostPlugins([
      {
        id: "com.wasmnest.monitor",
        name: "Monitor",
        state: "active",
        contributes: {
          assistantTools: [
            {
              id: "monitor.snapshot",
              title: "指标快照",
              description: "读取运行指标",
              command: "monitor.snapshot",
              risk: "read",
              argsSchema: { type: "object", properties: {} },
              output: "json",
            },
            { id: "missing-command" },
          ],
        },
      },
    ]);
    expect(mapped[0].tools).toHaveLength(1);
    expect(mapped[0].tools[0]).toMatchObject({
      id: "monitor.snapshot",
      title: "指标快照",
      command: "monitor.snapshot",
      risk: "read",
      output: "json",
    });
  });

  test("非数组输入返回空表（fail-visible 由调用方处理）", () => {
    expect(mapHostPlugins(null)).toEqual([]);
    expect(mapHostPlugins({ plugins: [] })).toEqual([]);
  });
});
