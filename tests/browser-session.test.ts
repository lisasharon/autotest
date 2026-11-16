import { describe, expect, it } from "vitest";
import { acceptsRemoteBrowserEndpoint, browserConnectionLabel, browserGrantLabel, interpretBrowserSession, sessionRecordFromStorage, taskStopForSession } from "@/lib/browser-session";
import { vendorRuleCovers } from "@/lib/game-catalog";
import { checkCountSummary, formatCheckProgress, mergeCandidateResults, parseDiscoveryCommand, presentCheckResults, publicStopReason } from "@/lib/game-discovery-view";
import { parseGamePageState } from "@/lib/game-page-state";
import { teachingUiPhase } from "@/lib/game-rule-state";

const now = Date.parse("2026-11-04T12:00:00.000Z");

function facts(patch: Partial<Parameters<typeof interpretBrowserSession>[0]> = {}) {
  return {
    now,
    grantStatus: "AUTHORIZED",
    expiresAt: now + 10 * 60 * 1000,
    localOwned: false,
    heartbeatAt: null as number | null,
    closedReason: "" as const,
    pageAuth: "unknown" as const,
    boundTaskId: "",
    ...patch,
  };
}

describe("授权浏览器会话", () => {
  it("把授权状态显示成检查页和投注页共用的文案", () => {
    expect(browserGrantLabel({ grantStatus: "AUTHORIZED", sessionGrant: "AUTHORIZED" })).toEqual({ code: "AUTHORIZED", text: "已授权" });
    expect(browserGrantLabel({ grantStatus: "AUTHORIZED", sessionGrant: "EXPIRED" })).toEqual({ code: "EXPIRED", text: "授权时间已到" });
    expect(browserGrantLabel({ pollFailed: true, grantStatus: "AUTHORIZED" })).toEqual({ code: "UNKNOWN", text: "状态未知/正在重连" });
    expect(browserGrantLabel({})).toEqual({ code: "UNKNOWN", text: "未授权" });
    expect(browserConnectionLabel({ connection: "owned" })).toEqual({ code: "CONNECTED", text: "已连接" });
    expect(browserConnectionLabel({ connection: "not-owner" })).toEqual({ code: "EXPIRED", text: "连不上" });
    expect(browserConnectionLabel({ pollFailed: true, connection: "owned" })).toEqual({ code: "UNKNOWN", text: "状态未知" });
    expect(browserConnectionLabel({})).toEqual({ code: "UNKNOWN", text: "未连接" });
  });

  it("不接受任何外部传入的浏览器地址", () => {
    expect(acceptsRemoteBrowserEndpoint("ws://127.0.0.1:9222/devtools")).toBe(false);
    expect(acceptsRemoteBrowserEndpoint("ws://10.0.0.8:9322/secret")).toBe(false);
    expect(sessionRecordFromStorage("ws://127.0.0.1:9322/browser")).toBeNull();
    expect(sessionRecordFromStorage("http://browser.internal/session")).toBeNull();
  });

  it("心跳还在但当前进程没有窗口时，不能说浏览器已关闭", () => {
    const view = interpretBrowserSession(facts({ heartbeatAt: now - 5_000, boundTaskId: "task-1" }));
    expect(view.process).toBe("open");
    expect(view.connection).toBe("not-owner");
    expect(view.browserClosed).toBe(false);
    expect(view.message).toContain("窗口仍开着");
    expect(view.message).not.toContain("已关闭");
    expect(taskStopForSession(view).finish).toBe(false);
    expect(view.boundTaskId).toBe("task-1");
    expect(view.remainingMs).toBe(10 * 60 * 1000);
  });

  it("心跳暂时丢失时显示正在重连", () => {
    const view = interpretBrowserSession(facts({ heartbeatAt: now - 120_000 }));
    expect(view.process).toBe("unknown");
    expect(view.connection).toBe("reconnecting");
    expect(view.browserClosed).toBe(false);
    expect(view.message).toContain("正在重连");
    expect(taskStopForSession(view).finish).toBe(false);
  });

  it("窗口还开着时，授权时间到了也不结束任务", () => {
    const exited = interpretBrowserSession(facts({ closedReason: "process-exit" }));
    expect(exited.browserClosed).toBe(true);
    expect(exited.message).toContain("进程已退出");
    expect(taskStopForSession(exited).finish).toBe(true);
    const closed = interpretBrowserSession(facts({ closedReason: "user-close" }));
    expect(closed.message).toContain("窗口已关闭");
    const expired = interpretBrowserSession(facts({ localOwned: true, expiresAt: now - 1000 }));
    expect(expired.process).toBe("open");
    expect(expired.browserClosed).toBe(false);
    expect(expired.grant).toBe("EXPIRED");
    expect(expired.message).toContain("重新连接");
    expect(taskStopForSession(expired).finish).toBe(false);
    expect(taskStopForSession(expired).message).toContain("浏览器仍打开");
    expect(taskStopForSession(expired).message).not.toContain("进程已退出");
    const revoked = interpretBrowserSession(facts({ grantStatus: "REVOKED", localOwned: true }));
    expect(taskStopForSession(revoked).message).toContain("撤销");
  });

  it("本进程持有窗口时刷新后仍是已连接", () => {
    const view = interpretBrowserSession(facts({ localOwned: true, pageAuth: "challenge", heartbeatAt: null }));
    expect(view.connection).toBe("owned");
    expect(view.process).toBe("open");
    expect(view.pageAuth).toBe("challenge");
    expect(view.nextStep).toContain("验证码");
    expect(view.message).not.toContain("token");
  });
});

