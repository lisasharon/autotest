import { describe, expect, it } from "vitest";
import { beginIframeDocument, buildLaunchMeta, completeIframeDocument } from "@/lib/game-catalog";
import { classifyDisplayedResult } from "@/lib/game-discovery-view";
import { noteInspectorReturn } from "@/runner/game-check-runner";
import { applyRegionCapture, assignFrameLoad, frameShotCoversElement, isVendorWidgetFrame, observeLaunchStep, readLaunchAttempt, recordLaunchRecovery, retireRegionMemory, selectGameFrame, settleLaunch, type LaunchFacts, type LaunchFrame, type LaunchTaskSnapshot } from "@/lib/game-launch-state";

function frame(patch: Partial<LaunchFrame> = {}): LaunchFrame {
  return {
    id: "iframe-0",
    host: "int.bgaming-system.com",
    path: "/games/haunted",
    generation: 2,
    load: "SUCCESS",
    attached: true,
    visible: true,
    width: 960,
    height: 540,
    crossOrigin: true,
    documentReadable: false,
    ...patch,
  };
}

function facts(patch: Partial<LaunchFacts> = {}): LaunchFacts {
  return {
    attemptId: "attempt-1",
    clicked: true,
    clickMissed: false,
    routeMatched: true,
    routeConflict: false,
    offOrigin: false,
    explicitFailure: "",
    frames: [],
    observedIframeCount: 0,
    body: { kind: "none", meaningful: false, stable: false, coversGameFrame: false },
    continueVisible: false,
    budgetEnded: false,
    ...patch,
  };
}

const region = { kind: "iframe-region" as const, meaningful: true, stable: true, coversGameFrame: true };

