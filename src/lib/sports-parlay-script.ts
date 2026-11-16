import { SPORTS_BET_PROBE_STAKE } from "@/lib/sports-bet-script";

export const SPORTS_PARLAY_PROBE_STAKE = SPORTS_BET_PROBE_STAKE;

export const SPORTS_PARLAY_SAMPLE = {
  when: "2026-11-17",
  tabs: "体育 / 滚球",
  legs: "2 / 3 / 4",
  market: "全场独赢",
  slipLabel: "3 串 1",
  stakeField: "投注金额 · 3 串 1",
  note: "已采通串关浏览：多点不同场次盘口→展开购物车→有「部分选项无法进行组合」则删冲突项直到黄条消失并出现「N 串 1」→若「接受赔率变化」先点→在串关行金额框输入探路额→低于最低额时点「更新投注金额」→点「投注」。投注过程中主按钮也可能变成「接受赔率变化」（绿条「所选投注项的赔率已变化」）→点完后常再变成「更新投注金额」（如「最低投注金额为 MX$13.00」）→再点后变回「投注」；按同样顺序处理，不要卡住。投注后若回执是「投注完成」且「N 笔未成功 / 您所选投注项的盘口，无法参与串关玩法」，必须点「完成」（不点「复用投注选项」），再点购物车「全部清除」清空后再随机换其他盘口重走金额→投注；单次失败绝不结束整次任务，一直重试到「投注成功」。购物车顶部若提示「最多只能选择 10 个投注项」，同样先「全部清除」再重选。余额为 0 时弹「余额不足」，关掉即可，不点「立即存款」。",
  maxSelectionsNotice: "最多只能选择 10 个投注项",
  clearAll: "全部清除",
  typedStake: "10",
  minimumNotice: "最低投注金额为 MX$13.00",
  placedStake: "13.00",
  expectedReturn: "6,358.30",
  oddsChangedBanner: "所选投注项的赔率已变化",
  acceptOddsChange: "接受赔率变化",
  updateStakeAmount: "更新投注金额",
  insufficientBalance: "余额不足",
  placeFailedTitle: "投注完成",
  placeFailedMark: "1 笔未成功",
  placeFailedReason: "您所选投注项的盘口，无法参与串关玩法。",
  myBetsTab: "未结算",
  cashoutShown: "提前结算",
} as const;

/** 点「投注」后回执结果 */
export function parlayPlaceOutcome(text: string): "success" | "rejected" | "insufficient" | "unknown" {
  const compact = text.replace(/\s+/g, "");
  if (/余额不足|请存款后再投注/.test(compact)) return "insufficient";
  if (/投注成功/.test(compact) && !/笔未成功|无法参与串关/.test(compact)) return "success";
  if (/笔未成功|无法参与串关玩法/.test(compact)) return "rejected";
  if (/投注完成/.test(compact) && /未成功|无法参与/.test(compact)) return "rejected";
  return "unknown";
}

export const SPORTS_PARLAY_ODDS_COUNTS = [2, 3, 4] as const;

export type SportsParlayOddsCount = (typeof SPORTS_PARLAY_ODDS_COUNTS)[number];

export function pickParlayOddsCount(random: () => number = Math.random): SportsParlayOddsCount {
  const index = Math.floor(random() * SPORTS_PARLAY_ODDS_COUNTS.length);
  return SPORTS_PARLAY_ODDS_COUNTS[Math.max(0, Math.min(SPORTS_PARLAY_ODDS_COUNTS.length - 1, index))] || 2;
}

/** 购物车文案是否表示当前串关无法组合 / 有不可用选项 */
export function slipLooksIncompatible(text: string) {
  const compact = text.replace(/\s+/g, "");
  return /部分选项无法进行组合|此组合暂不支持投注|一个或多个选项暂不可用|无法进行组合/.test(compact);
}

/** 购物车顶部是否提示已达最多投注项上限（常见 10 个） */
export function slipLooksAtSelectionLimit(text: string) {
  const compact = text.replace(/\s+/g, "");
  return /最多只能选择\d+个投注项/.test(compact);
}

/**
 * 串关购物车修复策略：
 * - 先删暂不可用（赔率「—」、金额框禁用）
 * - 再删多余选项，至少保留 2 关
 */