describe("目录候选和厂商规则", () => {
  it("目录候选和实际检查分开，未尝试不是失败", () => {
    const merged = mergeCandidateResults(
      [
        { name: "Super Ace", gameKey: "2340300", vendor: "TaDa", catalogStatus: "UNKNOWN" },
        { name: "其他", gameKey: "9", vendor: "PG", catalogStatus: "OPEN" },
      ],
      [{ id: "item-1", name: "其他", gameKey: "9", vendor: "PG", catalogStatus: "OPEN", checkStatus: "FAILED", summary: "进入失败", discoveredAt: "2026-11-04T00:00:00.000Z" }],
    );
    const parsed = parseDiscoveryCommand({ section: "results", page: 1, pageSize: 10 });
    if ("error" in parsed) throw new Error(parsed.error);
    const view = presentCheckResults(merged, parsed.command);
    expect(view.total).toBe(2);
    expect(view.items.map((item) => item.resultLabel)).toEqual(["未检查", "进入失败"]);
    expect(view.tally.unchecked).toBe(1);
    expect(view.tally.failed).toBe(1);
    expect(view.tally.passed + view.tally.opened + view.tally.failed + view.tally.left + view.tally.timeout + view.tally.loading + view.tally.skipped + view.tally.needsHuman + view.tally.unchecked + view.tally.checking).toBe(view.tally.total);
    const timed = parseDiscoveryCommand({ section: "results", page: 1, pageSize: 10, result: "TIMEOUT" });
    if ("error" in timed) throw new Error(timed.error);
    const timedView = presentCheckResults([
      { name: "慢", gameKey: "1", vendor: "甲", catalogStatus: "UNKNOWN", checkStatus: "FAILED", summary: "加载超时/待确认", durationMs: 60000 },
      { name: "离开", gameKey: "2", vendor: "乙", catalogStatus: "UNKNOWN", checkStatus: "FAILED", summary: "站点已离开游戏路由", durationMs: 200 },
    ], timed.command);
    expect(timedView.total).toBe(1);
    expect(timedView.items[0]?.resultLabel).toBe("加载超时");
    expect(timedView.tally.left).toBe(1);
    const left = parseDiscoveryCommand({ section: "results", page: 1, pageSize: 10, result: "LEFT" });
    if ("error" in left) throw new Error(left.error);
    const leftView = presentCheckResults([
      { name: "慢", gameKey: "1", vendor: "甲", catalogStatus: "UNKNOWN", checkStatus: "FAILED", summary: "加载超时/待确认", durationMs: 60000 },
      { name: "离开", gameKey: "2", vendor: "乙", catalogStatus: "UNKNOWN", checkStatus: "FAILED", summary: "站点已离开游戏路由", durationMs: 200 },
      { name: "失败", gameKey: "3", vendor: "丙", catalogStatus: "UNKNOWN", checkStatus: "FAILED", summary: "进入失败", durationMs: 1000 },
    ], left.command);
    expect(leftView.total).toBe(1);
    expect(leftView.items[0]?.resultLabel).toBe("站点已离开");
    const failedOnly = parseDiscoveryCommand({ section: "results", page: 1, pageSize: 10, result: "FAILED" });
    if ("error" in failedOnly) throw new Error(failedOnly.error);
    const failedView = presentCheckResults([
      { name: "离开", gameKey: "2", vendor: "乙", catalogStatus: "UNKNOWN", checkStatus: "FAILED", summary: "站点已离开游戏路由", durationMs: 200 },
      { name: "失败", gameKey: "3", vendor: "丙", catalogStatus: "UNKNOWN", checkStatus: "FAILED", summary: "进入失败", durationMs: 1000 },
    ], failedOnly.command);
    expect(failedView.items.map((item) => item.resultLabel)).toEqual(["进入失败"]);
    const planned = mergeCandidateResults(
      [{ name: "计划内", gameKey: "a", vendor: "甲" }, { name: "还没点", gameKey: "b", vendor: "乙" }],
      [{ id: "item-9", name: "计划外", gameKey: "c", vendor: "丙", checkStatus: "PASSED", summary: "进入成功，未执行投注", durationMs: 1000 }],
    );
    expect(planned).toHaveLength(3);
    expect(formatCheckProgress({ discovered: 100, attempted: 2, status: "FAILED", errorMessage: "检查数量超出上限", planned: 71 })).toContain("计划抽查 71 个；已检查 2 个；未检查 69 个");
    expect(formatCheckProgress({ discovered: 4411, attempted: 3, status: "QUEUED", errorMessage: "", planned: 71, catalogTotal: 4411 })).toContain("目录总数 4411 个；抽查计划 71 个；已检查 3 个；未检查 68 个");
    expect(checkCountSummary({ catalogTotal: 4411, planTotal: 71, checked: 3 })).toEqual({ catalogTotal: 4411, planTotal: 71, checked: 3, unchecked: 68 });
    expect(publicStopReason("检查数量超出上限")).toContain("已经进入的游戏仍记在结果里");
    const untouched = presentCheckResults([{ name: "未点", gameKey: "1", vendor: "甲", catalogStatus: "UNKNOWN", checkStatus: "NEEDS_HUMAN", skipReason: "待示教/待人工确认：已确认规则只适用于原来的厂商", summary: "待示教/待人工确认：已确认规则只适用于原来的厂商" }], parsed.command);
    expect(untouched.items[0]?.resultLabel).toBe("未检查");
    expect(untouched.items[0]?.checkedAt).toBe("");
    expect(formatCheckProgress({ discovered: 35, attempted: 0, status: "NEEDS_HUMAN", errorMessage: "登录浏览器已关闭，请重新授权。不会另开浏览器。" })).toContain("发现候选 35 个；已检查 0 个");
    expect(publicStopReason("登录浏览器已关闭")).toContain("Worker 无法连接");
    expect(JSON.stringify(view)).not.toContain("token");
  });

  it("返回报告前的页面选择可以还原", () => {
    const raw = JSON.stringify({ projectId: "p1", environmentId: "e1", startPath: "/casino", tab: "history", perVendor: "5", launchTimeoutSec: "45", recheckFailed: true, skipPassed: false, startedId: "task-1", selectedRecordId: "rec", compareRecordId: "", teaching: "observing", gameQuery: { page: 2, pageSize: 20, q: "ace", status: "OPEN" }, requestQuery: { page: 1, pageSize: 10, purpose: "api", includeStatic: true, includeSensitive: false, includeMarketing: false, method: "GET", statusCode: "", host: "", path: "", originClass: "" } });
    const restored = parseGamePageState(raw);
    expect(restored?.projectId).toBe("p1");
    expect(restored?.environmentId).toBe("e1");
    expect(restored?.tab).toBe("history");
    expect(restored?.perVendor).toBe("5");
    expect(restored?.startedId).toBe("task-1");
    expect(restored?.teaching).toBe("observing");
    expect(restored?.gameQuery).toEqual({ page: 2, pageSize: 20, q: "ace", status: "OPEN", vendor: "" });
    expect(parseGamePageState("not-json")).toBeNull();
  });

  it("授权结束后不再停在结束示教", () => {
    expect(teachingUiPhase({ local: "observing", serverPhase: "observing", grant: "EXPIRED", connection: "failed" })).toBe("none");
    expect(teachingUiPhase({ local: "observing", serverPhase: "confirmed", grant: "EXPIRED", connection: "owned" })).toBe("confirmed");
    expect(teachingUiPhase({ local: "observing", serverPhase: "confirmed", grant: "AUTHORIZED", connection: "failed" })).toBe("confirmed");
    expect(teachingUiPhase({ local: "observing", serverPhase: "confirmed", grant: "AUTHORIZED", connection: "owned" })).toBe("observing");
    expect(teachingUiPhase({ local: "idle", serverPhase: "observing", grant: "AUTHORIZED", connection: "owned" })).toBe("observing");
    expect(teachingUiPhase({ local: "idle", serverPhase: "draft", grant: "REVOKED", connection: "failed" })).toBe("draft");
  });

  it("已确认规则不能套到另一个厂商", () => {
    expect(vendorRuleCovers("TaDa", "TaDa")).toBe(true);
    expect(vendorRuleCovers("TaDa", "PG")).toBe(false);
    expect(vendorRuleCovers("", "PG")).toBe(false);
    expect(vendorRuleCovers("", "")).toBe(true);
  });
});
