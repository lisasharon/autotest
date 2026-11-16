export const SLOT_BET_SAMPLE = {
  when: "2026-11-15",
  providerCode: "SG",
  providerName: "SpinomenalGame",
  category: "老虎机",
  card: "1 REEL AZTEC SPELL",
  game: "1 Reel - Aztec Spell",
  gameCode: "Tower_1ReelAztecSpell",
  path: "/casino/game/2347518-1-reel-aztec-spell",
  defaultBet: "$20",
  targetBet: "$2",
  jackpotAtDefault: "$10,000",
  jackpotAtTarget: "$1,000",
  balanceBefore: "$5,126.1",
  balanceAfter: "$5,120.1",
  stakeEach: "$2",
  spinCount: 3,
  bank: "$0",
  tickets: ["3017271", "3017272", "3017273"],
  symbols: ["金色神像", "蛇", "绿色面具"],
} as const;

export const SLOT_BET_STEPS = [
  {
    id: "open-game",
    label: "打开老虎机第一款",
    detail: `在授权浏览器的娱乐场里，点「${SLOT_BET_SAMPLE.category}」下面的第一款。这次是 ${SLOT_BET_SAMPLE.card}，进入 ${SLOT_BET_SAMPLE.game}，厂商 ${SLOT_BET_SAMPLE.providerName}（${SLOT_BET_SAMPLE.providerCode}），地址 ${SLOT_BET_SAMPLE.path}。不点「存款」「支付」「立即刷新」。`,
  },
  {
    id: "start",
    label: "点击 START",
    detail: "加载完成后点绿色 START。画面出来后能看到 JACKPOT、赔付表、BANK、COLLECT，以及右侧的大圆形旋转按钮。",
  },
  {
    id: "open-bet",
    label: "打开下注框",
    detail: `点右下角 BET 金额上面的硬币图标。直接点「BET: ${SLOT_BET_SAMPLE.defaultBet}」这行字打不开。打开后中间是减号、金额、加号，下面是 CONFIRM 和 CANCEL。`,
  },
  {
    id: "set-stake",
    label: "把金额减到 2",
    detail: `连续点减号，直到金额变成 ${SLOT_BET_SAMPLE.targetBet}。这次默认是 ${SLOT_BET_SAMPLE.defaultBet}，先一次减到 $16，靠近低档后一次减 $2，停在 ${SLOT_BET_SAMPLE.targetBet}。奖池从 ${SLOT_BET_SAMPLE.jackpotAtDefault} 变成 ${SLOT_BET_SAMPLE.jackpotAtTarget}。不点加号，不点 CANCEL。`,
  },
  {
    id: "confirm",
    label: "点击 CONFIRM",
    detail: `点 CONFIRM。下注框关掉，右下角变成 BET: ${SLOT_BET_SAMPLE.targetBet}。这时余额还没扣，这次仍是 ${SLOT_BET_SAMPLE.balanceBefore}，BANK 是 ${SLOT_BET_SAMPLE.bank}。`,
  },
  {
    id: "spin",
    label: "点击旋转",
    detail: `点右侧大圆形旋转按钮，不点旁边的齿轮和硬币。转轮停下后，余额按 ${SLOT_BET_SAMPLE.stakeEach} 减少。这次第一次停在${SLOT_BET_SAMPLE.symbols[0]}，单号 ${SLOT_BET_SAMPLE.tickets[0]}，余额变成 $5,124.1。`,
  },
  {
    id: "check-balance",
    label: "再转两次并核对余额",
    detail: `再分开点两次旋转。第二次停在${SLOT_BET_SAMPLE.symbols[1]}，单号 ${SLOT_BET_SAMPLE.tickets[1]}，余额 $5,122.1。第三次停在${SLOT_BET_SAMPLE.symbols[2]}，单号 ${SLOT_BET_SAMPLE.tickets[2]}，余额 ${SLOT_BET_SAMPLE.balanceAfter}。每次少 ${SLOT_BET_SAMPLE.stakeEach}。${SLOT_BET_SAMPLE.balanceBefore} 减去 ${SLOT_BET_SAMPLE.spinCount} 次 ${SLOT_BET_SAMPLE.stakeEach} 等于 ${SLOT_BET_SAMPLE.balanceAfter}。BANK 一直是 ${SLOT_BET_SAMPLE.bank}。`,
  },
] as const;

export type SlotBetStepId = (typeof SLOT_BET_STEPS)[number]["id"];

export const GAME_BET_CATEGORIES = [
  { id: "slots", label: "老虎机" },
] as const;

export const GAME_BET_VENDORS = [
  { code: "BG", name: "Booming Games" },
  { code: "BGaming", name: "BGaming" },
  { code: "BTG", name: "BigTimeGaming" },
  { code: "CQ9", name: "CQ9" },
  { code: "ENE", name: "ExtendedNetEnt" },
  { code: "EVO", name: "Evolution" },
  { code: "MB", name: "MeroBet" },
  { code: "NE", name: "NetEnt" },
  { code: "NLC", name: "NolimitCity" },
  { code: "OAFC", name: "OAFaChai" },
  { code: "OAHSD", name: "OAHacksaw" },
  { code: "OAJDB", name: "OAJDB" },
  { code: "PG", name: "PGSoft" },
  { code: "PP", name: "PragmaticPlay" },
  { code: "RT", name: "RedTiger" },
  { code: "SG", name: "SpinomenalGame" },
  { code: "TADA", name: "TADA" },
  { code: "XMTY", name: "XMTY" },
] as const;

export type GameBetCategoryId = (typeof GAME_BET_CATEGORIES)[number]["id"];
export type GameBetVendorCode = (typeof GAME_BET_VENDORS)[number]["code"];

const PLAYBOOKS = [
  { categoryId: "slots" as const, vendorCode: "SG" as const, sample: SLOT_BET_SAMPLE, steps: SLOT_BET_STEPS },
];

export function findGameBetPlaybook(categoryId: string, vendorCode: string) {
  return PLAYBOOKS.find((item) => item.categoryId === categoryId && item.vendorCode === vendorCode) || null;
}

export function gameBetCategoryLabel(categoryId: string) {
  return GAME_BET_CATEGORIES.find((item) => item.id === categoryId)?.label || categoryId;
}

export function gameBetVendorLabel(vendorCode: string) {
  const vendor = GAME_BET_VENDORS.find((item) => item.code === vendorCode);
  if (!vendor) return vendorCode;
  return vendor.name === vendor.code ? vendor.code : `${vendor.code} · ${vendor.name}`;
}

const BLOCKED_CONTROL = /存款|提款|提现|充值|立即刷新|支付|CANCEL|COLLECT/;

export function assertSlotClick(label: string) {
  const text = label.replace(/\s+/g, "");
  if (!text) throw new Error("没有可点的文案");
  if (BLOCKED_CONTROL.test(text)) throw new Error(`这一步不会点「${label.trim()}」`);
  return text;
}
