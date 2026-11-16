export const SPORTS_BET_PROBE_STAKE = "10";

export const SPORTS_BET_SAMPLE = {
  when: "2026-11-15",
  league: "巴西甲级联赛",
  kickoff: "周日 01:30",
  match: "迈拉索尔SP - 米内罗竞技",
  market: "全场独赢",
  pick: "主胜",
  oddsShown: "+101",
  decimalOdds: "2.01",
  typedStake: "10",
  minimumNotice: "最低投注金额为 MX$25.00",
  placedStake: "25.00",
  expectedReturn: "50.25",
  ticketNo: "5383976704044133",
  status: "已接单",
  myBetsPath: "/mybets?tab=open",
  myBetsTab: "未结算",
  cashoutShown: "提前结算 21.64",
} as const;

export const SPORTS_BET_TABS = ["体育", "滚球"] as const;

export type SportsBetTab = (typeof SPORTS_BET_TABS)[number];

export function pickSportsTab(random: () => number = Math.random): SportsBetTab {
  const index = Math.floor(random() * SPORTS_BET_TABS.length);
  return SPORTS_BET_TABS[Math.max(0, Math.min(SPORTS_BET_TABS.length - 1, index))] || "体育";
}

export function pickRandomIndex(length: number, random: () => number = Math.random) {
  if (length <= 0) return -1;
  return Math.floor(random() * length);
}

export function looksLikeOddsSelection(label: string) {
  const text = label.replace(/\s+/g, " ").trim();
  if (!text || text.length > 80) return false;
  try {
    assertAllowedClick(text);
  } catch {
    return false;
  }
  if (stakeButtonAction(text) !== "ignore") return false;
  if (/^(体育|滚球|直播|娱乐场|我的注单|完成|热门|全部|优惠活动)$/.test(text)) return false;
  // 娱乐场卡片常带 $6.00 / 用户名，不能当体育盘口
  if (/\$|MX\$|USD|€|£/.test(text)) return false;
  if (/(主胜|客胜|和局|平局|[大小]\s*\d|[单双]|[+-]\d{2,})/.test(text)) return true;
  // 纯赔率数字可以；带一串英文游戏名的小数不要
  if (/^\d+\.\d{2}$/.test(text)) return true;
  return false;
}

export const SPORTS_BET_STEPS = [
  {
    id: "open-sports",
    label: "打开体育或滚球",
    detail: "在授权浏览器里随机点顶部「体育」或「滚球」，停在对应盘口列表。若弹出「专属回归礼」等活动遮罩，先点关闭。不点「存款」，不点「立即刷新」，不点「领取」。",
  },
  {
    id: "pick-odds",
    label: "点击可投注盘口",
    detail: `在当前 tab 下随机点一个还能投的盘口，不固定第一场。人工样例是${SPORTS_BET_SAMPLE.league}，${SPORTS_BET_SAMPLE.match}，${SPORTS_BET_SAMPLE.pick} ${SPORTS_BET_SAMPLE.oddsShown}。`,
  },
  {
    id: "enter-stake",
    label: "输入投注金额",
    detail: `右侧金额为空时先输入 ${SPORTS_BET_SAMPLE.typedStake}。金额空着时不会出现「更新投注金额」。如果这时按钮是「接受赔率变化」，先点它，再输入金额。`,
  },
  {
    id: "raise-minimum",
    label: "点击更新投注金额",
    detail: `金额低于最低额时，右侧出现最低投注金额，按钮变成「更新投注金额」。点它。这次提示是「${SPORTS_BET_SAMPLE.minimumNotice}」，点完金额变成 ${SPORTS_BET_SAMPLE.placedStake}，按钮变回「投注」，预计返还 ${SPORTS_BET_SAMPLE.expectedReturn}。`,
  },
  {
    id: "place",
    label: "点击投注",
    detail: `点右侧「投注」。如果注单出现「赔率已变化」，按钮会变成「接受赔率变化」，先点它，换成新赔率后再继续点「投注」。这次出现「投注成功」，注单号 ${SPORTS_BET_SAMPLE.ticketNo}，状态${SPORTS_BET_SAMPLE.status}。`,
  },
  {
    id: "done",
    label: "点击完成",
    detail: "点成功面板上的「完成」。面板关掉，注单还留着这场，金额被清空。",
  },
  {
    id: "my-bets",
    label: "打开我的注单核对",
    detail: `点顶部「我的注单」，停在「${SPORTS_BET_SAMPLE.myBetsTab}」。同一注单号、金额 ${SPORTS_BET_SAMPLE.placedStake}、预计返还 ${SPORTS_BET_SAMPLE.expectedReturn} 要对上。旁边会看到「${SPORTS_BET_SAMPLE.cashoutShown}」，不点。`,
  },
] as const;

export type SportsBetStepId = (typeof SPORTS_BET_STEPS)[number]["id"];

const BLOCKED_CONTROL = /存款|提款|提现|充值|立即刷新|提前结算|领取|支付/;

export function assertAllowedClick(label: string) {
  const text = label.replace(/\s+/g, "");
  if (!text) throw new Error("没有可点的文案");
  if (BLOCKED_CONTROL.test(text)) throw new Error(`这一步不会点「${label.trim()}」`);
  return text;
}

export function stakeButtonAction(label: string): "raise" | "place" | "accept" | "blocked" | "ignore" {
  const text = label.replace(/\s+/g, "");
  if (!text) return "ignore";
  if (BLOCKED_CONTROL.test(text)) return "blocked";
  if (text.includes("接受赔率变化")) return "accept";
  if (text.includes("更新投注金额")) return "raise";
  if (/^投注(预计返还|$)/.test(text)) return "place";
  return "ignore";
}

export function extractTicketNo(text: string) {
  const labeled = text.match(/注单号[:：\s]*(\d{8,})/);
  if (labeled) return labeled[1];
  const bare = text.match(/\b(\d{12,})\b/);
  return bare?.[1] || "";
}

export function extractLabeledAmount(text: string, label: string) {
  const pattern = new RegExp(`${label}[^0-9]{0,16}([0-9]+(?:[.,][0-9]+)?)`);
  return text.match(pattern)?.[1]?.replace(/,/g, "") || "";
}

export function myBetsHasTicket(text: string, ticketNo: string) {
  if (!ticketNo) return false;
  const compact = text.replace(/\s+/g, "");
  return compact.includes("未结算") && compact.includes(ticketNo);
}

export function stakeLooksEmpty(value: string) {
  const digits = value.replace(/[^\d.]/g, "");
  if (!digits) return true;
  const amount = Number(digits);
  return !Number.isFinite(amount) || amount <= 0;
}

export function nextSlipAction(input: { oddsChanged: boolean; stakeEmpty: boolean; button: "accept" | "raise" | "place" | "none" }) {
  if (input.oddsChanged || input.button === "accept") return "accept" as const;
  if (input.stakeEmpty) return "enter" as const;
  if (input.button === "raise") return "raise" as const;
  if (input.button === "place") return "place" as const;
  return "wait" as const;
}
