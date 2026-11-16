const TYPE_LABEL: Record<string, string> = {
  slots: "老虎机",
  fishing: "捕鱼",
  fish: "捕鱼",
  arcade: "街机",
  "live-baccarat": "真人百家乐",
  "electronic-baccarat": "电子百家乐",
  "live-casino": "真人",
  baccarat: "百家乐",
  bingo: "宾果",
  roulette: "轮盘",
  "table-games": "桌游",
  "crash-games": "崩盘",
  megaways: "Megaways",
  "football-spins": "足球轮盘",
  "betbus-original": "原创",
};

const NOT_A_TYPE = new Set(["all", "popular", "new", "provider"]);

export function gameCategoryLabel(slugs: string[], _menuNames: ReadonlyMap<string, string> = new Map()) {
  const types = slugs.filter((slug) => TYPE_LABEL[slug] && !NOT_A_TYPE.has(slug));
  if (types.length === 0) return "";
  return types.map((slug) => TYPE_LABEL[slug]).join("、");
}