describe("game launch state", () => {
  it("多个 iframe 时，无法归属到选定游戏区域的截图保持 UNKNOWN，之后可以转为 GAME_READY", () => {
    const game = frame();
    const other = frame({ id: "iframe-1", host: "chat.example", path: "/chat", width: 200, height: 160 });
    const waiting = settleLaunch(facts({ frames: [game, other], observedIframeCount: 2, body: { kind: "unattributed", meaningful: true, stable: true, coversGameFrame: false } }));
    expect(waiting.stage).toBe("UNKNOWN");
    expect(waiting.reason).toContain("选定游戏 iframe");
    const ready = settleLaunch(facts({ frames: [game, other], observedIframeCount: 2, body: region }));
    expect(ready.stage).toBe("GAME_READY");
    expect(ready.gameFrame?.id).toBe("iframe-0");
    expect(ready.bodyEvidence).toBe("iframe-region");
  });

  it("预算结束时证据仍不足记为 UNKNOWN，不等同于启动失败", () => {
    const result = settleLaunch(facts({
      budgetEnded: true,
      frames: [frame()],
      observedIframeCount: 1,
      body: { kind: "unattributed", meaningful: true, stable: false, coversGameFrame: false },
    }));
    expect(result.stage).toBe("UNKNOWN");
    expect(result.stage).not.toBe("START_FAILED");
  });

  it("已进入加载阶段但没有主体证据时，预算结束记为 START_TIMEOUT", () => {
    const result = settleLaunch(facts({
      budgetEnded: true,
      frames: [frame({ host: "games.example", path: "/games/play", crossOrigin: false })],
      observedIframeCount: 1,
    }));
    expect(result.stage).toBe("START_TIMEOUT");
    expect(result.reason).toContain("IFRAME_LOADED");
    expect(result.reason).not.toContain("启动失败");
  });

  it("跨域且没有游戏区域像素时，预算结束仍是 UNKNOWN", () => {
    const result = settleLaunch(facts({ budgetEnded: true, frames: [frame()], observedIframeCount: 1 }));
    expect(result.stage).toBe("UNKNOWN");
    expect(result.reason).toContain("跨域");
  });

  it("路由身份冲突是明确失败，恢复结果不能改写结论", () => {
    const failed = settleLaunch(facts({ routeMatched: false, routeConflict: true }));
    expect(failed.stage).toBe("START_FAILED");
    const meta = buildLaunchMeta({
      catalogGameId: "2346203",
      pathGameId: "999",
      queryGameId: null,
      routeGameName: null,
      routeGameCode: null,
      routeProviderCode: null,
      iframes: [],
      launch: failed,
    });
    const recovered = recordLaunchRecovery(meta, { ok: false, reason: "没有回到目录" });
    expect(recovered?.launch?.stage).toBe("START_FAILED");
    expect(recovered?.launch?.recovery).toEqual({ ok: false, reason: "没有回到目录" });
    const succeeded = recordLaunchRecovery({ ...meta, launch: settleLaunch(facts({ frames: [frame({ crossOrigin: false })], body: region })) }, { ok: true, reason: "" });
    expect(succeeded?.launch?.stage).toBe("GAME_READY");
    expect(succeeded?.launch?.recovery?.ok).toBe(true);
  });

  it("BGaming 装饰框不作为游戏主体，单独的游戏框 load 也不等于 GAME_READY", () => {
    const widgets = [
      frame({ id: "w1", host: "growth-lobby.bgaming-network.com", path: "/lobby/widget.html", width: 300, height: 200 }),
      frame({ id: "w2", host: "growth-lobby.bgaming-network.com", path: "/win-popup/widget.html", width: 280, height: 180 }),
    ];
    expect(widgets.every(isVendorWidgetFrame)).toBe(true);
    const game = frame({ load: "SUCCESS" });
    const selected = selectGameFrame([...widgets, game]);
    expect(selected.frame?.id).toBe("iframe-0");
    const loaded = settleLaunch(facts({ frames: [...widgets, game], observedIframeCount: 5 }));
    expect(loaded.stage).toBe("IFRAME_LOADED");
    expect(loaded.activeIframeCount).toBe(3);
    expect(loaded.observedIframeCount).toBe(5);
    expect(loaded.stage).not.toBe("GAME_READY");
  });

  it("EVO 的空 Frame 不导致失败，两个同样大的候选不能直接就绪", () => {
    const blank = frame({ id: "blank", host: null, path: null, load: "UNKNOWN", width: 0, height: 0, visible: false });
    const first = frame({ id: "evo-1", host: "isgdrow.uat1.evo-test.com", path: "/frontend/evo/r1/", width: 800, height: 450 });
    const second = frame({ id: "evo-2", host: "isgdrow.uat1.evo-test.com", path: "/frontend/evo/r1/", width: 800, height: 450 });
    const withBlank = settleLaunch(facts({ frames: [blank, first], observedIframeCount: 4 }));
    expect(withBlank.stage).toBe("IFRAME_LOADED");
    const ambiguous = settleLaunch(facts({ frames: [first, second], observedIframeCount: 4, body: region }));
    expect(ambiguous.stage).toBe("UNKNOWN");
    expect(ambiguous.gameFrame).toBeNull();
  });

  it("继续层可见时不进入 GAME_READY", () => {
    const result = settleLaunch(facts({ frames: [frame({ crossOrigin: false })], body: region, continueVisible: true }));
    expect(result.stage).toBe("IFRAME_LOADED");
    expect(result.reason).toContain("未点击");
  });

  it("旧 launch-meta 没有新字段时仍可读取，任务状态枚举不被启动状态替换", () => {
    const legacy = buildLaunchMeta({
      catalogGameId: "2346203",
      catalogGameCode: "bnadvanced",
      pathGameId: "2346203",
      queryGameId: "2346203",
      routeGameName: "Dragon Bonus Baccarat",
      routeGameCode: "bnadvanced",
      routeProviderCode: "PP",
      iframes: [],
    });
    expect(legacy.launch).toBeUndefined();
    expect(readLaunchAttempt(legacy)).toBeNull();
    expect(readLaunchAttempt(undefined)).toBeNull();
    const displayed = classifyDisplayedResult({ checkStatus: "FAILED", summary: "进入失败", durationMs: 1000, evidence: "定位失败" });
    expect(displayed.result).toBe("FAILED");
    expect(displayed.resultLabel).toBe("进入失败");
  });

  it("相同 host 和 path 的两个 Frame 不共用 generation，重挂和换代也不继承旧 load", () => {
    const shared = { host: "cdn.example", path: "/games/dragon", width: 800, height: 450, visible: true, crossOrigin: true };
    const bound = assignFrameLoad(
      [{ frameId: "pf-1", ...shared }, { frameId: "pf-2", ...shared }],
      [{ frameId: "pf-1", load: "UNKNOWN", generation: 1 }, { frameId: "pf-2", load: "SUCCESS", generation: 4 }],
    );
    expect(bound[0]).toMatchObject({ id: "pf-1", load: "UNKNOWN", generation: 1 });
    expect(bound[1]).toMatchObject({ id: "pf-2", load: "SUCCESS", generation: 4 });
    const reattached = assignFrameLoad([{ frameId: "pf-9", ...shared }], [{ frameId: "pf-1", load: "SUCCESS", generation: 2 }]);
    expect(reattached[0]).toMatchObject({ id: "pf-9", load: "UNKNOWN", generation: 0 });
    const endpoint = { host: "cdn.example", path: "/games/dragon" };
    let note = beginIframeDocument(null, endpoint, false);
    note = completeIframeDocument(note, note.generation, endpoint, true);
    const next = beginIframeDocument(note, endpoint, true);
    const late = completeIframeDocument(next, note.generation, endpoint, true);
    expect(late.load).toBe("UNKNOWN");
    expect(late.generation).toBe(next.generation);
    const current = assignFrameLoad([{ frameId: "pf-1", ...shared }], [{ frameId: "pf-1", load: late.load, generation: late.generation }]);
    expect(current[0].load).not.toBe("SUCCESS");
  });

  it("截图失败、换代或无法归属时不能用旧图进入 GAME_READY", () => {
    const selected = { id: "pf-1", generation: 2 };
    const old = { frameId: "pf-1", generation: 1, meaningful: true };
    expect(retireRegionMemory(old, "pf-1", 2)).toBeNull();
    const failed = applyRegionCapture({ memory: old, selected, ambiguous: false, capture: null, pixelsUnchanged: true });
    expect(failed.memory).toBeNull();
    expect(failed.body.kind).toBe("unattributed");
    expect(settleLaunch(facts({ frames: [frame({ id: "pf-1", generation: 2 })], body: failed.body })).stage).not.toBe("GAME_READY");
    const crossed = applyRegionCapture({
      memory: old,
      selected,
      ambiguous: false,
      capture: { frameId: "pf-1", generation: 2, meaningful: true, attributed: true, byteLength: 20 },
      pixelsUnchanged: true,
    });
    expect(crossed.body.stable).toBe(false);
    expect(crossed.memory).toEqual({ frameId: "pf-1", generation: 2, meaningful: true });
    const first = applyRegionCapture({ memory: null, selected, ambiguous: false, capture: { frameId: "pf-1", generation: 2, meaningful: true, attributed: true, byteLength: 20 }, pixelsUnchanged: false });
    const second = applyRegionCapture({ memory: first.memory, selected, ambiguous: false, capture: { frameId: "pf-1", generation: 2, meaningful: true, attributed: true, byteLength: 20 }, pixelsUnchanged: true });
    expect(first.body.stable).toBe(false);
    expect(second.body).toMatchObject({ kind: "iframe-region", stable: true, coversGameFrame: true });
    expect(frameShotCoversElement({ shotWidth: 800, shotHeight: 450, elementWidth: 800, elementHeight: 450, elementVisible: true, elementInViewport: true, frameId: "pf-1", elementFrameId: "pf-2", readable: true })).toBe(false);
    const unproven = applyRegionCapture({ memory: second.memory, selected, ambiguous: false, capture: { frameId: "pf-1", generation: 2, meaningful: true, attributed: false, byteLength: 20 }, pixelsUnchanged: true });
    expect(unproven.body.coversGameFrame).toBe(false);
    expect(settleLaunch(facts({ frames: [frame({ id: "pf-1", generation: 2 })], body: unproven.body })).stage).not.toBe("GAME_READY");
  });

  it("多个候选或未知结构不能遮挡明确失败，也不能把最大 iframe 当成 PP 游戏主体", () => {
    const left = frame({ id: "pf-1", width: 800, height: 450 });
    const right = frame({ id: "pf-2", width: 800, height: 450 });
    expect(settleLaunch(facts({ frames: [left, right], explicitFailure: "页面出现打开失败", body: region })).stage).toBe("START_FAILED");
    expect(settleLaunch(facts({ frames: [frame({ id: "pf-1", load: "FAILED", width: 800, height: 450 }), frame({ id: "pf-2", load: "FAILED", width: 800, height: 450 })] })).stage).toBe("START_FAILED");
    const unknown = frame({ id: "pf-pp", host: "unknown.example", path: "/launch", width: 1200, height: 800 });
    expect(selectGameFrame([unknown]).frame).toBeNull();
    expect(settleLaunch(facts({ frames: [unknown], body: region })).stage).not.toBe("GAME_READY");
  });

  it("任务状态提前确定后，启动观察仍可在预算内进入 GAME_READY，且终态不再回退", () => {
    const task: LaunchTaskSnapshot = { checkStatus: "PASSED", summary: "进入成功，未执行投注", evidence: "原始证据", evidenceNote: "原始备注" };
    const waiting = observeLaunchStep({
      now: 1_000,
      startedAt: 0,
      deadlineAt: 60_000,
      previous: null,
      facts: facts({ frames: [frame()], body: { kind: "unattributed", meaningful: true, stable: true, coversGameFrame: false } }),
      task,
    });
    expect(waiting.done).toBe(false);
    expect(waiting.attempt.stage).toBe("UNKNOWN");
    expect(waiting.task).toBe(task);
    const ready = observeLaunchStep({ now: 5_000, startedAt: 0, deadlineAt: 60_000, previous: waiting.attempt, facts: facts({ frames: [frame()], body: region }), task });
    expect(ready.attempt.stage).toBe("GAME_READY");
    expect(ready.done).toBe(true);
    expect(task).toEqual({ checkStatus: "PASSED", summary: "进入成功，未执行投注", evidence: "原始证据", evidenceNote: "原始备注" });
    const stuck = observeLaunchStep({ now: 8_000, startedAt: 0, deadlineAt: 60_000, previous: ready.attempt, facts: facts({ explicitFailure: "页面出现打开失败" }), task });
    expect(stuck.attempt.stage).toBe("GAME_READY");
    const timed = observeLaunchStep({
      now: 60_000,
      startedAt: 0,
      deadlineAt: 60_000,
      previous: null,
      facts: facts({ frames: [frame({ path: "/games/play", crossOrigin: false })] }),
      task: { ...task, checkStatus: "FAILED", summary: "加载超时/待确认" },
    });
    expect(timed.attempt.stage).toBe("START_TIMEOUT");
    expect(timed.task.summary).toBe("加载超时/待确认");
  });

  it("恢复只写入 launch.recovery，不改任务文字和启动主体", () => {
    const ready = settleLaunch(facts({ frames: [frame({ id: "pf-1", generation: 3, crossOrigin: false })], body: region }));
    const meta = buildLaunchMeta({
      catalogGameId: "2346203",
      pathGameId: "2346203",
      queryGameId: null,
      routeGameName: null,
      routeGameCode: null,
      routeProviderCode: null,
      iframes: [],
      launch: ready,
    });
    const item = { checkStatus: "PASSED" as const, summary: "进入成功，未执行投注", evidence: "原始证据", evidenceDetail: { note: "原始备注" } };
    noteInspectorReturn(item as never, "/casino/game/2346203", "/casino");
    const recovered = recordLaunchRecovery(meta, { ok: false, reason: "没有回到目录" });
    expect(item).toEqual({ checkStatus: "PASSED", summary: "进入成功，未执行投注", evidence: "原始证据", evidenceDetail: { note: "原始备注" } });
    expect(recovered?.launch?.stage).toBe("GAME_READY");
    expect(recovered?.launch?.reason).toBe(ready.reason);
    expect(recovered?.launch?.bodyEvidence).toBe("iframe-region");
    expect(recovered?.launch?.gameFrame).toEqual(ready.gameFrame);
    expect(recovered?.launch?.recovery).toEqual({ ok: false, reason: "没有回到目录" });
    const succeeded = recordLaunchRecovery(recovered, { ok: true, reason: "" });
    expect(succeeded?.launch?.stage).toBe("GAME_READY");
    expect(succeeded?.launch?.gameFrame?.generation).toBe(3);
    expect(item.summary).toBe("进入成功，未执行投注");
  });
});