export function parlaySlipRepairAction(input: {
  incompatible: boolean;
  remaining: number;
  unavailableCount: number;
}) {
  if (!input.incompatible) return "ready" as const;
  if (input.remaining < 2) return "fail" as const;
  if (input.unavailableCount > 0) return "remove-unavailable" as const;
  if (input.remaining > 2) return "remove-one" as const;
  return "fail" as const;
}

export const SPORTS_PARLAY_STEPS = [
  {
    id: "open-sports",
    label: "打开体育或滚球",
    detail: "与单关相同：随机点顶部「体育」或「滚球」。若弹出「专属回归礼」等活动遮罩，先点关闭。不点「存款」，不点「立即刷新」，不点「领取」。",
  },
  {
    id: "pick-odds",
    label: "多点几个盘口",
    detail: `随机点 ${SPORTS_PARLAY_SAMPLE.legs} 个不同场次盘口。底部若只显示「投注选项」和数字（如 3），金额和「投注」都还没有，必须点右侧向上箭头「展开投注选项」打开购物车。展开后若提示「部分选项无法进行组合」，点各选项旁关闭删掉冲突项，直到黄条消失并出现「${SPORTS_PARLAY_SAMPLE.slipLabel}」这类串关行。若灰框写「一个或多个选项暂不可用，请等待或移除」，直接点该选项右上角「移除选项」。若顶部提示「${SPORTS_PARLAY_SAMPLE.maxSelectionsNotice}」，点「${SPORTS_PARLAY_SAMPLE.clearAll}」清空后再重新选盘。`,
  },
  {
    id: "enter-stake",
    label: "输入投注金额",
    detail: `在串关行「${SPORTS_PARLAY_SAMPLE.stakeField}」输入 ${SPORTS_PARLAY_SAMPLE.typedStake}；不要填各单关行金额。若出现「接受赔率变化」先点它再输入。`,
  },
  {
    id: "raise-minimum",
    label: "点击更新投注金额",
    detail: `探路额低于最低额时按钮变成「${SPORTS_PARLAY_SAMPLE.updateStakeAmount}」（例如「${SPORTS_PARLAY_SAMPLE.minimumNotice}」），点它后金额升到 ${SPORTS_PARLAY_SAMPLE.placedStake}，按钮变回「投注」。接受赔率变化后也可能再次出现这一步。`,
  },
  {
    id: "place",
    label: "点击投注",
    detail: `点「投注」前若主按钮是「${SPORTS_PARLAY_SAMPLE.acceptOddsChange}」（绿条「${SPORTS_PARLAY_SAMPLE.oddsChangedBanner}」）先点它；点完后若变成「${SPORTS_PARLAY_SAMPLE.updateStakeAmount}」再点它，金额升到最低额后按钮变回「投注」再提交。点「投注」后若又出现赔率变化/更新金额，同样处理后再投。若回执是「${SPORTS_PARLAY_SAMPLE.placeFailedTitle}」且「${SPORTS_PARLAY_SAMPLE.placeFailedMark} / ${SPORTS_PARLAY_SAMPLE.placeFailedReason}」，必须点「完成」（不点「复用投注选项」），再点购物车「${SPORTS_PARLAY_SAMPLE.clearAll}」清空后，随机换其他盘口重走选盘→金额→投注；单次失败绝不结束，一直重试到「投注成功」并读到注单号。若弹「${SPORTS_PARLAY_SAMPLE.insufficientBalance}」，关掉弹窗，不点「立即存款」。`,
  },
  {
    id: "done",
    label: "点击完成",
    detail: "投注成功后点成功面板上的「完成」。失败回执上的「完成」已在投注步骤里点过。",
  },
  {
    id: "my-bets",
    label: "打开我的注单核对",
    detail: `投注成功后到「我的注单 / ${SPORTS_PARLAY_SAMPLE.myBetsTab}」核对注单号。看到「${SPORTS_PARLAY_SAMPLE.cashoutShown}」不点。`,
  },
] as const;

export type SportsParlayStepId = (typeof SPORTS_PARLAY_STEPS)[number]["id"];
