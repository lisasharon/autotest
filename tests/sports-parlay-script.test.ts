import { describe, expect, it } from "vitest";
import { assertAllowedClick, looksLikeOddsSelection } from "@/lib/sports-bet-script";
import {
  parlayPlaceOutcome,
  parlaySlipRepairAction,
  pickParlayOddsCount,
  slipLooksAtSelectionLimit,
  slipLooksIncompatible,
  SPORTS_PARLAY_SAMPLE,
  SPORTS_PARLAY_STEPS,
} from "@/lib/sports-parlay-script";

describe("串关投注步骤", () => {
  it("按打开盘口、多选、输入金额、更新、投注、完成、核对我的注单排列", () => {
    expect(SPORTS_PARLAY_STEPS.map((step) => step.id)).toEqual([
      "open-sports",
      "pick-odds",
      "enter-stake",
      "raise-minimum",
      "place",
      "done",
      "my-bets",
    ]);
    expect(SPORTS_PARLAY_STEPS.find((step) => step.id === "pick-odds")?.detail).toContain("2 / 3 / 4");
    expect(SPORTS_PARLAY_STEPS.find((step) => step.id === "pick-odds")?.detail).toContain("展开投注选项");
    expect(SPORTS_PARLAY_STEPS.find((step) => step.id === "pick-odds")?.detail).toContain("部分选项无法进行组合");
    expect(SPORTS_PARLAY_STEPS.find((step) => step.id === "pick-odds")?.detail).toContain("关闭");
    expect(SPORTS_PARLAY_STEPS.find((step) => step.id === "pick-odds")?.detail).toContain("一个或多个选项暂不可用");
    expect(SPORTS_PARLAY_STEPS.find((step) => step.id === "pick-odds")?.detail).toContain("移除选项");
    expect(SPORTS_PARLAY_STEPS.find((step) => step.id === "pick-odds")?.detail).toContain("最多只能选择 10 个投注项");
    expect(SPORTS_PARLAY_STEPS.find((step) => step.id === "pick-odds")?.detail).toContain("全部清除");
    expect(SPORTS_PARLAY_STEPS.find((step) => step.id === "enter-stake")?.detail).toContain("投注金额 · 3 串 1");
    expect(SPORTS_PARLAY_STEPS.find((step) => step.id === "place")?.detail).toContain("接受赔率变化");
    expect(SPORTS_PARLAY_STEPS.find((step) => step.id === "place")?.detail).toContain("更新投注金额");
    expect(SPORTS_PARLAY_STEPS.find((step) => step.id === "place")?.detail).toContain("所选投注项的赔率已变化");
    expect(SPORTS_PARLAY_STEPS.find((step) => step.id === "place")?.detail).toContain("余额不足");
    expect(SPORTS_PARLAY_STEPS.find((step) => step.id === "place")?.detail).toContain("无法参与串关玩法");
    expect(SPORTS_PARLAY_STEPS.find((step) => step.id === "place")?.detail).toContain("完成");
    expect(SPORTS_PARLAY_STEPS.find((step) => step.id === "place")?.detail).toContain("全部清除");
    expect(SPORTS_PARLAY_STEPS.find((step) => step.id === "place")?.detail).toContain("单次失败绝不结束");
    expect(SPORTS_PARLAY_SAMPLE.note).toContain("接受赔率变化");
    expect(SPORTS_PARLAY_SAMPLE.note).toContain("更新投注金额");
    expect(SPORTS_PARLAY_SAMPLE.note).toContain("直到「投注成功」");
    expect(SPORTS_PARLAY_SAMPLE.note).toContain("全部清除");
    expect(SPORTS_PARLAY_SAMPLE.note).toContain("最多只能选择 10 个投注项");
    expect(parlayPlaceOutcome("投注成功 注单号 123")).toBe("success");
    expect(parlayPlaceOutcome(`投注完成 ${SPORTS_PARLAY_SAMPLE.placeFailedMark} ${SPORTS_PARLAY_SAMPLE.placeFailedReason}`)).toBe("rejected");
    expect(parlayPlaceOutcome("余额不足 请存款后再投注")).toBe("insufficient");
    expect(pickParlayOddsCount(() => 0)).toBe(2);
    expect(pickParlayOddsCount(() => 0.5)).toBe(3);
    expect(pickParlayOddsCount(() => 0.99)).toBe(4);
    expect(looksLikeOddsSelection("主胜 · +290")).toBe(true);
    expect(looksLikeOddsSelection("Medusa II, user, $6.00")).toBe(false);
    expect(slipLooksIncompatible("部分选项无法进行组合")).toBe(true);
    expect(slipLooksIncompatible("3 串 1")).toBe(false);
    expect(slipLooksAtSelectionLimit("最多只能选择 10 个投注项")).toBe(true);
    expect(slipLooksAtSelectionLimit("最多只能选择10个投注项")).toBe(true);
    expect(slipLooksAtSelectionLimit("3 串 1")).toBe(false);
    expect(assertAllowedClick("全部清除")).toBe("全部清除");
    expect(parlaySlipRepairAction({ incompatible: true, remaining: 5, unavailableCount: 2 })).toBe("remove-unavailable");
    expect(parlaySlipRepairAction({ incompatible: true, remaining: 4, unavailableCount: 0 })).toBe("remove-one");
    expect(parlaySlipRepairAction({ incompatible: true, remaining: 2, unavailableCount: 0 })).toBe("fail");
    expect(parlaySlipRepairAction({ incompatible: false, remaining: 3, unavailableCount: 0 })).toBe("ready");
    expect(assertAllowedClick("投注")).toBe("投注");
    expect(assertAllowedClick("移除选项 · 客胜")).toBe("移除选项·客胜");
    expect(() => assertAllowedClick("提前结算 19.96")).toThrow(/不会点/);
  });
});
