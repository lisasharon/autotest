import type { LaunchAttempt } from "@/lib/game-launch-state";
import { providerShelfPath, selectedLobbyPath } from "@/lib/selected-lobby-path";

export { categoryPageCountsAsCatalog, providerShelfPath, selectedLobbyPath } from "@/lib/selected-lobby-path";

export const BUILTIN_PARSER = {
  version: 0,
  label: "未经验证",
  cardSelector: "[data-game-card], a[href*='/game/']",
  errorText: "游戏打开失败",
  readySelector: "[data-game-ready='ok']",
};

export const GAME_CHECK_LIMITS = {
  maxGames: 2_000,
  defaultGames: 8,
  batchSize: 20,
  batchMs: 180_000,
  perGameMs: 60_000,
  recoverMs: 15_000,
  maxDurationMs: 180_000,
  catalogMs: 60_000,
  catalogSettleMs: 2500,
  maxCatalogPages: 40,
  maxCatalogDepth: 4,
  maxCatalogScrolls: 40,
  maxLoadMore: 40,
  catalogWalkMs: 30 * 60 * 1000,
  loadMoreSafetyCap: 2_000,
  catalogScrollGapMs: 400,
  stallLimit: 3,
  sandboxGapMs: 1000,
  grantTtlMs: 20 * 60 * 1000,
  loginHoldMs: 10 * 60 * 1000,
  maxRecorded: 2000,
  stabilityMs: 3_000,
} as const;

export function gameCheckStallLimitMs(launchTimeoutMs?: number) {
  const limits = gameCheckLimits();
  const raw = Number(launchTimeoutMs);
  const budget = Number.isFinite(raw) && raw >= 5_000 ? Math.min(120_000, Math.floor(raw)) : limits.perGameMs;
  return budget + limits.recoverMs + 20_000;
}

export function gameCheckLimits() {
  const number = (name: string, fallback: number) => {
    const raw = process.env[name];
    if (!raw) return fallback;
    const value = Number(raw);
    return Number.isFinite(value) && value > 0 ? value : fallback;
  };
  return {
    ...GAME_CHECK_LIMITS,
    maxGames: number("GAME_CHECK_MAX_GAMES", GAME_CHECK_LIMITS.maxGames),
    batchSize: number("GAME_CHECK_BATCH_SIZE", GAME_CHECK_LIMITS.batchSize),
    batchMs: number("GAME_CHECK_BATCH_MS", GAME_CHECK_LIMITS.batchMs),
    perGameMs: number("GAME_CHECK_PER_GAME_MS", GAME_CHECK_LIMITS.perGameMs),
    catalogMs: number("GAME_CHECK_CATALOG_MS", GAME_CHECK_LIMITS.catalogMs),
    maxCatalogPages: number("GAME_CHECK_MAX_CATALOG_PAGES", GAME_CHECK_LIMITS.maxCatalogPages),
    maxCatalogDepth: number("GAME_CHECK_MAX_CATALOG_DEPTH", GAME_CHECK_LIMITS.maxCatalogDepth),
    maxCatalogScrolls: number("GAME_CHECK_MAX_CATALOG_SCROLLS", GAME_CHECK_LIMITS.maxCatalogScrolls),
    maxLoadMore: number("GAME_CHECK_MAX_LOAD_MORE", GAME_CHECK_LIMITS.maxLoadMore),
    catalogWalkMs: number("GAME_CATALOG_WALK_MS", GAME_CHECK_LIMITS.catalogWalkMs),
    loadMoreSafetyCap: number("GAME_CATALOG_LOAD_MORE_CAP", GAME_CHECK_LIMITS.loadMoreSafetyCap),
    maxRecorded: number("GAME_CHECK_MAX_RECORDED", GAME_CHECK_LIMITS.maxRecorded),
    stallLimit: number("GAME_CHECK_CATALOG_STALLS", GAME_CHECK_LIMITS.stallLimit),
    stabilityMs: number("GAME_CHECK_STABILITY_MS", GAME_CHECK_LIMITS.stabilityMs),
  };
}

export type CatalogStatus = "OPEN" | "MAINTENANCE" | "CLOSED" | "UNKNOWN";

const OPEN = new Set(["已开启", "正常", "开启"]);
const MAINTENANCE = new Set(["维护中", "维护"]);
const CLOSED = new Set(["关闭", "已关闭", "停用", "不可用", "已下线"]);
const UNSAFE_PATH = /存款|提款|提现|充值|下注|投注|领取|资金|\/bet(?:\/|$)|\/wager(?:\/|$)|\/deposit(?:\/|$)|\/withdraw(?:\/|$)|\/cash(?:\/|$)|\/claim(?:\/|$)|\/bonus(?:\/|$)/i;

export const RECOGNITION_RULE = {
  version: 1,
  label: "识别规则 v1",
  confirmed: false,
};

export type RawGameCard = {
  gameKey: string;
  name: string;
  vendor: string;
  statusText: string;
  href: string;
  foundVia?: string;
  recognition?: string;
  context?: string;
};

export type SurfaceKind = "game" | "payment" | "nav" | "promo" | "unclassified";

export type SurfaceCard = RawGameCard & { kind: SurfaceKind };

export type GameCard = RawGameCard & { catalogStatus: CatalogStatus; gameCode?: string };

export type PatrolSelection = "vendor" | "one-vendor" | "selected";

export const SELECTED_RECHECK_LIMIT = 1;

export function uniqueGameIds(value: unknown) {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const item of value) {
    const id = String(item ?? "").trim().slice(0, 80);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
    if (ids.length >= GAME_CHECK_LIMITS.maxGames) break;
  }
  return ids;
}

export function parsePatrolOptions(input: unknown) {
  const body = input && typeof input === "object" ? input as { launchTimeoutSec?: unknown; recheckFailed?: unknown; skipPassed?: unknown; perVendor?: unknown; mode?: unknown; gameIds?: unknown; provider?: unknown } : {};
  const seconds = Number(body.launchTimeoutSec);
  const launchTimeoutMs = Number.isFinite(seconds) && seconds > 0 ? Math.min(120, Math.max(5, Math.floor(seconds))) * 1000 : undefined;
  const rawMode = body.mode;
  const mode: PatrolSelection | "invalid" = rawMode === "selected" ? "selected" : rawMode === "one-vendor" ? "one-vendor" : rawMode === "vendor" || rawMode == null || rawMode === "" ? "vendor" : "invalid";
  const rawVendor = Number(body.perVendor);
  const perVendor = mode === "selected" || mode === "invalid" || !Number.isFinite(rawVendor) || rawVendor <= 0 ? undefined : Math.min(100, Math.max(1, Math.floor(rawVendor)));
  const providerText = String(body.provider || "").trim();
  const provider = mode === "one-vendor" && /^[\w.-]{1,40}$/.test(providerText) ? providerText : "";
  return {
    launchTimeoutMs,
    recheckFailed: body.recheckFailed === true,
    skipPassed: body.skipPassed !== false,
    perVendor,
    provider,
    mode,
    gameIds: mode === "selected" ? uniqueGameIds(body.gameIds) : [],
  };
}

