import { describe, expect, it, vi } from "vitest";
import { cardFromCatalogGame, choosePatrolQueue, oneVendorSamplePlan, orderSelectedQueue, parsePatrolOptions, patrolRecheckKeys, providerShelfPath, resolveStoredPatrolMode, SELECTED_RECHECK_LIMIT, selectedGamePlan, selectedLaunchAllowance, selectedLobbyPath, validateSelectedSamplePlan, vendorSamplePlan } from "@/lib/game-catalog";
import { buildVendorClickQueue } from "@/runner/game-check-runner";
import { canStartSelectedSpot, clearSpotGames, filterSpotGames, selectShownGames, spotSelectAllGate, spotSelectionCount, switchSpotMode, toggleSpotGame, type SpotGame } from "@/lib/spot-check-selection";

const catalog = [
  { gameId: "2347369", gameCode: "Tower_1ReelCandySpins", name: "1 Reel - Candy Spins", providerCode: "SG", entryPath: "/casino/game/2347369-1-reel-candy-spins", status: "1", providerStatus: "1", maintenanceVisible: false },
  { gameId: "2349381", gameCode: "peekbaccarat0001", name: "Peek Baccarat", providerCode: "EVO", entryPath: "/casino/game/2349381-peek-baccarat", status: "1", providerStatus: "1", maintenanceVisible: false },
  { gameId: "2350445", gameCode: "HauntedReels", name: "Haunted Reels", providerCode: "BGaming", entryPath: "/casino/game/2350445-haunted-reels", status: "1", providerStatus: "1", maintenanceVisible: false },
  { gameId: "2346203", gameCode: "bnadvanced", name: "Dragon Bonus Baccarat", providerCode: "PP", entryPath: "/casino/game/2346203-dragon-bonus-baccarat", status: "1", providerStatus: "1", maintenanceVisible: false },
];

const rows: SpotGame[] = catalog.map((game) => ({ gameKey: game.gameId, name: game.name, vendor: game.providerCode, checkResult: "未检查" }));

