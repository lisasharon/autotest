import { describe, expect, it } from "vitest";
import { assertSlotClick, findGameBetPlaybook, GAME_BET_CATEGORIES, GAME_BET_VENDORS, SLOT_BET_SAMPLE, SLOT_BET_STEPS } from "@/lib/slot-bet-script";

describe("SG 老虎机投注步骤", () => {
  it("按打开游戏、START、改到 2、确认、旋转、核对余额排列", () => {
    expect(SLOT_BET_STEPS.map((step) => step.id)).toEqual([
      "open-game",
      "start",
      "open-bet",
      "set-stake",
      "confirm",
      "spin",
      "check-balance",
    ]);
    const text = SLOT_BET_STEPS.map((step) => step.detail).join("\n");
    expect(text).toContain(SLOT_BET_SAMPLE.game);
    expect(text).toContain(SLOT_BET_SAMPLE.targetBet);
    expect(text).toContain(SLOT_BET_SAMPLE.tickets[2]);
    expect(text).toContain("不点");
  });

  it("按类型和厂商分开取步骤，只有老虎机的 SG 有记录", () => {
    expect(GAME_BET_CATEGORIES.map((item) => item.label)).toEqual(["老虎机"]);
    expect(GAME_BET_VENDORS.map((item) => item.code)).toEqual(expect.arrayContaining(["SG", "EVO", "PP"]));
    expect(findGameBetPlaybook("slots", "SG")?.steps.map((step) => step.id)).toEqual(SLOT_BET_STEPS.map((step) => step.id));
    expect(findGameBetPlaybook("slots", "PP")).toBeNull();
    expect(findGameBetPlaybook("live-casino", "EVO")).toBeNull();
    expect(findGameBetPlaybook("slots", "SG")?.sample.providerCode).toBe(SLOT_BET_SAMPLE.providerCode);
  });

  it("不点存款、支付、立即刷新和 CANCEL", () => {
    expect(assertSlotClick("START")).toBe("START");
    expect(assertSlotClick("CONFIRM")).toBe("CONFIRM");
    expect(() => assertSlotClick("存款")).toThrow(/不会点/);
    expect(() => assertSlotClick("支付")).toThrow(/不会点/);
    expect(() => assertSlotClick("立即刷新")).toThrow(/不会点/);
    expect(() => assertSlotClick("CANCEL")).toThrow(/不会点/);
  });
});