export function patrolRecheckKeys(items: Array<{ gameKey?: string; name?: string; checkStatus?: string }>, options: { recheckFailed: boolean; skipPassed: boolean }) {
  return items.flatMap((item) => {
    const again = (options.recheckFailed && item.checkStatus === "FAILED") || (!options.skipPassed && item.checkStatus === "PASSED");
    const key = item.gameKey || item.name || "";
    return again && key ? [key] : [];
  });
}

export function selectedGamePlan<T extends { gameId: string; gameCode?: string; name: string; providerCode: string; entryPath: string; foundInCategories?: string[]; status?: string; providerStatus?: string; maintenanceVisible?: boolean }>(games: T[], requestedIds: string[], startPath: string): { error: string; missing: string[] } | { plan: Array<ReturnType<typeof cardFromCatalogGame> & { catalogPath: string }> } {
  const ids = uniqueGameIds(requestedIds);
  if (ids.length === 0) return { error: "请至少选择一款游戏" as const, missing: [] as string[] };
  const byId = new Map<string, T>();
  for (const game of games) {
    const id = String(game.gameId || "").trim();
    if (id && !byId.has(id)) byId.set(id, game);
  }
  const missing = ids.filter((id) => !byId.has(id));
  if (missing.length > 0) return { error: `这些游戏不在当前目录里：${missing.join("、")}` as const, missing };
  const lobbyPath = selectedLobbyPath(startPath);
  const plan = ids.map((id) => {
    const game = byId.get(id)!;
    const card = cardFromCatalogGame(game);
    return { ...card, catalogPath: lobbyPath };
  });
  return { plan };
}

export function choosePatrolQueue<T>(input: {
  mode: PatrolSelection | "invalid";
  perVendor?: number;
  storedPlan: T[];
  allCards: T[];
  buildRandom: () => T[];
  error?: string;
}): { queue: T[]; usedRandom: boolean; limited: boolean; error?: string } {
  if (input.mode === "invalid") return { queue: [] as T[], usedRandom: false, limited: true, error: input.error || "抽查模式无法识别，已停止，没有改查整个目录或随机游戏" };
  if (input.mode === "selected") {
    if (input.storedPlan.length === 0) return { queue: [] as T[], usedRandom: false, limited: true, error: input.error || "指定游戏抽查没有可执行的计划，已停止，没有改查其他游戏" };
    return { queue: input.storedPlan, usedRandom: false, limited: true };
  }
  if (input.mode === "one-vendor") {
    if (input.storedPlan.length === 0) return { queue: [] as T[], usedRandom: false, limited: true, error: input.error || "指定厂商抽查没有可执行的计划，已停止，没有改查其他厂商" };
    return { queue: input.storedPlan, usedRandom: false, limited: true };
  }
  if (input.perVendor) {
    if (input.storedPlan.length > 0) return { queue: input.storedPlan, usedRandom: false, limited: true };
    return { queue: input.buildRandom(), usedRandom: true, limited: true };
  }
  return { queue: input.allCards, usedRandom: false, limited: false };
}

export function resolveStoredPatrolMode(patrol: { mode?: unknown; perVendor?: unknown; gameIds?: unknown; provider?: unknown } | undefined, samplePlan: unknown) {
  const mode = patrol?.mode;
  if (mode === "selected") return { mode: "selected" as const };
  if (mode === "one-vendor") return { mode: "one-vendor" as const };
  if (mode === "vendor") return { mode: "vendor" as const };
  if (mode !== undefined && mode !== null && mode !== "") return { mode: "invalid" as const, error: `抽查模式无法识别：${String(mode).slice(0, 40)}。已停止，没有改查整个目录或随机游戏` };
  const gameIds = Array.isArray(patrol?.gameIds) ? patrol.gameIds.filter((item) => String(item ?? "").trim()) : [];
  if (gameIds.length > 0) return { mode: "invalid" as const, error: "指定游戏抽查缺少模式标识，已停止，没有改查其他游戏" };
  const hasPlan = Array.isArray(samplePlan) && samplePlan.length > 0;
  const perVendor = Number(patrol?.perVendor);
  const historicalVendor = Number.isFinite(perVendor) && perVendor > 0;
  if (hasPlan && !historicalVendor) return { mode: "invalid" as const, error: "任务有抽查计划但没有模式标识，已停止，没有改查整个目录" };
  return { mode: "vendor" as const };
}

export function formatPlanIssues(issues: Array<{ index: number; reason: string }>) {
  return issues.map((issue) => `第 ${issue.index} 行：${issue.reason}`).join("；");
}

export function validateSelectedSamplePlan(value: unknown, catalogIds?: ReadonlySet<string>) {
  if (!Array.isArray(value) || value.length === 0) {
    return { ok: false as const, error: "指定游戏抽查缺少计划，已停止，没有改查其他游戏", issues: [{ index: 0, reason: "计划为空或不是列表" }] };
  }
  if (value.length > GAME_CHECK_LIMITS.maxRecorded) {
    return { ok: false as const, error: `指定游戏抽查计划超过 ${GAME_CHECK_LIMITS.maxRecorded} 款，已停止，没有执行其中一部分`, issues: [{ index: 0, reason: "计划过长" }] };
  }
  const issues: Array<{ index: number; reason: string }> = [];
  const seen = new Set<string>();
  const plan: Array<{ gameKey: string }> = [];
  value.forEach((item, index) => {
    const line = index + 1;
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      issues.push({ index: line, reason: "不是游戏记录" });
      return;
    }
    const raw = (item as { gameKey?: unknown }).gameKey;
    if (typeof raw !== "string" && typeof raw !== "number") {
      issues.push({ index: line, reason: "缺少 gameKey" });
      return;
    }
    const gameKey = String(raw).trim();
    if (!gameKey || gameKey.length > 80) {
      issues.push({ index: line, reason: "gameKey 为空或超过 80 个字符" });
      return;
    }
    if (seen.has(gameKey)) {
      issues.push({ index: line, reason: `gameKey 重复：${gameKey}` });
      return;
    }
    if (catalogIds && !catalogIds.has(gameKey)) {
      issues.push({ index: line, reason: `gameKey ${gameKey} 不在当前目录里` });
      return;
    }
    seen.add(gameKey);
    plan.push({ gameKey });
  });
  if (issues.length > 0) return { ok: false as const, error: `指定游戏抽查计划无效，已停止，没有执行其余游戏。${formatPlanIssues(issues)}`, issues };
  return { ok: true as const, plan };
}

export function orderSelectedQueue<T>(queue: T[], keyOf: (item: T) => string, alreadyAttempted: ReadonlySet<string>) {
  const first: T[] = [];
  const again: T[] = [];
  for (const item of queue) {
    if (alreadyAttempted.has(keyOf(item))) again.push(item);
    else first.push(item);
  }
  return [...first, ...again];
}

export function selectedLaunchAllowance(input: { attempts: number; recheck: boolean; recheckLimit?: number }) {
  const limit = input.recheckLimit ?? SELECTED_RECHECK_LIMIT;
  if (input.attempts <= 0) return "first" as const;
  if (!input.recheck) return "done" as const;
  if (input.attempts >= 1 + limit) return "budget" as const;
  return "recheck" as const;
}

