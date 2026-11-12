import { describe, expect, it } from "vitest";
import { classifyDisplayedResult, parseDiscoveryCommand, presentCheckResults } from "@/lib/game-discovery-view";

const locateEvidence = "失败阶段：定位卡片。目录 /casino/category/provider/PP。直接定位失败。搜索结果加载超时。搜索结果 0 条。未点击。";

describe("展示层超时分类", () => {
  it("搜索结果加载超时显示为定位失败，不写成启动超时", () => {
    const item = { checkStatus: "FAILED", summary: "进入失败", durationMs: 20093, evidence: locateEvidence };
    const shown = classifyDisplayedResult(item);
    expect(item.checkStatus).toBe("FAILED");
    expect(shown.result).toBe("FAILED");
    expect(shown.resultLabel).toBe("进入失败");
    expect(shown.result).not.toBe("START_TIMEOUT");
    expect(shown.resultLabel).not.toBe("启动超时");
    expect(shown.resultLabel).not.toBe("加载超时");
  });

  it("定位诊断里的超时不会被当成 START_TIMEOUT", () => {
    const shown = classifyDisplayedResult({
      checkStatus: "FAILED",
      summary: "进入失败",
      durationMs: 1000,
      evidence: "直接定位失败。读取超时，未点击。",
    });
    expect(shown.result).toBe("FAILED");
    expect(shown.resultLabel).toBe("进入失败");
    expect(shown.result).not.toBe("START_TIMEOUT");
    expect(shown.resultLabel).not.toBe("启动超时");
  });

  it("证据里单独出现超时，且没有启动阶段时，不生成启动超时", () => {
    const shown = classifyDisplayedResult({
      checkStatus: "FAILED",
      summary: "进入失败",
      durationMs: 1000,
      evidence: "页面读取超时",
    });
    expect(shown.result).toBe("FAILED");
    expect(shown.resultLabel).toBe("进入失败");
    expect(shown.result).not.toBe("START_TIMEOUT");
  });

  it("launch 缺失时显示未确认，不生成 START_TIMEOUT", () => {
    const shown = classifyDisplayedResult({
      checkStatus: "FAILED",
      summary: "进入失败",
      durationMs: 1000,
      evidence: "没有启动结论",
      launchStage: null,
    });
    expect(shown.result).toBe("FAILED");
    expect(shown.resultLabel).toBe("进入失败");
    expect(shown.result).not.toBe("START_TIMEOUT");
  });

  it("launch.stage 为 UNKNOWN 时不显示启动超时", () => {
    const shown = classifyDisplayedResult({
      checkStatus: "FAILED",
      summary: "进入失败",
      durationMs: 1000,
      evidence: "证据不足",
      launchStage: "UNKNOWN",
    });
    expect(shown.result).toBe("FAILED");
    expect(shown.resultLabel).toBe("进入失败");
    expect(shown.resultLabel).not.toBe("启动超时");
  });

  it("只有 launch.stage 为 START_TIMEOUT 时显示启动超时", () => {
    const shown = classifyDisplayedResult({
      checkStatus: "FAILED",
      summary: "进入失败",
      durationMs: 60000,
      evidence: "观察预算结束",
      launchStage: "START_TIMEOUT",
    });
    expect(shown.result).toBe("FAILED");
    expect(shown.resultLabel).toBe("进入失败");
  });

  it("START_FAILED 和 GAME_READY 各自保留分类", () => {
    expect(classifyDisplayedResult({ checkStatus: "FAILED", summary: "进入失败", durationMs: 1000, launchStage: "START_FAILED" })).toMatchObject({
      result: "FAILED",
      resultLabel: "进入失败",
    });
    expect(classifyDisplayedResult({ checkStatus: "PASSED", summary: "进入成功", durationMs: 1000, launchStage: "GAME_READY" })).toMatchObject({
      result: "PASSED",
      resultLabel: "进入成功",
    });
  });

  it("已经进入启动检测时，诊断里的直接定位失败不再盖住启动结果", () => {
    const evidence = "直接定位失败。已启用大厅搜索。选定 Dragon Bonus Baccarat / 2346203 / PP。";
    expect(classifyDisplayedResult({ checkStatus: "FAILED", summary: "进入失败", durationMs: 1000, evidence, launchStage: "START_FAILED" })).toMatchObject({
      result: "FAILED",
      resultLabel: "进入失败",
    });
    expect(classifyDisplayedResult({ checkStatus: "FAILED", summary: "进入失败", durationMs: 60000, evidence, launchStage: "START_TIMEOUT" })).toMatchObject({
      result: "FAILED",
      resultLabel: "进入失败",
    });
    expect(classifyDisplayedResult({ checkStatus: "PASSED", summary: "进入成功", durationMs: 1000, evidence, launchStage: "GAME_READY" })).toMatchObject({
      result: "PASSED",
      resultLabel: "进入成功",
    });
    expect(classifyDisplayedResult({ checkStatus: "FAILED", summary: "进入失败", durationMs: 1000, evidence, launchStage: "UNKNOWN" })).toMatchObject({
      result: "FAILED",
      resultLabel: "进入失败",
    });
  });

  it("点击失败保持打开入口结论，不显示为定位失败", () => {
    const shown = classifyDisplayedResult({
      checkStatus: "FAILED",
      summary: "进入失败",
      durationMs: 1000,
      evidence: "失败阶段：打开入口。没有点开游戏入口。",
    });
    expect(shown.result).toBe("FAILED");
    expect(shown.resultLabel).toBe("进入失败");
    expect(shown.result).not.toBe("LOCATE_FAILED");
    expect(shown.resultLabel).not.toBe("定位失败");
  });

  it("旧任务没有 launch 字段时仍按原来的摘要显示", () => {
    const passed = classifyDisplayedResult({ checkStatus: "PASSED", summary: "进入成功，未执行投注", durationMs: 1000, evidence: "入口已打开" });
    expect(passed).toMatchObject({ result: "PASSED", resultLabel: "进入成功" });
    const timed = classifyDisplayedResult({ checkStatus: "FAILED", summary: "加载超时/待确认", durationMs: 60000 });
    expect(timed).toMatchObject({ result: "TIMEOUT", resultLabel: "加载超时" });
    expect(timed.result).not.toBe("START_TIMEOUT");
    const failed = classifyDisplayedResult({ checkStatus: "FAILED", summary: "进入失败", durationMs: 1000, evidence: "定位失败" });
    expect(failed).toMatchObject({ result: "FAILED", resultLabel: "进入失败" });
  });

  it("结果表从 launch-meta 读取阶段，缺失时不补成启动超时", () => {
    const parsed = parseDiscoveryCommand({ section: "results", page: 1, pageSize: 10 });
    if ("error" in parsed) throw new Error(parsed.error);
    const view = presentCheckResults([
      {
        name: "Dragon Bonus Baccarat",
        gameKey: "2346203",
        vendor: "PP",
        checkStatus: "FAILED",
        summary: "进入失败",
        evidence: locateEvidence,
        durationMs: 20093,
        network: [{ kind: "launch-meta", iframeCount: 0, iframes: [] }],
      },
      {
        name: "已启动",
        gameKey: "1",
        vendor: "PP",
        checkStatus: "FAILED",
        summary: "进入失败",
        evidence: "观察预算结束",
        durationMs: 60000,
        network: [{ kind: "launch-meta", launch: { stage: "START_TIMEOUT" }, iframes: [] }],
      },
    ], parsed.command);
    expect(view.items.map((item) => item.resultLabel)).toEqual(["进入失败", "进入失败"]);
    expect(view.items[0]?.resultDetail).toBe("");
    expect(view.items[0]?.result).not.toBe("START_TIMEOUT");
  });

  it("launch-meta、证据和界面记录仍不进入请求摘要", () => {
    const parsed = parseDiscoveryCommand({ section: "results", page: 1, pageSize: 10 });
    if ("error" in parsed) throw new Error(parsed.error);
    const view = presentCheckResults([
      {
        name: "样本",
        gameKey: "1",
        vendor: "PP",
        checkStatus: "FAILED",
        summary: "进入失败",
        durationMs: 1000,
        network: [
          { kind: "launch-meta", launch: { stage: "START_FAILED" } },
          { kind: "evidence", stage: "打开入口", reason: "没有点开游戏入口" },
          { kind: "surface", note: "界面" },
          { method: "GET", path: "/api/games", status: 200 },
        ],
      },
    ], parsed.command);
    expect(view.items[0]?.requestSummary).toBe("GET /api/games 200");
    expect(view.items[0]?.resultLabel).toBe("进入失败");
  });
});