describe("指定游戏抽查", () => {
  it("两种模式切换时保留已选游戏", () => {
    const selected = ["2347369"];
    expect(switchSpotMode("selected", selected)).toEqual({ mode: "selected", selected });
    expect(switchSpotMode("vendor", selected).selected).toEqual(selected);
  });

  it("按名称、游戏 ID 和厂商搜索", () => {
    expect(filterSpotGames(rows, "candy").map((game) => game.gameKey)).toEqual(["2347369"]);
    expect(filterSpotGames(rows, "2349381").map((game) => game.gameKey)).toEqual(["2349381"]);
    expect(filterSpotGames(rows, "bgaming").map((game) => game.gameKey)).toEqual(["2350445"]);
  });

  it("可以多选、取消，并在更换搜索后保留已选", () => {
    const first = toggleSpotGame([], "2347369");
    const both = toggleSpotGame(first, "2349381");
    expect(both).toEqual(["2347369", "2349381"]);
    const afterSearch = selectShownGames(both, filterSpotGames(rows, "haunted"));
    expect(afterSearch).toEqual(["2347369", "2349381", "2350445"]);
    expect(toggleSpotGame(afterSearch, "2349381")).toEqual(["2347369", "2350445"]);
  });

  it("全选只并入当前结果", () => {
    const kept = selectShownGames(["2346203"], filterSpotGames(rows, "evo"));
    expect(kept).toEqual(["2346203", "2349381"]);
    expect(clearSpotGames()).toEqual([]);
  });

  it("未选择时不能开始，并显示数量", () => {
    expect(canStartSelectedSpot([])).toBe(false);
    expect(canStartSelectedSpot(["2347369"])).toBe(true);
    expect(spotSelectionCount(["2347369", "2349381", "2347369"])).toBe(3);
  });

  it("指定四款游戏时计划恰好包含这四款，并使用目录里的名称和厂商", () => {
    const built = selectedGamePlan(catalog, ["2347369", "2349381", "2350445", "2346203"], "/casino");
    if (!("plan" in built)) throw new Error("计划没有生成");
    expect(built.plan.map((card) => card.gameKey)).toEqual(["2347369", "2349381", "2350445", "2346203"]);
    expect(built.plan.map((card) => card.vendor)).toEqual(["SG", "EVO", "BGaming", "PP"]);
    expect(built.plan.map((card) => card.gameCode)).toEqual(["Tower_1ReelCandySpins", "peekbaccarat0001", "HauntedReels", "bnadvanced"]);
    expect(built.plan[0]?.name).toBe("1 Reel - Candy Spins");
    expect(built.plan.map((card) => card.catalogPath)).toEqual(["/casino", "/casino", "/casino", "/casino"]);
  });

  it("指定抽查停在 /casino，随机抽查仍进入厂商目录", () => {
    const built = selectedGamePlan(catalog, ["2346203"], "/casino/category/provider/PP");
    if (!("plan" in built)) throw new Error("计划没有生成");
    const card = built.plan[0];
    expect(card).toMatchObject({ gameKey: "2346203", name: "Dragon Bonus Baccarat", gameCode: "bnadvanced", vendor: "PP", catalogPath: "/casino" });
    expect(card?.catalogPath).not.toContain("/category/provider/");
    expect(selectedLobbyPath("/casino")).toBe("/casino");
    expect(providerShelfPath("PP", "/casino")).toBe("/casino/category/provider/PP");
    const random = buildVendorClickQueue([cardFromCatalogGame(catalog[3])], "/casino", 1);
    expect(random).toHaveLength(1);
    expect(random[0]?.catalogPath).toBe("/casino/category/provider/PP");
    expect(random[0]?.gameKey).toBe("2346203");
  });

  it("厂商抽查先抽没查过的，查完才回头抽旧的", () => {
    const games = [
      { gameId: "a1", name: "已查", providerCode: "TADA", entryPath: "/casino/game/a1", status: "1" },
      { gameId: "a2", name: "未查甲", providerCode: "TADA", entryPath: "/casino/game/a2", status: "1" },
      { gameId: "a3", name: "未查乙", providerCode: "TADA", entryPath: "/casino/game/a3", status: "1" },
      { gameId: "a1", name: "已查重复", providerCode: "TADA", entryPath: "/casino/game/a1", status: "1" },
      { gameId: "b1", name: "另一家已查", providerCode: "PP", entryPath: "/casino/game/b1", status: "1" },
      { gameId: "m1", name: "维护中", providerCode: "TADA", entryPath: "/casino/game/m1", status: "1", maintenanceVisible: true },
    ];
    const plan = vendorSamplePlan(games, "/casino", 1, new Set(["a1", "b1"]), () => 0);
    expect(plan.map((card) => card.gameKey)).toEqual(["a3", "b1"]);
    expect(plan[0]).toMatchObject({ vendor: "TADA", catalogPath: "/casino/category/provider/TADA" });
    expect(plan[1]).toMatchObject({ vendor: "PP", catalogPath: "/casino/category/provider/PP" });
    const again = vendorSamplePlan(games, "/casino", 1, new Set(["a1", "a2", "a3", "b1"]), () => 0);
    expect(again.map((card) => card.gameKey)).toEqual(["a2", "b1"]);
  });

  it("指定厂商只抽这一家，数量不够就全部点击", () => {
    const games = [
      { gameId: "a1", name: "已查", providerCode: "TADA", entryPath: "/casino/game/a1", status: "1" },
      { gameId: "a2", name: "未查甲", providerCode: "TADA", entryPath: "/casino/game/a2", status: "1" },
      { gameId: "a3", name: "未查乙", providerCode: "TADA", entryPath: "/casino/game/a3", status: "1" },
      { gameId: "b1", name: "另一家", providerCode: "PP", entryPath: "/casino/game/b1", status: "1" },
      { gameId: "m1", name: "维护中", providerCode: "TADA", entryPath: "/casino/game/m1", status: "1", maintenanceVisible: true },
    ];
    const built = oneVendorSamplePlan(games, "/casino", "TADA", 2, new Set(["a1"]), () => 0);
    if (!("plan" in built)) throw new Error("指定厂商计划没有生成");
    const plan = built.plan;
    expect(plan.map((card) => card.gameKey)).toEqual(["a3", "a2"]);
    expect(plan.every((card) => card.vendor === "TADA" && card.catalogPath === "/casino/category/provider/TADA")).toBe(true);
    const short = oneVendorSamplePlan(games, "/casino", "PP", 10, new Set(), () => 0);
    if (!("plan" in short)) throw new Error("厂商 PP 计划没有生成");
    expect(short.plan.map((card) => card.gameKey)).toEqual(["b1"]);
    const again = oneVendorSamplePlan(games, "/casino", "TADA", 2, new Set(["a1", "a2", "a3"]), () => 0, (key) => key === "a1" ? 2 : 1);
    if (!("plan" in again)) throw new Error("查完后的计划没有生成");
    expect(again.plan.map((card) => card.gameKey)).toEqual(["a2", "a3"]);
    expect(oneVendorSamplePlan(games, "/casino", "NOPE", 2)).toMatchObject({ error: "当前目录里没有厂商 NOPE" });
    expect(oneVendorSamplePlan(games, "/casino", "", 2)).toMatchObject({ error: "请选择厂商" });
    expect(parsePatrolOptions({ mode: "one-vendor", provider: "SG", perVendor: 3 })).toMatchObject({ mode: "one-vendor", provider: "SG", perVendor: 3, gameIds: [] });
    expect(parsePatrolOptions({ mode: "one-vendor", provider: "坏厂商", perVendor: 3 })).toMatchObject({ mode: "one-vendor", provider: "" });
    expect(resolveStoredPatrolMode({ mode: "one-vendor", provider: "SG", perVendor: 3 }, [{ gameKey: "a2" }]).mode).toBe("one-vendor");
    const random = vi.fn(() => [{ gameKey: "random", vendor: "PP" }]);
    const chosen = choosePatrolQueue({ mode: "one-vendor", perVendor: 2, storedPlan: plan, allCards: [{ gameKey: "b1", vendor: "PP" }], buildRandom: random });
    expect(chosen.queue.map((card) => card.gameKey)).toEqual(["a3", "a2"]);
    expect(chosen.usedRandom).toBe(false);
    expect(random).not.toHaveBeenCalled();
    const empty = choosePatrolQueue({ mode: "one-vendor", perVendor: 2, storedPlan: [], allCards: [{ gameKey: "b1", vendor: "PP" }], buildRandom: random });
    expect(empty.queue).toEqual([]);
    expect(empty.error).toContain("指定厂商");
    expect(random).not.toHaveBeenCalled();
  });

  it("重复 ID 去重，缺失 ID 返回明确错误", () => {
    const duplicated = selectedGamePlan(catalog, ["2347369", "2347369", " 2349381 "], "/casino");
    if (!("plan" in duplicated)) throw new Error("重复编号没有生成计划");
    expect(duplicated.plan.map((card) => card.gameKey)).toEqual(["2347369", "2349381"]);
    const missing = selectedGamePlan(catalog, ["2347369", "999"], "/casino");
    expect(missing).toMatchObject({ missing: ["999"] });
    expect("error" in missing && missing.error).toContain("999");
    expect(selectedGamePlan(catalog, [], "/casino")).toMatchObject({ error: "请至少选择一款游戏" });
  });

  it("指定模式不进入随机抽样，随机模式仍只在没有计划时抽样", () => {
    const random = vi.fn(() => [{ gameKey: "random" }]);
    const selected = choosePatrolQueue({ mode: "selected", perVendor: 10, storedPlan: [{ gameKey: "2347369" }], allCards: [{ gameKey: "other" }], buildRandom: random });
    expect(selected).toEqual({ queue: [{ gameKey: "2347369" }], usedRandom: false, limited: true });
    expect(random).not.toHaveBeenCalled();
    const vendor = choosePatrolQueue({ mode: "vendor", perVendor: 10, storedPlan: [], allCards: [{ gameKey: "other" }], buildRandom: random });
    expect(vendor.usedRandom).toBe(true);
    expect(random).toHaveBeenCalledOnce();
    const resumed = choosePatrolQueue({ mode: "vendor", perVendor: 10, storedPlan: [{ gameKey: "kept" }], allCards: [{ gameKey: "other" }], buildRandom: random });
    expect(resumed).toEqual({ queue: [{ gameKey: "kept" }], usedRandom: false, limited: true });
    expect(random).toHaveBeenCalledOnce();
  });

  it("已成功跳过和失败重测沿用同一任务的检查点规则", () => {
    const items = [
      { gameKey: "2347369", checkStatus: "PASSED" },
      { gameKey: "2349381", checkStatus: "FAILED" },
      { gameKey: "2350445", checkStatus: "NEEDS_HUMAN" },
    ];
    expect(patrolRecheckKeys(items, { recheckFailed: false, skipPassed: true })).toEqual([]);
    expect(patrolRecheckKeys(items, { recheckFailed: true, skipPassed: true })).toEqual(["2349381"]);
    expect(patrolRecheckKeys(items, { recheckFailed: false, skipPassed: false })).toEqual(["2347369"]);
  });

  it("解析参数时指定模式不带随机数量，随机模式保持原默认值", () => {
    expect(parsePatrolOptions({ mode: "selected", gameIds: ["2347369", "2347369"], perVendor: 10, launchTimeoutSec: 60 })).toMatchObject({
      mode: "selected",
      gameIds: ["2347369"],
      perVendor: undefined,
      launchTimeoutMs: 60_000,
      recheckFailed: false,
      skipPassed: true,
    });
    expect(parsePatrolOptions({ perVendor: 10 })).toMatchObject({ mode: "vendor", perVendor: 10, gameIds: [], skipPassed: true, recheckFailed: false });
  });

  it("指定模式缺失 mode 时必须失败", () => {
    const resolved = resolveStoredPatrolMode({ gameIds: ["2347369"] }, [{ gameKey: "2347369", name: "1 Reel - Candy Spins" }]);
    expect(resolved.mode).toBe("invalid");
    const random = vi.fn(() => [{ gameKey: "random" }]);
    const chosen = choosePatrolQueue({
      mode: resolved.mode,
      storedPlan: [{ gameKey: "2347369" }],
      allCards: [{ gameKey: "catalog" }],
      buildRandom: random,
      error: resolved.mode === "invalid" ? resolved.error : "",
    });
    expect(chosen.usedRandom).toBe(false);
    expect(chosen.queue).toEqual([]);
    expect(chosen.queue).not.toEqual([{ gameKey: "catalog" }]);
    expect(random).not.toHaveBeenCalled();
    expect(chosen.error).toContain("模式");
  });

  it("指定模式缺失 samplePlan 时必须失败", () => {
    expect(resolveStoredPatrolMode({ mode: "selected" }, []).mode).toBe("selected");
    const checked = validateSelectedSamplePlan(undefined);
    expect(checked.ok).toBe(false);
    if (checked.ok) throw new Error("空计划不应通过");
    expect(checked.error).toContain("计划");
    const random = vi.fn(() => [{ gameKey: "random" }]);
    const chosen = choosePatrolQueue({ mode: "selected", storedPlan: [], allCards: [{ gameKey: "catalog" }], buildRandom: random, error: checked.error });
    expect(chosen.queue).toEqual([]);
    expect(chosen.usedRandom).toBe(false);
    expect(random).not.toHaveBeenCalled();
    expect(chosen.error).toContain("计划");
  });

  it("指定模式不能退回全目录或随机抽样", () => {
    const illegal = resolveStoredPatrolMode({ mode: "everything" }, [{ gameKey: "2347369" }]);
    expect(illegal.mode).toBe("invalid");
    const random = vi.fn(() => [{ gameKey: "random" }]);
    const chosen = choosePatrolQueue({
      mode: "invalid",
      perVendor: 10,
      storedPlan: [{ gameKey: "2347369" }],
      allCards: [{ gameKey: "catalog" }],
      buildRandom: random,
      error: illegal.mode === "invalid" ? illegal.error : "",
    });
    expect(chosen.usedRandom).toBe(false);
    expect(chosen.queue).toEqual([]);
    expect(random).not.toHaveBeenCalled();
    expect(chosen.error).toContain("everything");
    const unnamedPlan = resolveStoredPatrolMode(undefined, [{ name: "只有名称" }]);
    expect(unnamedPlan.mode).toBe("invalid");
    const fallback = choosePatrolQueue({ mode: unnamedPlan.mode, storedPlan: [{ name: "只有名称" }], allCards: [{ gameKey: "catalog" }], buildRandom: random });
    expect(fallback.queue).toEqual([]);
    expect(random).not.toHaveBeenCalled();
  });

  it("samplePlan 任意一行损坏时整单失败", () => {
    const plan = [{ gameKey: "2347369", name: "1 Reel - Candy Spins" }, { name: "坏行" }, { gameKey: "2349381", name: "Peek Baccarat" }];
    const checked = validateSelectedSamplePlan(plan, new Set(["2347369", "2349381", "2350445", "2346203"]));
    expect(checked.ok).toBe(false);
    if (checked.ok) throw new Error("坏行不应留下可执行计划");
    expect(checked.error).toContain("第 2 行");
    expect(checked.error).toContain("缺少 gameKey");
    expect("plan" in checked).toBe(false);
    const missing = validateSelectedSamplePlan([{ gameKey: "999" }], new Set(["2347369"]));
    expect(missing.ok).toBe(false);
    if (missing.ok) throw new Error("目录外游戏不应通过");
    expect(missing.error).toContain("第 1 行");
    expect(missing.error).toContain("不在当前目录里");
  });

  it("计划中存在重复 gameKey 时整单失败", () => {
    const checked = validateSelectedSamplePlan([
      { gameKey: "2347369", name: "1 Reel - Candy Spins" },
      { gameKey: "2347369", name: "1 Reel - Candy Spins" },
    ], new Set(["2347369"]));
    expect(checked.ok).toBe(false);
    if (checked.ok) throw new Error("重复游戏不应继续执行");
    expect(checked.error).toContain("第 2 行");
    expect(checked.error).toContain("gameKey 重复：2347369");
  });

  it("四款游戏首次执行不会因为重测占用名额而漏掉", () => {
    const plan = ["2347369", "2349381", "2350445", "2346203"];
    const launched = launchSelected(plan, {
      checked: ["2349381", "2350445"],
      recheck: ["2347369"],
      attempts: { "2347369": 1, "2349381": 1, "2350445": 1 },
      batchSize: 20,
    });
    expect(launched).toEqual(["2346203", "2347369"]);
  });

  it("重测次数受预算限制", () => {
    expect(SELECTED_RECHECK_LIMIT).toBe(1);
    expect(selectedLaunchAllowance({ attempts: 1, recheck: true })).toBe("recheck");
    expect(selectedLaunchAllowance({ attempts: 2, recheck: true })).toBe("budget");
    expect(selectedLaunchAllowance({ attempts: 1, recheck: false })).toBe("done");
    const launched = launchSelected(["2347369", "2349381"], {
      checked: [],
      recheck: ["2347369"],
      attempts: { "2347369": 1 + SELECTED_RECHECK_LIMIT },
      batchSize: 20,
    });
    expect(launched).toEqual(["2349381"]);
  });

  it("随机模式原有抽样行为不变", () => {
    expect(resolveStoredPatrolMode({ perVendor: 10 }, [{ gameKey: "2347369", name: "已抽到" }]).mode).toBe("vendor");
    expect(resolveStoredPatrolMode({}, []).mode).toBe("vendor");
    const random = vi.fn(() => [{ gameKey: "random" }]);
    const sampled = choosePatrolQueue({ mode: "vendor", perVendor: 10, storedPlan: [], allCards: [{ gameKey: "catalog" }], buildRandom: random });
    expect(sampled).toEqual({ queue: [{ gameKey: "random" }], usedRandom: true, limited: true });
    const resumed = choosePatrolQueue({ mode: "vendor", perVendor: 10, storedPlan: [{ gameKey: "2347369" }], allCards: [{ gameKey: "catalog" }], buildRandom: random });
    expect(resumed).toEqual({ queue: [{ gameKey: "2347369" }], usedRandom: false, limited: true });
    const full = choosePatrolQueue({ mode: resolveStoredPatrolMode({}, undefined).mode, storedPlan: [], allCards: [{ gameKey: "catalog" }], buildRandom: random });
    expect(full).toEqual({ queue: [{ gameKey: "catalog" }], usedRandom: false, limited: false });
    expect(random).toHaveBeenCalledOnce();
  });

  it("搜索词变化后旧结果不能用于全选判断", () => {
    const kept = ["2346203"];
    const stale = spotSelectAllGate({ draftQuery: "haunted", submittedQuery: "", resultQuery: "", total: 4634, busy: false, rowCount: 20 });
    expect(stale.tooMany).toBe(false);
    expect(stale.enabled).toBe(false);
    expect(stale.stale).toBe(true);
    expect(stale.query).toBeNull();
    expect(kept).toEqual(["2346203"]);
  });

  it("搜索结果未返回时不能错误全选", () => {
    const pending = spotSelectAllGate({ draftQuery: "2349381", submittedQuery: "2349381", resultQuery: null, total: 4634, busy: true, rowCount: 20 });
    expect(pending.enabled).toBe(false);
    expect(pending.tooMany).toBe(false);
    expect(pending.query).toBeNull();
    const ready = spotSelectAllGate({ draftQuery: "2349381", submittedQuery: "2349381", resultQuery: "2349381", total: 1, busy: false, rowCount: 1 });
    expect(ready.enabled).toBe(true);
    expect(ready.tooMany).toBe(false);
    expect(ready.query).toBe("2349381");
  });
});

function launchSelected(plan: string[], input: { checked: string[]; recheck: string[]; attempts: Record<string, number>; batchSize: number }) {
  const checked = new Set(input.checked);
  const recheck = new Set(input.recheck);
  const attemptCounts = new Map(Object.entries(input.attempts));
  const already = new Set<string>([...checked, ...recheck]);
  for (const [key, count] of attemptCounts) if (count > 0) already.add(key);
  const ordered = orderSelectedQueue(plan, (id) => id, already);
  const launched: string[] = [];
  for (const id of ordered) {
    if (checked.has(id)) continue;
    const attempts = attemptCounts.get(id) ?? (recheck.has(id) ? 1 : 0);
    const allowance = selectedLaunchAllowance({ attempts, recheck: recheck.has(id) });
    if (allowance === "budget" || allowance === "done") continue;
    if (launched.length >= input.batchSize) break;
    launched.push(id);
    attemptCounts.set(id, attempts + 1);
    checked.add(id);
  }
  return launched;
}