function shuffleCards<T>(cards: T[], random: () => number) {
  const copy = [...cards];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(random() * (index + 1));
    const current = copy[index];
    copy[index] = copy[swap];
    copy[swap] = current;
  }
  return copy;
}

export function sampleCardsPerVendor<T extends { vendor: string }>(cards: T[], perVendor: number, random: () => number = Math.random, seen?: (card: T) => boolean, checkedAt?: (card: T) => number) {
  const count = Math.max(1, Math.min(100, Math.floor(perVendor)));
  const groups = new Map<string, T[]>();
  for (const card of cards) {
    const vendor = card.vendor.trim() || "未标注厂商";
    const list = groups.get(vendor) || [];
    list.push(card);
    groups.set(vendor, list);
  }
  const selected: T[] = [];
  for (const list of groups.values()) {
    const fresh = seen ? list.filter((card) => !seen(card)) : list;
    const checked = seen ? list.filter((card) => seen(card)) : [];
    const reused = checkedAt ? [...checked].sort((left, right) => checkedAt(left) - checkedAt(right)) : shuffleCards(checked, random);
    const ordered = [...shuffleCards(fresh, random), ...reused];
    selected.push(...ordered.slice(0, Math.min(count, ordered.length)));
  }
  return selected;
}

export function vendorCatalogCount<T extends { providerCode: string }>(games: T[], provider: string) {
  const code = provider.trim();
  if (!code) return 0;
  return games.filter((game) => game.providerCode === code).length;
}

export function vendorSamplePlan<T extends { gameId: string; gameCode?: string; name: string; providerCode: string; entryPath: string; foundInCategories?: string[]; status?: string; providerStatus?: string; maintenanceVisible?: boolean }>(games: T[], startPath: string, perVendor: number, seenKeys: ReadonlySet<string> = new Set(), random: () => number = Math.random, checkedAt?: (gameKey: string) => number) {
  const byId = new Map<string, GameCard>();
  for (const game of games) {
    const card = cardFromCatalogGame(game);
    if (!card.gameKey || byId.has(card.gameKey) || !canLaunchGame(card.catalogStatus)) continue;
    byId.set(card.gameKey, card);
  }
  return sampleCardsPerVendor([...byId.values()], perVendor, random, (card) => seenKeys.has(card.gameKey), checkedAt ? (card) => checkedAt(card.gameKey) : undefined).map((card) => {
    const shelf = providerShelfPath(card.vendor, startPath);
    return { ...card, catalogPath: shelf && shelf !== startPath ? shelf : startPath };
  });
}

export function oneVendorSamplePlan<T extends { gameId: string; gameCode?: string; name: string; providerCode: string; entryPath: string; foundInCategories?: string[]; status?: string; providerStatus?: string; maintenanceVisible?: boolean }>(games: T[], startPath: string, provider: string, count: number, seenKeys: ReadonlySet<string> = new Set(), random: () => number = Math.random, checkedAt?: (gameKey: string) => number): { plan: ReturnType<typeof vendorSamplePlan<T>> } | { error: string } {
  const code = provider.trim();
  if (!/^[\w.-]{1,40}$/.test(code)) return { error: "请选择厂商" };
  const matched = games.filter((game) => game.providerCode === code);
  if (matched.length === 0) return { error: `当前目录里没有厂商 ${code}` };
  const plan = vendorSamplePlan(matched, startPath, count, seenKeys, random, checkedAt);
  if (plan.length === 0) return { error: `厂商 ${code} 没有可打开的游戏` };
  return { plan };
}

export function clampGameCount(value: unknown) {
  const parsed = Number(value);
  const ceiling = gameCheckLimits().maxGames;
  if (!Number.isFinite(parsed)) return Math.min(ceiling, GAME_CHECK_LIMITS.defaultGames);
  return Math.min(ceiling, Math.max(1, Math.floor(parsed)));
}

export function classifyCatalogStatus(raw: string): CatalogStatus {
  const text = raw.trim();
  if (OPEN.has(text)) return "OPEN";
  if (MAINTENANCE.has(text)) return "MAINTENANCE";
  if (CLOSED.has(text)) return "CLOSED";
  return "UNKNOWN";
}

export function cardFromCatalogGame(game: { gameId: string; gameCode?: string; name: string; providerCode: string; entryPath: string; foundInCategories?: string[]; status?: string; providerStatus?: string; maintenanceVisible?: boolean }): GameCard {
  const status = listedCatalogStatus(game);
  const gameCode = clean(game.gameCode || "", 80);
  return {
    gameKey: game.gameId,
    name: game.name,
    vendor: game.providerCode,
    ...(gameCode ? { gameCode } : {}),
    statusText: status.statusText,
    href: game.entryPath,
    foundVia: "接口清单",
    recognition: `出现在 ${(game.foundInCategories || []).join("、") || "未分类"}。status=${game.status || "空"}，provider_status=${game.providerStatus || "空"}。`,
    catalogStatus: status.catalogStatus,
  };
}

export function listedCatalogStatus(game: { maintenanceVisible?: boolean; status?: string }): { catalogStatus: CatalogStatus; statusText: string } {
  if (game.maintenanceVisible) return { catalogStatus: "MAINTENANCE", statusText: "维护中" };
  const text = String(game.status || "");
  if (/维护中|维护/.test(text)) return { catalogStatus: "MAINTENANCE", statusText: "维护中" };
  if (/关闭|停用|不可用|已下线/.test(text)) return { catalogStatus: "CLOSED", statusText: "已关闭" };
  return { catalogStatus: "OPEN", statusText: "已开启" };
}

export function interpretCards(raw: RawGameCard[]): GameCard[] {
  return interpretRecordedCards(raw).cards;
}

export function interpretRecordedCards(raw: RawGameCard[]): { cards: GameCard[]; truncated: boolean } {
  const seen = new Set<string>();
  const cards: GameCard[] = [];
  let truncated = false;
  const limit = gameCheckLimits().maxRecorded;
  for (const item of raw) {
    const name = clean(item.name, 80);
    const gameKey = clean(item.gameKey, 80);
    if (!name && !gameKey) continue;
    const href = clean(item.href, 300);
    const judged = classifySurfaceCard({ ...item, name, gameKey, href });
    if (judged.kind !== "game") continue;
    const identity = gameKey ? `id:${gameKey}` : href ? `href:${href.split("?")[0]}` : `name:${name}`;
    if (seen.has(identity)) continue;
    if (cards.length >= limit) {
      truncated = true;
      break;
    }
    seen.add(identity);
    cards.push({
      gameKey,
      name: name || gameKey,
      vendor: clean(item.vendor, 80),
      statusText: clean(item.statusText, 40),
      href,
      foundVia: item.foundVia === "页面链接" ? "页面链接" : "页面卡片",
      recognition: judged.evidence,
      context: clean(item.context || "", 80),
      catalogStatus: classifyCatalogStatus(item.statusText || ""),
    });
  }
  return { cards, truncated };
}

export function canLaunchGame(status: CatalogStatus, _confirmedUnknown = false) {
  return status === "OPEN" || status === "UNKNOWN";
}

