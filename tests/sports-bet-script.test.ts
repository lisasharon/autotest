import { describe, expect, it } from "vitest";
import { assertAllowedClick, extractLabeledAmount, extractTicketNo, looksLikeOddsSelection, myBetsHasTicket, nextSlipAction, pickRandomIndex, pickSportsTab, SPORTS_BET_SAMPLE, SPORTS_BET_STEPS, stakeButtonAction, stakeLooksEmpty } from "@/lib/sports-bet-script";

describe("体育投注步骤", () => {
  it("按打开盘口、输入金额、更新最低额、投注、完成、核对我的注单排列", () => {
    expect(SPORTS_BET_STEPS.map((step) => step.id)).toEqual([
      "open-sports",
      "pick-odds",
      "enter-stake",
      "raise-minimum",
      "place",
      "done",
      "my-bets",
    ]);
    expect(SPORTS_BET_STEPS.map((step) => step.detail).join("\n")).toContain(SPORTS_BET_SAMPLE.ticketNo);
    expect(SPORTS_BET_STEPS.map((step) => step.detail).join("\n")).toContain("不点");
    expect(SPORTS_BET_STEPS.find((step) => step.id === "open-sports")?.detail).toContain("体育");
    expect(SPORTS_BET_STEPS.find((step) => step.id === "open-sports")?.detail).toContain("滚球");
    expect(SPORTS_BET_STEPS.find((step) => step.id === "pick-odds")?.detail).toContain("随机");
    expect(pickSportsTab(() => 0)).toBe("体育");
    expect(pickSportsTab(() => 0.9)).toBe("滚球");
    expect(pickRandomIndex(5, () => 0.99)).toBe(4);
    expect(looksLikeOddsSelection("主胜 +101")).toBe(true);
    expect(looksLikeOddsSelection("客胜")).toBe(true);
    expect(looksLikeOddsSelection("1.95")).toBe(true);
    expect(looksLikeOddsSelection("存款")).toBe(false);
    expect(looksLikeOddsSelection("提前结算 19.96")).toBe(false);
    expect(looksLikeOddsSelection("Medusa II, merobettadamxn132411282, $6.00")).toBe(false);
  });

  it("只允许点盘口、更新金额、投注、完成和我的注单", () => {
    expect(assertAllowedClick("投注")).toBe("投注");
    expect(assertAllowedClick("更新投注金额")).toBe("更新投注金额");
    expect(assertAllowedClick("完成")).toBe("完成");
    expect(assertAllowedClick("我的注单")).toBe("我的注单");
    expect(assertAllowedClick("接受赔率变化")).toBe("接受赔率变化");
    expect(() => assertAllowedClick("存款")).toThrow(/不会点/);
    expect(() => assertAllowedClick("立即刷新")).toThrow(/不会点/);
    expect(() => assertAllowedClick("提前结算 21.64")).toThrow(/不会点/);
  });

  it("低于最低额时先更新金额，够了才点投注", () => {
    expect(stakeButtonAction("更新投注金额\n最低投注金额为 MX$25.00")).toBe("raise");
    expect(stakeButtonAction("投注\n预计返还 MX$50.25")).toBe("place");
    expect(stakeButtonAction("投注")).toBe("place");
    expect(stakeButtonAction("设置投注金额")).toBe("ignore");
    expect(stakeButtonAction("记住金额")).toBe("ignore");
    expect(stakeButtonAction("存款")).toBe("blocked");
    expect(stakeButtonAction("立即刷新")).toBe("blocked");
    expect(stakeButtonAction("接受赔率变化")).toBe("accept");
    expect(stakeLooksEmpty("")).toBe(true);
    expect(stakeLooksEmpty("设置投注金额")).toBe(true);
    expect(stakeLooksEmpty("10.00")).toBe(false);
    expect(nextSlipAction({ oddsChanged: true, stakeEmpty: true, button: "accept" })).toBe("accept");
    expect(nextSlipAction({ oddsChanged: false, stakeEmpty: true, button: "none" })).toBe("enter");
    expect(nextSlipAction({ oddsChanged: false, stakeEmpty: false, button: "raise" })).toBe("raise");
    expect(nextSlipAction({ oddsChanged: false, stakeEmpty: false, button: "place" })).toBe("place");
    expect(SPORTS_BET_STEPS.find((step) => step.id === "place")?.detail).toContain("接受赔率变化");
  });

  it("从成功面板和未结算列表读出同一张注单", () => {
    const panel = "投注成功 注单号： 5383976704044133 提交金额 MX$25.00 预计返还 MX$50.25 已接单";
    expect(extractTicketNo(panel)).toBe("5383976704044133");
    expect(extractLabeledAmount(panel, "提交金额")).toBe("25.00");
    expect(extractLabeledAmount(panel, "预计返还")).toBe("50.25");
    expect(myBetsHasTicket(`未结算 ${SPORTS_BET_SAMPLE.ticketNo} 投注金额 25.00`, SPORTS_BET_SAMPLE.ticketNo)).toBe(true);
    expect(myBetsHasTicket(`未结算\n5384 2936 7840 4413\n投注金额`, "5384293678404413")).toBe(true);
    expect(myBetsHasTicket("已结算", SPORTS_BET_SAMPLE.ticketNo)).toBe(false);
  });
});
