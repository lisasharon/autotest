import { describe, expect, it } from "vitest";
import { assessLaunchSignals, gameLoadFailureExcerpt } from "@/lib/game-catalog";
import { classifyDisplayedResult, gameIdList, historyReportPhase, interruptedCheckCanResume, parseDiscoveryCommand, presentCheckResults, presentDiscovery, reportContinueAction, reportNextAction } from "@/lib/game-discovery-view";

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

  it("多个游戏 ID 一次按原顺序全部搜出，名称搜索仍按包含匹配", () => {
    const parsed = parseDiscoveryCommand({ section: "games", page: 2, pageSize: 10, q: "2347369, 2347518\n2349381，2347369" });
    if ("error" in parsed) throw new Error(parsed.error);
    const view = presentDiscovery({
      games: [
        { name: "丙", gameKey: "2349381", vendor: "SG", catalogStatus: "OPEN", statusText: "已开启", foundVia: "页面卡片", discoveredAt: "2026-11-15T00:00:00.000Z" },
        { name: "甲", gameKey: "2347369", vendor: "SG", catalogStatus: "OPEN", statusText: "已开启", foundVia: "页面卡片", discoveredAt: "2026-11-15T00:00:00.000Z" },
        { name: "其他", gameKey: "999", vendor: "PP", catalogStatus: "OPEN", statusText: "已开启", foundVia: "页面卡片", discoveredAt: "2026-11-15T00:00:00.000Z" },
        { name: "乙", gameKey: "2347518", vendor: "PP", catalogStatus: "OPEN", statusText: "已开启", foundVia: "页面卡片", discoveredAt: "2026-11-15T00:00:00.000Z" },
      ],
      requests: [],
      confirmedKeys: [],
      command: parsed.command,
    });
    expect(gameIdList(parsed.command.q)).toEqual(["2347369", "2347518", "2349381"]);
    expect(view.items.map((item) => ("gameKey" in item ? item.gameKey : ""))).toEqual(["2347369", "2347518", "2349381"]);
    expect(view.total).toBe(3);
    const named = parseDiscoveryCommand({ section: "games", page: 1, pageSize: 10, q: "1 Reel" });
    if ("error" in named) throw new Error(named.error);
    expect(gameIdList(named.command.q)).toBeNull();
    const tooMany = Array.from({ length: 101 }, (_, index) => String(100000 + index)).join(" ");
    const rejected = parseDiscoveryCommand({ section: "games", page: 1, pageSize: 20, q: tooMany });
    expect("error" in rejected ? rejected.error : "").toMatch(/100/);
  });

  it("未成功进入的筛选给出全部游戏 ID，不只当前页", () => {
    const parsed = parseDiscoveryCommand({ section: "results", page: 1, pageSize: 10, result: "NOT_PASSED" });
    if ("error" in parsed) throw new Error(parsed.error);
    const rows = [
      { name: "成功", gameKey: "100", vendor: "SG", catalogStatus: "OPEN", checkStatus: "PASSED", summary: "进入成功，未执行投注", durationMs: 1000 },
      ...Array.from({ length: 12 }, (_, index) => ({ name: `失败${index}`, gameKey: String(200 + index), vendor: "SG", catalogStatus: "OPEN", checkStatus: "FAILED", summary: "进入失败", durationMs: 1000 })),
    ];
    const view = presentCheckResults(rows, parsed.command);
    expect(view.total).toBe(12);
    expect(view.items).toHaveLength(10);
    expect(view.gameKeys).toEqual(Array.from({ length: 12 }, (_, index) => String(200 + index)));
    expect(view.items.some((item) => item.resultLabel === "进入成功")).toBe(false);
  });

  it("游戏入口已打开算进入成功，不进待确认", () => {
    const opened = classifyDisplayedResult({ checkStatus: "NEEDS_HUMAN", summary: "游戏入口已打开，未能确认游戏主体", durationMs: 1000, evidence: "游戏入口已打开" });
    expect(opened).toMatchObject({ result: "PASSED", resultLabel: "进入成功" });
    const ready = classifyDisplayedResult({ checkStatus: "PASSED", summary: "游戏入口已打开", durationMs: 1000, evidence: "入口已打开" });
    expect(ready).toMatchObject({ result: "PASSED", resultLabel: "进入成功" });
    const parsed = parseDiscoveryCommand({ section: "results", page: 1, pageSize: 10, result: "NOT_PASSED" });
    if ("error" in parsed) throw new Error(parsed.error);
    const view = presentCheckResults([
      { name: "已开入口", gameKey: "301", vendor: "SG", catalogStatus: "OPEN", checkStatus: "NEEDS_HUMAN", summary: "游戏入口已打开，未能确认游戏主体", durationMs: 1000 },
      { name: "失败", gameKey: "302", vendor: "SG", catalogStatus: "OPEN", checkStatus: "FAILED", summary: "进入失败", durationMs: 1000 },
    ], parsed.command);
    expect(view.tally.passed).toBe(1);
    expect(view.tally.opened).toBe(0);
    expect(view.gameKeys).toEqual(["302"]);
  });

  it("游戏目录按厂商代码筛选，下拉使用预览里的厂商名字", () => {
    const parsed = parseDiscoveryCommand({ section: "games", page: 1, pageSize: 10, vendor: "SG", q: "SG" });
    if ("error" in parsed) throw new Error(parsed.error);
    const view = presentDiscovery({
      games: [
        { name: "糖果", gameKey: "2347369", vendor: "SG", vendorName: "SpinomenalGame", catalogStatus: "OPEN", statusText: "已开启", foundVia: "接口清单", discoveredAt: "2026-11-15T00:00:00.000Z" },
        { name: "宝藏", gameKey: "9", vendor: "TADA", vendorName: "TaDa", catalogStatus: "OPEN", statusText: "已开启", foundVia: "接口清单", discoveredAt: "2026-11-15T00:00:00.000Z" },
      ],
      requests: [],
      confirmedKeys: [],
      command: parsed.command,
    });
    expect(view.vendors).toEqual([{ code: "SG", name: "SpinomenalGame" }, { code: "TADA", name: "TaDa" }]);
    expect(view.items).toEqual([]);
    const named = parseDiscoveryCommand({ section: "games", page: 1, pageSize: 10, vendor: "SG", q: "糖果" });
    if ("error" in named) throw new Error(named.error);
    const matched = presentDiscovery({
      games: [
        { name: "糖果", gameKey: "2347369", vendor: "SG", vendorName: "SpinomenalGame", catalogStatus: "OPEN", statusText: "已开启", foundVia: "接口清单", discoveredAt: "2026-11-15T00:00:00.000Z" },
        { name: "宝藏", gameKey: "9", vendor: "TADA", vendorName: "TaDa", catalogStatus: "OPEN", statusText: "已开启", foundVia: "接口清单", discoveredAt: "2026-11-15T00:00:00.000Z" },
      ],
      requests: [],
      confirmedKeys: [],
      command: named.command,
    });
    expect(matched.total).toBe(1);
    expect(matched.items[0]).toMatchObject({ gameKey: "2347369", vendorName: "SpinomenalGame" });
  });

  it("厂商下拉按厂商筛选，名称和 ID 不再匹配厂商", () => {
    const rows = [
      { name: "糖果", gameKey: "2347369", vendor: "SG", catalogStatus: "OPEN", checkStatus: "FAILED", summary: "进入失败", durationMs: 1000 },
      { name: "宝藏", gameKey: "9", vendor: "TADA", catalogStatus: "OPEN", checkStatus: "FAILED", summary: "进入失败", durationMs: 1000 },
    ];
    const byVendor = parseDiscoveryCommand({ section: "results", page: 1, pageSize: 10, vendor: "SG" });
    if ("error" in byVendor) throw new Error(byVendor.error);
    const vendorView = presentCheckResults(rows, byVendor.command);
    expect(vendorView.vendors).toEqual(["SG", "TADA"]);
    expect(vendorView.items.map((item) => item.gameKey)).toEqual(["2347369"]);
    const byName = parseDiscoveryCommand({ section: "results", page: 1, pageSize: 10, q: "SG" });
    if ("error" in byName) throw new Error(byName.error);
    const nameView = presentCheckResults(rows, byName.command);
    expect(nameView.items).toEqual([]);
  });

  it("授权浏览器已经连上时，报告不再要求重新授权", () => {
    const stale = reportNextAction({ check: "未开始", catalog: "已完成", errorMessage: "登录授权已失效，请重新授权。不会另开浏览器。" });
    expect(stale).toMatchObject({ label: "重新授权", href: "/automation/browser" });
    const live = reportNextAction({ check: "未开始", catalog: "已完成", errorMessage: "登录授权已失效，请重新授权。不会另开浏览器。", grant: "AUTHORIZED", connection: "owned" });
    expect(live).toMatchObject({ label: "去开始检查", href: "/automation/games?tab=catalog" });
    expect(live?.text).toContain("已连上");
    const paused = reportNextAction({ check: "等待人工处理", catalog: "已完成", errorMessage: "登录授权已失效，请重新授权。不会另开浏览器。", grant: "AUTHORIZED", connection: "owned", unchecked: 8 });
    expect(paused).toMatchObject({ label: "继续检查", action: "resume" });
    expect(paused?.text).toContain("已连上");
    expect(paused?.text).toContain("8");
  });

  it("历史报告只区分执行中、已完成和中断，旧中断不能继续", () => {
    expect(historyReportPhase({ status: "RUNNING", finishedAt: null, remaining: true })).toBe("running");
    expect(historyReportPhase({ status: "PASSED", finishedAt: "2026-11-16T00:00:00.000Z", remaining: false })).toBe("done");
    expect(historyReportPhase({ status: "FAILED", finishedAt: "2026-11-16T00:00:00.000Z", remaining: false })).toBe("done");
    expect(historyReportPhase({ status: "FAILED", finishedAt: "2026-11-16T00:00:00.000Z", remaining: true })).toBe("interrupted");
    expect(historyReportPhase({ status: "CANCELLED", finishedAt: "2026-11-16T00:00:00.000Z", remaining: true })).toBe("interrupted");
    expect(historyReportPhase({ status: "CANCELLED", finishedAt: "2026-11-16T00:00:00.000Z", remaining: false })).toBe("interrupted");
    expect(historyReportPhase({ status: "NEEDS_HUMAN", finishedAt: "2026-11-16T00:00:00.000Z", remaining: false })).toBe("interrupted");
    expect(interruptedCheckCanResume({ phase: "interrupted", remaining: true, hasNewerTask: false })).toBe(true);
    expect(interruptedCheckCanResume({ phase: "interrupted", remaining: true, hasNewerTask: true })).toBe(false);
    expect(interruptedCheckCanResume({ phase: "done", remaining: false, hasNewerTask: false })).toBe(false);
    const blocked = reportContinueAction({
      canContinue: false,
      unchecked: 6,
      authReady: true,
      nextAction: { text: "授权浏览器已连上。还有 6 个游戏没点。可以继续检查。", href: "", label: "继续检查", action: "resume" as const },
    });
    expect(blocked).toBeNull();
    const current = reportContinueAction({ canContinue: true, unchecked: 6, authReady: true, nextAction: null });
    expect(current).toMatchObject({ label: "继续抽查", action: "resume" });
    expect(current?.text).toContain("6");
  });

  it("浏览器没回到目录时，说明换成继续抽查", () => {
    const message = "页面没有在期限内回到目录，已停止继续点击。目录页没有打开";
    const ready = reportNextAction({ check: "已停止", catalog: "已完成", errorMessage: message, grant: "AUTHORIZED", connection: "owned", unchecked: 25 });
    expect(ready).toMatchObject({ label: "继续抽查", action: "resume" });
    expect(ready?.text).toContain("没有回到游戏目录");
    expect(ready?.text).toContain("25");
    expect(ready?.text).not.toContain("期限内");
    const offline = reportNextAction({ check: "已停止", catalog: "已完成", errorMessage: message, unchecked: 25 });
    expect(offline).toMatchObject({ label: "去授权浏览器", href: "/automation/browser" });
  });

  it("游戏画面里的加载失败文案显示为加载失败，不能记成进入成功", () => {
    const dialog = "加载游戏时出错。请稍后再试或试玩其他游戏。";
    expect(gameLoadFailureExcerpt(dialog)).toBe("加载游戏时出错");
    expect(gameLoadFailureExcerpt("请稍后再试或玩其他游戏")).toBe("请稍后再试或玩其他游戏");
    expect(gameLoadFailureExcerpt("余额 88 旋转")).toBe("");
    const judged = assessLaunchSignals({ text: dialog, title: "Fruit Snap DNT", offOrigin: false, visibleSurface: true, meaningfulPaint: true, brokenMedia: false, flatPlaceholder: false });
    expect(judged).toMatchObject({ verdict: "failed", basis: "游戏画面显示加载失败" });
    const shown = classifyDisplayedResult({ checkStatus: "FAILED", summary: "加载失败", durationMs: 1000, evidence: "游戏画面显示加载失败：加载游戏时出错" });
    expect(shown).toMatchObject({ result: "FAILED", resultLabel: "加载失败" });
    expect(assessLaunchSignals({ text: "Loading...", title: "Sweet Keno", offOrigin: false, visibleSurface: true, meaningfulPaint: true, brokenMedia: false, flatPlaceholder: false })).toMatchObject({ verdict: "pending" });
    const loading = classifyDisplayedResult({ checkStatus: "PASSED", summary: "进入成功，未执行投注", durationMs: 70000, evidence: "游戏主体已就绪", launchStage: "UNKNOWN" });
    expect(loading).toMatchObject({ result: "LOADING", resultLabel: "加载中" });
    const ready = classifyDisplayedResult({ checkStatus: "PASSED", summary: "进入成功，未执行投注", durationMs: 70000, launchStage: "GAME_READY" });
    expect(ready).toMatchObject({ result: "PASSED", resultLabel: "进入成功" });
    const parsed = parseDiscoveryCommand({ section: "results", page: 1, pageSize: 10, result: "NOT_PASSED" });
    if ("error" in parsed) throw new Error(parsed.error);
    const view = presentCheckResults([
      { name: "Fruit Snap DNT", gameKey: "2349991", vendor: "RT", catalogStatus: "OPEN", checkStatus: "FAILED", summary: "加载失败", durationMs: 1000 },
      { name: "成功", gameKey: "100", vendor: "SG", catalogStatus: "OPEN", checkStatus: "PASSED", summary: "进入成功，未执行投注", durationMs: 1000 },
    ], parsed.command);
    expect(view.items.map((item) => item.resultLabel)).toEqual(["加载失败"]);
    expect(view.tally.failed).toBe(1);
    expect(view.tally.passed).toBe(1);
    expect(view.gameKeys).toEqual(["2349991"]);
  });
});