export function vendorRuleCovers(ruleVendor: string, cardVendor: string) {
  const left = ruleVendor.trim().toLowerCase();
  const right = cardVendor.trim().toLowerCase();
  if (!left && !right) return true;
  return Boolean(left) && left === right;
}

const MONEY_LABEL = /存款|提款|提现|充值|下注|投注|领取/;

/** utm_* 是投放来源，gclid 是 Google 点击标识，fbclid 是 Facebook 点击标识，_ga 是 Analytics 客户端标识。它们不区分目录页。page、category 等业务参数保留。 */
function isCatalogTrackingParam(name: string) {
  const key = name.toLowerCase();
  return key.startsWith("utm_") || key === "gclid" || key === "fbclid" || key === "_ga";
}

/** 路径加查询一起比较。第二参是解析基准，可以是源站，也可以是当前页完整地址。参数按键排序。hash 不参与比较。尾部斜杠保留，不与无斜杠地址合并。 */
export function catalogPageKey(raw: string, base = "http://local") {
  let url: URL;
  try {
    url = new URL(raw, base);
  } catch {
    return raw.split("#")[0];
  }
  const entries = [...url.searchParams.entries()].filter(([key]) => !isCatalogTrackingParam(key));
  entries.sort((left, right) => left[0] === right[0] ? left[1].localeCompare(right[1]) : left[0].localeCompare(right[0]));
  const params = new URLSearchParams();
  for (const [key, value] of entries) params.append(key, value);
  const search = params.toString();
  return search ? `${url.pathname}?${search}` : url.pathname || "/";
}

function resolutionBase(currentPath: string, origin: string) {
  try {
    return new URL(currentPath, origin).toString();
  } catch {
    return origin;
  }
}

export function selectCatalogLinks(origin: string, anchors: Array<{ text?: string; href?: string }>, currentPath: string) {
  const links: Array<{ path: string; kind: "category" | "page" | "more"; text: string }> = [];
  const skipped: Array<{ path: string; reason: string }> = [];
  const seen = new Set<string>();
  const base = resolutionBase(currentPath, origin);
  for (const item of anchors) {
    const text = String(item.text || "").replace(/\s+/g, " ").trim();
    const decision = decideHref(origin, String(item.href || ""), base);
    if (decision.kind === "unsafe" || MONEY_LABEL.test(text)) {
      const path = decision.kind === "same" ? `${decision.url.pathname}${decision.url.search}` : String(item.href || "").split("?")[0].slice(0, 80);
      if (path) skipped.push({ path, reason: "资金或活动入口，未进入" });
      continue;
    }
    if (decision.kind !== "same") continue;
    const path = catalogPageKey(`${decision.url.pathname}${decision.url.search}`, base);
    const here = catalogPageKey(currentPath, base);
    if (!path || path === here || seen.has(path)) continue;
    const kind = catalogLinkKind(text, path);
    if (!kind) continue;
    seen.add(path);
    links.push({ path, kind, text: text.slice(0, 40) });
  }
  return { links, skipped: skipped.filter((item) => item.path).slice(0, 8) };
}

function catalogLinkKind(text: string, path: string): "category" | "page" | "more" | "" {
  if (MONEY_LABEL.test(text)) return "";
  if (/查看全部/.test(text)) return "category";
  if (/加载更多|查看更多/.test(text)) return "more";
  if (/下一页/.test(text) || /^第?\d+页?$/.test(text)) return "page";
  if (/\/category\//.test(path) && text.length > 0 && text.length <= 24) return "category";
  return "";
}

export function catalogCoverage(input: { start: string; categoryPages: number; unscanned: number }) {
  const start = input.start || "/";
  const extra = input.categoryPages > 0 ? ` 和 ${input.categoryPages} 个分类页` : "";
  const rest = input.unscanned > 0 ? `，仍有 ${input.unscanned} 页未扫描，未遍历完` : "";
  return `已扫描 ${start}${extra}${rest}。没有宣称覆盖整个站点。`;
}

export function parseCatalogProgress(text: string) {
  const match = text.replace(/\s+/g, " ").match(/已显示\s*(\d+)\s*\/\s*(\d+)/);
  if (!match) return { shown: null as number | null, total: null as number | null };
  const shown = Number(match[1]);
  const total = Number(match[2]);
  if (!Number.isFinite(shown) || !Number.isFinite(total) || total < 1) return { shown: null, total: null };
  return { shown, total };
}

export function catalogAdvance(input: { grew: boolean; stalls: number; shown: number | null; total: number | null; stallLimit: number }) {
  const stallLimit = Math.max(1, input.stallLimit);
  const reconciled = input.total != null && input.shown != null && input.shown >= input.total;
  if (reconciled) return { done: true, complete: true, stalls: 0, reason: "已与页面总数对账" };
  const stalls = input.grew ? 0 : input.stalls + 1;
  if (stalls >= stallLimit) {
    const reason = input.total != null
      ? `连续 ${stalls} 次数量不再增长，页面总数 ${input.total} 尚未对上，未遍历完`
      : `连续 ${stalls} 次数量不再增长，页面总数未知，未对账`;
    return { done: true, complete: false, stalls, reason };
  }
  return { done: false, complete: false, stalls, reason: "" };
}

export function formatCatalogAmount(input: { collected: number; shown: number | null; total: number | null; capped: boolean }) {
  const collected = Math.max(0, input.collected);
  const seen = input.shown == null ? collected : Math.max(collected, input.shown);
  const ceiling = input.capped ? "触顶，未遍历完。" : "";
  if (input.total != null && input.total > 0) {
    const partial = seen < input.total || input.capped;
    return partial ? `已采集 ${seen}/${input.total}，未采集完，不能当成完整目录。${ceiling}` : `已采集 ${seen}/${input.total}。`;
  }
  return `已采集 ${collected}/总数未知，不能当成完整目录。${ceiling}`;
}

export function statusBasis(statusText: string, status: CatalogStatus) {
  const text = statusText.trim();
  if (status === "OPEN") return `页面文字「${text || "已开启"}」`;
  if (status === "MAINTENANCE") return `页面文字「${text || "维护中"}」`;
  if (status === "CLOSED") return `页面文字「${text || "关闭"}」`;
  if (!text || text === "未标注") return "页面没有维护中、关闭或不可用标记，列为待验证候选。未标注不会显示为已开启";
  return `页面文字「${text}」不是维护中或关闭，列为待验证候选。不会把它显示为已开启`;
}

export function skipReason(status: CatalogStatus) {
  if (status === "MAINTENANCE") return "页面状态为维护中，未启动";
  if (status === "CLOSED") return "页面状态为关闭，未启动";
  if (status === "UNKNOWN") return "待验证候选";
  return "";
}

export type HrefDecision =
  | { kind: "same"; url: URL }
  | { kind: "cross"; host: string }
  | { kind: "unsafe" }
  | { kind: "invalid" };

export function allowedGameHosts() {
  return (process.env.GAME_CHECK_ALLOWED_HOSTS || "").split(",").map((item) => item.trim().toLowerCase()).filter(Boolean);
}

export function isAllowedGameHost(host: string) {
  const value = host.trim().toLowerCase();
  const hostname = value.replace(/:\d+$/, "");
  return allowedGameHosts().some((item) => item === value || item === hostname);
}

export function decideHref(origin: string, href: string, base = origin): HrefDecision {
  const text = href.trim();
  if (!text || text.startsWith("javascript:") || text.startsWith("data:")) return { kind: "invalid" };
  let url: URL;
  try {
    url = new URL(text, base);
  } catch {
    return { kind: "invalid" };
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return { kind: "invalid" };
  if (url.origin !== origin) return { kind: "cross", host: url.host };
  if (UNSAFE_PATH.test(`${url.pathname}${url.search}`)) return { kind: "unsafe" };
  url.hash = "";
  return { kind: "same", url };
}

export function cardFromGameLink(origin: string, href: string, text: string): RawGameCard | null {
  const decision = decideHref(origin, href);
  if (decision.kind !== "same") return null;
  if (!/\/game\/[^/?#]+/.test(decision.url.pathname)) return null;
  const name = clean(decision.url.searchParams.get("gameName") || text, 80);
  const gameKey = clean(decision.url.searchParams.get("gameId") || decision.url.pathname.split("/").filter(Boolean).pop() || "", 80);
  if (!name && !gameKey) return null;
  const vendor = clean(decision.url.searchParams.get("providerCode") || "", 80);
  const blob = `${text} ${name}`;
  const statusText = /维护/.test(blob) ? "维护中" : /关闭|停用/.test(blob) ? "关闭" : "未标注";
  return { gameKey, name: name || gameKey, vendor, statusText, href: `${decision.url.pathname}${decision.url.search}`, foundVia: "页面链接" };
}

const NAV_LABEL = /^(首页|体育|滚球|娱乐场|优惠|菜单|登录|注册|存款|提款|提现|客服|更多|加载更多|查看更多|merobet 首页)$/i;
const PAYMENT_NAME = /^(visa|mastercard|master\s*card|spei|oxxo(?:\s*pay)?|7[\s-]*eleven)$/i;
const PAYMENT_CONTEXT = /支付|付款|存款方式|充值方式|银行|payment|cashier/i;
const PROMO_CONTEXT = /促销|横幅|广告|banner|优惠活动|体育入口|客服/i;

export function classifySurfaceCard(item: RawGameCard): { kind: SurfaceKind; evidence: string } {
  const name = clean(item.name, 80);
  const gameKey = clean(item.gameKey, 80);
  const vendor = clean(item.vendor, 80);
  const href = clean(item.href, 300).split("?")[0];
  const context = clean(item.context || "", 80);
  const gameHref = /\/game\/[^/?#]+/.test(href);
  const hasIdentity = Boolean(gameKey || vendor || gameHref);
  const blob = `${name} ${context}`;
  if (NAV_LABEL.test(name) || /^(体育|客服|广告)$/.test(name)) {
    return { kind: "nav", evidence: `「${name}」是导航、体育、客服或广告，不是游戏卡片。` };
  }
  if (PROMO_CONTEXT.test(blob) && !gameKey && !gameHref) {
    return { kind: "promo", evidence: `「${name || "无名称"}」位于促销、广告、体育或客服上下文，同一卡片没有游戏 ID 或游戏入口。` };
  }
  if ((PAYMENT_NAME.test(name) || PAYMENT_CONTEXT.test(context)) && !gameKey && !gameHref) {
    const why = PAYMENT_NAME.test(name)
      ? `名称「${name}」属于支付品牌，同一卡片没有游戏 ID、厂商或游戏入口。`
      : `所在区域含支付上下文，同一卡片没有游戏 ID 或游戏入口。`;
    return { kind: "payment", evidence: why };
  }
  if (name && hasIdentity) {
    const parts = [gameKey ? `游戏 ID「${gameKey}」` : "", vendor ? `厂商「${vendor}」` : "", gameHref ? `游戏入口 ${href}` : ""].filter(Boolean);
    return { kind: "game", evidence: `同一卡片中有名称「${name}」和${parts.join("、")}。` };
  }
  return { kind: "unclassified", evidence: `「${name || "无名称"}」只有图片、链接或重复外观，同一卡片没有游戏 ID、厂商或明确游戏入口。` };
}

export function unclassifiedCards(raw: RawGameCard[]) {
  const seen = new Set<string>();
  const cards: SurfaceCard[] = [];
  for (const item of raw) {
    const judged = classifySurfaceCard(item);
    if (judged.kind === "game") continue;
    const name = clean(item.name, 80);
    if (!name) continue;
    const key = `${judged.kind}|${name}|${clean(item.href, 300)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    cards.push({ ...item, name, kind: judged.kind, recognition: judged.evidence, foundVia: "未分类" });
    if (cards.length >= gameCheckLimits().maxRecorded) break;
  }
  return cards;
}

export function cardsFromVisible(items: RawGameCard[]) {
  return interpretCards(items.map((item) => ({ ...item, foundVia: "页面卡片" })));
}

export function catalogFailureReason(input: { pagePath: string; anchorCount: number; textLength: number }) {
  if (input.textLength < 20 && input.anchorCount === 0) {
    return `目录发现失败，未发现游戏入口。页面 ${input.pagePath} 未加载完成。`;
  }
  if (input.anchorCount === 0) {
    return `目录发现失败，未发现游戏入口。页面 ${input.pagePath} 没有渲染出链接，卡片可能还在滚动容器内，或授权页尚未显示。`;
  }
  return `目录发现失败，未发现游戏入口。页面 ${input.pagePath} 有 ${input.anchorCount} 个导航链接，但没有读到带图片的游戏卡片。`;
}

export function cardsFromPageLinks(origin: string, links: Array<{ href: string; text: string }>) {
  return interpretCards(links.flatMap((link) => {
    const card = cardFromGameLink(origin, link.href, link.text);
    return card ? [card] : [];
  }));
}

export type CheckEvidence = {
  kind: "evidence";
  reason: string;
  statusCode: number | null;
  failedRequests: Array<{ method: string; path: string; status: number }>;
  consoleErrors: string[];
  retried: boolean;
  stage?: string;
  note: string;
};

export function formatCheckEvidence(detail: CheckEvidence, limit = 500) {
  const basis = [
    detail.reason,
    detail.statusCode != null ? `状态码 ${detail.statusCode}` : "",
    detail.failedRequests.length ? `失败请求 ${detail.failedRequests.map((item) => `${item.method} ${item.path} ${item.status}`).join("、")}` : "",
    detail.consoleErrors.length ? `控制台错误 ${detail.consoleErrors.join("；")}` : "",
  ].filter(Boolean).join("。");
  if (basis.length >= limit) return basis.slice(0, limit);
  const prefix = detail.retried ? "已自动重试一次。" : "";
  const stage = detail.stage ? `失败阶段：${detail.stage}。` : "";
  const head = `${prefix}${stage}${basis}`;
  if (!detail.note || head.length >= limit) return head.slice(0, limit);
  return `${head}。${detail.note}`.slice(0, limit);
}

export function capWait(budgetMs: number, elapsedMs: number, requestedMs: number) {
  const left = budgetMs - Math.max(0, elapsedMs);
  if (left <= 0) return 0;
  return Math.min(Math.max(0, requestedMs), left);
}

export type LaunchObservation = {
  text: string;
  title: string;
  offOrigin: boolean;
  visibleSurface: boolean;
  meaningfulPaint: boolean;
  brokenMedia: boolean;
  flatPlaceholder: boolean;
};

const LAUNCH_ERROR = /游戏打开失败|无法打开|加载失败|打开失败|页面不存在|访问出错/;

/** 启动页上的 Loading / 加载中。加载失败文案不走这里。 */
export function stillLoadingExcerpt(text: string) {
  if (/加载失败|加载游戏时出错|无法打开|打开失败/.test(text)) return "";
  const match = text.match(/\bloading\.{1,3}|加载中|正在加载/i);
  return match ? match[0].slice(0, 40) : "";
}

/** 游戏 iframe 或游戏页上的加载失败文案。再试一次、返回大厅单独出现不算。 */
export const GAME_LOAD_FAILURE_SOURCE = "加载游戏时出错|请稍后再试或(?:试)?玩其他游戏";

export function gameLoadFailureExcerpt(text: string) {
  const match = text.match(new RegExp(GAME_LOAD_FAILURE_SOURCE));
  return match ? match[0].slice(0, 80) : "";
}

export function assessLaunchSignals(input: LaunchObservation) {
  if (input.offOrigin) return { verdict: "failed" as const, basis: "页面离开了已授权域名，本游戏已停止" };
  const visible = `${input.text} ${input.title}`;
  const loadFailure = gameLoadFailureExcerpt(visible);
  const explicit = Boolean(loadFailure) || LAUNCH_ERROR.test(visible);
  const loading = stillLoadingExcerpt(visible);
  const bodyReady = input.visibleSurface && input.meaningfulPaint && !input.flatPlaceholder && !input.brokenMedia && !explicit && !loading;
  if (bodyReady) return { verdict: "passed" as const, basis: "游戏主体已渲染：可见画面有实际内容，且不是空白、占位或损坏图标。地址、标题或外层容器不能单独算成功。" };
  if (loadFailure) return { verdict: "failed" as const, basis: "游戏画面显示加载失败" };
  if (explicit) return { verdict: "failed" as const, basis: "页面出现打开失败或错误提示，且没有游戏主体已就绪的证据" };
  if (loading) return { verdict: "pending" as const, basis: `画面仍显示${loading}，不能记为进入成功` };
  if (input.brokenMedia && (input.flatPlaceholder || !input.meaningfulPaint)) {
    return { verdict: "pending" as const, basis: "页面仍是空白或灰色占位，并看到损坏图片。期限前继续观察，不因单一颜色或选择器直接判失败。" };
  }
  if (input.visibleSurface || input.title || /游戏中/.test(input.text)) {
    return { verdict: "pending" as const, basis: "只看到地址、标题、外层容器或「游戏中」标签，还不能确认游戏主体" };
  }
  return { verdict: "pending" as const, basis: "还没有游戏主体已就绪的证据" };
}

export function judgeEntry(input: {
  text: string;
  title: string;
  gameName: string;
  hasFrame: boolean;
  entryPath: string;
  catalogPath?: string;
  requireCanvas?: boolean;
  requireTitle?: boolean;
  vision?: { blank: boolean; readable: boolean };
  launch?: { appeared: boolean; sized: boolean; loaded: boolean; bodyReady: boolean };
  requests: Array<{ method?: string; purpose?: string; path?: string; status?: number; resourceType?: string }>;
}) {
  const failedRequest = input.requests.find((item) => {
    const purpose = item.purpose || "";
    const type = item.resourceType || "";
    if (purpose === "static" || type === "script" || type === "stylesheet" || type === "image" || type === "font") return false;
    const status = Number(item.status || 0);
    const requestPath = (item.path || "").split("?")[0];
    const relevant = purpose === "navigation" || purpose === "api" || type === "document" || type === "xhr" || type === "fetch";
    return relevant && status >= 400 && requestPath !== "" && (requestPath === input.entryPath || input.entryPath.endsWith(requestPath) || requestPath.endsWith(input.entryPath));
  });
  if (/游戏打开失败/.test(input.text)) return { verdict: "failed" as const, basis: "页面显示「游戏打开失败」" };
  if (failedRequest) return { verdict: "failed" as const, basis: `启动请求失败：${failedRequest.method || "GET"} ${String(failedRequest.path || "").split("?")[0]} ${failedRequest.status}` };
  if (input.launch) {
    if (input.launch.appeared && input.launch.sized && input.launch.bodyReady) {
      return { verdict: "passed" as const, basis: "游戏画面已就绪：当前页游戏 iframe 尺寸正常，并且截图确认游戏主体已稳定显示。iframe 的 load 事件本身不算启动成功。" };
    }
    if (input.launch.appeared && input.launch.sized) {
      return { verdict: "review" as const, basis: "游戏入口已打开：当前页出现尺寸正常的游戏 iframe，但没有可靠的游戏主体初始化证据。" };
    }
    return { verdict: "review" as const, basis: "" };
  }
  const requireCanvas = input.requireCanvas !== false;
  const requireTitle = input.requireTitle !== false;
  const frameOk = !requireCanvas || input.hasFrame;
  const inTitle = input.title.includes(input.gameName);
  const named = Boolean(input.gameName) && (requireTitle ? inTitle : inTitle || input.text.includes(input.gameName));
  const leftCatalog = Boolean(input.catalogPath) && input.entryPath !== input.catalogPath;
  if (!(frameOk && named && leftCatalog)) return { verdict: "review" as const, basis: "" };
  if (!input.vision) return { verdict: "ready" as const, basis: `进入后页面显示「${input.gameName}」，并看到不小于 160×120 的游戏画面` };
  if (!input.vision.readable || input.vision.blank) {
    return { verdict: "review" as const, basis: "截图被判定为空白，不能记为进入成功" };
  }
  return { verdict: "passed" as const, basis: `进入后页面显示「${input.gameName}」，并看到不小于 160×120 的游戏画面` };
}

const SECRET_QUERY = /token|cookie|password|passwd|secret|auth|session|bearer|otp|authorization|balance|order|phone|email|account/i;

export type RequestPurpose = "navigation" | "api" | "static" | "other" | "cross";
export type RequestPhase = "页面加载" | "手动示教" | "启动游戏";
export type RequestGroup = "navigation" | "marketing" | "account" | "game" | "unknown";

export type ObservedRequest = {
  method: string;
  path: string;
  queryNames: string[];
  status: number;
  contentType: string;
  durationMs: number;
  pagePath: string;
  crossOrigin: boolean;
  review: string;
  resourceType: string;
  purpose: RequestPurpose;
  phase: RequestPhase;
  group: RequestGroup;
  groupLabel: string;
  groupNote: string;
  originClass: "OBSERVED";
  host: string;
  seenAt: string;
};

const STATIC_TYPE = new Set(["stylesheet", "script", "image", "font", "media", "manifest", "texttrack"]);
const API_TYPE = new Set(["xhr", "fetch", "eventsource", "websocket"]);
const STATIC_EXT = /\.(?:css|js|mjs|map|png|jpe?g|gif|webp|svg|ico|woff2?|ttf|otf|eot|mp4|webm)(?:$|\?)/i;

export function requestPurpose(input: { resourceType?: string; contentType?: string; path?: string; crossOrigin?: boolean; review?: string }): RequestPurpose {
  if (input.crossOrigin || input.review === "待管理员确认") return "cross";
  const type = (input.resourceType || "").toLowerCase();
  const content = (input.contentType || "").toLowerCase();
  const path = input.path || "";
  if (type === "document") return "navigation";
  if (API_TYPE.has(type)) return "api";
  if (STATIC_TYPE.has(type) || STATIC_EXT.test(path)) return "static";
  if (content.includes("text/html")) return "navigation";
  if (content.includes("json")) return "api";
  if (content.includes("javascript") || content.includes("text/css") || content.startsWith("image/") || content.startsWith("font/")) return "static";
  return "other";
}

const ACCOUNT_HINT = /(balance|wallet|deposit|withdraw|payment|payout|cashier|\/bank(?:\/|$)|kyc|profile|account|session|\/auth(?:\/|$))/i;
const MARKETING_HINT = /(banner|promo|recommend|campaign|advert)/i;

export function requestGroup(input: { purpose: RequestPurpose; path: string; phase?: RequestPhase }): { group: RequestGroup; groupLabel: string; groupNote: string } {
  const phase = input.phase || "页面加载";
  const path = input.path || "";
  if (ACCOUNT_HINT.test(path)) return { group: "account", groupLabel: "账户或资金", groupNote: "路径名称与账户、资金或支付相似，语义未确认。仅保留脱敏摘要，不保存请求体。" };
  if (MARKETING_HINT.test(path)) return { group: "marketing", groupLabel: "营销或推荐", groupNote: "路径名称与营销或推荐相似，语义未确认。" };
  if (input.purpose === "navigation") {
    if (phase === "页面加载") return { group: "navigation", groupLabel: "页面导航", groupNote: "页面加载阶段的文档导航，不是游戏启动请求。" };
    return { group: "game", groupLabel: "游戏目录或启动", groupNote: `${phase}阶段的文档导航。点击入口只表示已尝试，不能据此判定进入成功。` };
  }
  if (input.purpose === "static") return { group: "unknown", groupLabel: "静态资源", groupNote: "静态资源默认折叠。" };
  if (phase !== "页面加载" && input.purpose === "api") return { group: "game", groupLabel: "游戏目录或启动", groupNote: `${phase}阶段观察到的接口。未因路径相似断言语义，也未重放。` };
  return { group: "unknown", groupLabel: "未知请求", groupNote: "没有足够依据归入游戏启动。GET/HEAD 也不视为只读。" };
}

export function observationFromUrl(input: {
  origin: string;
  rawUrl: string;
  method: string;
  status: number;
  contentType: string;
  durationMs: number;
  pagePath: string;
  resourceType?: string;
  seenAt?: string;
  phase?: RequestPhase;
}): ObservedRequest | null {
  let url: URL;
  try {
    url = new URL(input.rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const crossOrigin = url.origin !== input.origin;
  const queryNames = [...url.searchParams.keys()]
    .map((name) => name.slice(0, 40))
    .filter((name) => name && !SECRET_QUERY.test(name))
    .slice(0, 8);
  const path = (crossOrigin ? url.host : url.pathname).slice(0, 180);
  const contentType = input.contentType.split(";")[0].trim().slice(0, 80);
  const resourceType = (input.resourceType || "").slice(0, 24);
  const review = crossOrigin ? "待管理员确认" : "";
  const phase = input.phase || "页面加载";
  const grouped = requestGroup({ purpose: requestPurpose({ resourceType, contentType, path, crossOrigin, review }), path, phase });
  return {
    method: input.method.slice(0, 12).toUpperCase(),
    path,
    queryNames,
    status: input.status,
    contentType,
    durationMs: Math.max(0, Math.round(input.durationMs)),
    pagePath: input.pagePath.slice(0, 180),
    crossOrigin,
    review,
    resourceType,
    purpose: requestPurpose({ resourceType, contentType, path, crossOrigin, review }),
    phase,
    group: grouped.group,
    groupLabel: grouped.groupLabel,
    groupNote: grouped.groupNote,
    originClass: "OBSERVED",
    host: crossOrigin ? url.host.slice(0, 180) : "同站",
    seenAt: (input.seenAt || "").slice(0, 40),
  };
}

export function pendingHostObservation(host: string, pagePath: string): ObservedRequest {
  return {
    method: "",
    path: host.slice(0, 180),
    queryNames: [],
    status: 0,
    contentType: "",
    durationMs: 0,
    pagePath: pagePath.slice(0, 180),
    crossOrigin: true,
    review: "待管理员确认",
    resourceType: "",
    purpose: "cross",
    phase: "页面加载",
    group: "unknown",
    groupLabel: "未知请求",
    groupNote: "跨域请求，语义未确认。",
    originClass: "OBSERVED",
    host: host.slice(0, 180),
    seenAt: "",
  };
}

export function countCards(cards: GameCard[]) {
  return {
    open: cards.filter((item) => item.catalogStatus === "OPEN").length,
    maintenance: cards.filter((item) => item.catalogStatus === "MAINTENANCE").length,
    closed: cards.filter((item) => item.catalogStatus === "CLOSED").length,
    unknown: cards.filter((item) => item.catalogStatus === "UNKNOWN").length,
    total: cards.length,
  };
}

const LAUNCH_QUERY_KEYS = new Set(["gameId", "gameName", "gameCode", "providerCode"]);

export type LaunchRouteRead = {
  onGameRoute: boolean;
  pathGameId: string | null;
  queryGameId: string | null;
  routeGameName: string | null;
  routeGameCode: string | null;
  routeProviderCode: string | null;
};

export function readLaunchRoute(raw: string): LaunchRouteRead {
  const empty: LaunchRouteRead = { onGameRoute: false, pathGameId: null, queryGameId: null, routeGameName: null, routeGameCode: null, routeProviderCode: null };
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return empty;
  }
  const onGameRoute = /\/game\/[^/?#]+/.test(url.pathname);
  const slug = url.pathname.split("/").filter(Boolean).pop() || "";
  const numeric = /^(\d+)/.exec(slug);
  const picked = { gameId: null as string | null, gameName: null as string | null, gameCode: null as string | null, providerCode: null as string | null };
  if (onGameRoute) {
    for (const [key, value] of url.searchParams) {
      if (!LAUNCH_QUERY_KEYS.has(key)) continue;
      const text = clean(value, 80);
      if (text) picked[key as keyof typeof picked] = text;
    }
  }
  return {
    onGameRoute,
    pathGameId: onGameRoute && numeric ? numeric[1] : null,
    queryGameId: picked.gameId,
    routeGameName: picked.gameName,
    routeGameCode: picked.gameCode,
    routeProviderCode: picked.providerCode,
  };
}

/** 只比较路径里的游戏 ID 和目录 gameId。查询参数 ID 不参与这个值。 */
export function pathIdConflict(catalogGameId: string, pathGameId: string | null): boolean | null {
  if (!pathGameId || !clean(catalogGameId, 80)) return null;
  return pathGameId !== clean(catalogGameId, 80);
}

/** 查询参数 gameId 与目录 gameId。参数不存在时是 null，不写进 idConflict。 */
export function queryIdConflict(catalogGameId: string, queryGameId: string | null): boolean | null {
  if (!queryGameId || !clean(catalogGameId, 80)) return null;
  return queryGameId !== clean(catalogGameId, 80);
}

export type IframeLoad = "SUCCESS" | "FAILED" | "TIMEOUT" | "UNKNOWN";

export function resolveIframeLoad(input: { observed: "SUCCESS" | "FAILED" | "UNKNOWN"; budgetEnded: boolean }): IframeLoad {
  if (input.observed === "SUCCESS" || input.observed === "FAILED") return input.observed;
  return input.budgetEnded ? "TIMEOUT" : "UNKNOWN";
}

export type IframeCycle = {
  host: string | null;
  path: string | null;
  load: "SUCCESS" | "FAILED" | "UNKNOWN";
  generation: number;
};

/** 同一 Frame 开始新文档时换代并把 load 放回 UNKNOWN。同一代只更新地址。 */
export function beginIframeDocument(
  note: IframeCycle | null,
  endpoint: { host: string | null; path: string | null },
  documentChanged: boolean,
): IframeCycle {
  if (!note || documentChanged) {
    return {
      host: endpoint.host,
      path: endpoint.path,
      load: "UNKNOWN",
      generation: note ? note.generation + 1 : 1,
    };
  }
  if (!endpoint.host && !endpoint.path) return note;
  return { ...note, host: endpoint.host, path: endpoint.path };
}

/** 只有这一代自己的文档 load 完成才能写成 SUCCESS。迟到的上一代 Promise 原样返回。 */
export function completeIframeDocument(
  note: IframeCycle,
  generation: number,
  endpoint: { host: string | null; path: string | null },
  documentReady: boolean,
): IframeCycle {
  if (note.generation !== generation || !documentReady || note.load === "FAILED") return note;
  const known = Boolean(endpoint.host || endpoint.path);
  return {
    ...note,
    host: known ? endpoint.host : note.host,
    path: known ? endpoint.path : note.path,
    load: "SUCCESS",
  };
}

/** 文档请求失败只记在当前这一代。上一代的失败事件不改新文档。 */
export function failIframeDocument(note: IframeCycle, generation: number): IframeCycle {
  if (note.generation !== generation) return note;
  return { ...note, load: "FAILED" };
}

export function iframeFailureApplies(seenUrl: string, failedUrl: string, retiredUrl = false) {
  if (!failedUrl) return false;
  if (retiredUrl && failedUrl !== seenUrl) return false;
  return true;
}

export function publishIframeLoads(
  notes: Array<{ host: string | null; path: string | null; load: "SUCCESS" | "FAILED" | "UNKNOWN" }>,
  budgetEnded: boolean,
): LaunchIframe[] {
  return notes.map((note) => ({
    host: note.host,
    path: note.path,
    load: resolveIframeLoad({ observed: note.load, budgetEnded }),
  }));
}

export function publicFrameUrl(raw: string) {
  if (!raw || raw === "about:blank") return raw || "";
  try {
    const url = new URL(raw, "http://local");
    const secret = /token|cookie|password|passwd|secret|auth|session|bearer|otp|authorization|balance/i.test(`${url.pathname}${url.search}`);
    const path = secret ? `${url.pathname.split("/").slice(0, 2).join("/")}/[已脱敏]` : url.pathname;
    return `${url.origin === "http://local" ? "" : url.origin}${path}`.slice(0, 180);
  } catch {
    return raw.split("?")[0].slice(0, 180);
  }
}

export function frameEndpoint(redacted: string): { host: string | null; path: string | null } {
  if (!redacted || redacted === "about:blank") return { host: null, path: null };
  if (redacted.startsWith("/")) return { host: null, path: redacted };
  try {
    const url = new URL(redacted);
    const path = redacted.startsWith(url.origin) ? redacted.slice(url.origin.length) || "/" : url.pathname;
    return { host: url.host || null, path: path || null };
  } catch {
    return { host: null, path: null };
  }
}

export type LaunchIframe = { host: string | null; path: string | null; load: IframeLoad };

export type LaunchMeta = {
  kind: "launch-meta";
  catalogGameCode: string | null;
  routeGameId: string | null;
  routeGameName: string | null;
  routeGameCode: string | null;
  routeProviderCode: string | null;
  queryGameId: string | null;
  idConflict: boolean | null;
  queryIdConflict: boolean | null;
  iframeCount: number;
  iframes: LaunchIframe[];
  launch?: LaunchAttempt;
};

export function buildLaunchMeta(input: {
  catalogGameId: string;
  catalogGameCode?: string | null;
  pathGameId: string | null;
  queryGameId: string | null;
  routeGameName: string | null;
  routeGameCode: string | null;
  routeProviderCode: string | null;
  iframes: LaunchIframe[];
  launch?: LaunchAttempt | null;
}): LaunchMeta {
  const iframes = input.iframes.slice(0, 6);
  const meta: LaunchMeta = {
    kind: "launch-meta",
    catalogGameCode: clean(input.catalogGameCode || "", 80) || null,
    routeGameId: input.pathGameId,
    routeGameName: input.routeGameName,
    routeGameCode: input.routeGameCode,
    routeProviderCode: input.routeProviderCode,
    queryGameId: input.queryGameId,
    idConflict: pathIdConflict(input.catalogGameId, input.pathGameId),
    queryIdConflict: queryIdConflict(input.catalogGameId, input.queryGameId),
    iframeCount: iframes.length,
    iframes,
  };
  if (input.launch) meta.launch = input.launch;
  return meta;
}

export function appendLaunchMeta(notes: unknown[], meta: LaunchMeta | null): unknown[] {
  if (!meta) return notes;
  if (notes.some((note) => note && typeof note === "object" && (note as { kind?: string }).kind === "launch-meta")) return notes;
  return [...notes, meta];
}

export function isAuxiliaryNetworkNote(kind: string | undefined) {
  return kind === "surface" || kind === "evidence" || kind === "launch-meta";
}

export function visibleStoredRequests(network: unknown): Array<{ method: string; path: string; status: number; durationMs: number }> {
  if (!Array.isArray(network)) return [];
  return network.flatMap((note) => {
    if (!note || typeof note !== "object") return [];
    const row = note as { kind?: string; method?: string; path?: string; status?: number; durationMs?: number };
    if (isAuxiliaryNetworkNote(row.kind) || !row.path) return [];
    return [{ method: String(row.method || ""), path: String(row.path).slice(0, 180), status: Number(row.status || 0), durationMs: Number(row.durationMs || 0) }];
  });
}

function clean(value: string, max: number) {
  return (value || "").replace(/\s+/g, " ").trim().slice(0, max);
}
