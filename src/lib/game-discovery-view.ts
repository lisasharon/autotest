import { canLaunchGame, isAuxiliaryNetworkNote, requestGroup, statusBasis, type CatalogStatus, type RequestPhase, type RequestPurpose } from "@/lib/game-catalog";
import { LAUNCH_STAGES, type LaunchStage } from "@/lib/game-launch-state";
import { formatTime } from "@/lib/labels";

export const PAGE_SIZES = [10, 20, 50] as const;
const STATUSES = ["", "OPEN", "MAINTENANCE", "CLOSED", "UNKNOWN"] as const;
const PURPOSES = ["", "navigation", "api", "static", "other", "cross"] as const;
const ORIGINS = ["", "OBSERVED", "INFERRED", "APPROVED"] as const;

export type DiscoveryQuery = {
  page: number;
  pageSize: (typeof PAGE_SIZES)[number];
  q: string;
  status: (typeof STATUSES)[number];
  purpose: (typeof PURPOSES)[number];
  includeStatic: boolean;
  includeSensitive: boolean;
  includeMarketing: boolean;
  method: string;
  statusCode: string;
  host: string;
  path: string;
  originClass: (typeof ORIGINS)[number];
};

export type DiscoveryCommand = DiscoveryQuery & {
  section: "games" | "requests" | "results" | "unclassified";
  result: "" | "PASSED" | "NOT_PASSED" | "FAILED" | "LEFT" | "TIMEOUT" | "SKIPPED" | "NEEDS_HUMAN" | "UNCHECKED" | "CHECKING";
  format: "" | "tsv" | "json";
  scope: "filtered" | "all" | "selected";
  keys: string[];
  vendor: string;
};

export type DiscoveryGameRow = {
  id: string;
  name: string;
  gameKey: string;
  vendor: string;
  vendorName?: string;
  catalogStatus: CatalogStatus;
  statusText: string;
  statusBasis: string;
  foundVia: string;
  recognition: string;
  discoveredAt: string;
  checkResult: string;
  checkedAt: string;
  executable: boolean;
  confirmed: boolean;
};

export type DiscoveryRequestRow = {
  id: string;
  method: string;
  path: string;
  queryNames: string[];
  resourceType: string;
  purpose: RequestPurpose;
  purposeLabel: string;
  phase: RequestPhase;
  groupLabel: string;
  groupNote: string;
  status: number;
  contentType: string;
  durationMs: number;
  pagePath: string;
  host: string;
  firstSeen: string;
  lastSeen: string;
  originClass: "OBSERVED" | "INFERRED" | "APPROVED";
  originLabel: string;
  review: string;
  writeNote: string;
};

const PURPOSE_LABEL: Record<RequestPurpose, string> = {
  navigation: "页面导航",
  api: "API/XHR/Fetch",
  static: "静态资源",
  other: "其他请求",
  cross: "待管理员确认的跨域请求",
};

const ORIGIN_LABEL = {
  OBSERVED: "浏览器实际观察到",
  INFERRED: "静态代码推测",
  APPROVED: "管理员已批准只读",
} as const;

export function parseDiscoveryCommand(input: unknown): { command: DiscoveryCommand } | { error: string } {
  const body = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const section = body.section === "requests" ? "requests" : body.section === "results" ? "results" : body.section === "unclassified" ? "unclassified" : body.section === "games" ? "games" : "";
  if (!section) return { error: "请指定游戏清单或请求清单" };
  const format = body.format === "tsv" || body.format === "json" ? body.format : "";
  const scope = body.scope === "all" || body.scope === "selected" ? body.scope : "filtered";
  const pageSize = Number(body.pageSize ?? 10);
  if (!PAGE_SIZES.includes(pageSize as DiscoveryQuery["pageSize"])) return { error: "每页条数只能是 10、20 或 50" };
  const page = Math.max(1, Math.min(200, Math.floor(Number(body.page) || 1)));
  const status = STATUSES.includes(body.status as DiscoveryQuery["status"]) ? body.status as DiscoveryQuery["status"] : "";
  if (body.status && !status) return { error: "游戏状态筛选不合法" };
  const purpose = PURPOSES.includes(body.purpose as DiscoveryQuery["purpose"]) ? body.purpose as DiscoveryQuery["purpose"] : "";
  if (body.purpose && !purpose) return { error: "请求用途筛选不合法" };
  const originClass = ORIGINS.includes(body.originClass as DiscoveryQuery["originClass"]) ? body.originClass as DiscoveryQuery["originClass"] : "";
  if (body.originClass && !originClass) return { error: "请求来源筛选不合法" };
  const statusCode = String(body.statusCode || "").trim();
  if (statusCode && !/^\d{3}$/.test(statusCode)) return { error: "状态码筛选必须是三位数字" };
  const result = body.result === "PASSED" || body.result === "NOT_PASSED" || body.result === "FAILED" || body.result === "LEFT" || body.result === "TIMEOUT" || body.result === "SKIPPED" || body.result === "NEEDS_HUMAN" || body.result === "UNCHECKED" || body.result === "CHECKING" ? body.result : "";
  if (body.result && !result) return { error: "进入结果筛选不合法" };
  const rawQuery = String(body.q || "").trim().slice(0, 4000);
  const listedIds = gameIdList(rawQuery);
  if (listedIds && listedIds.length > GAME_ID_SEARCH_LIMIT) return { error: `一次最多搜索 ${GAME_ID_SEARCH_LIMIT} 个游戏 ID` };
  const keys = Array.isArray(body.keys) ? body.keys.map((item) => String(item).slice(0, 120)).filter(Boolean).slice(0, 100) : [];
  if (scope === "selected" && keys.length === 0) return { error: "没有选中的行" };
  return {
    command: {
      section,
      format,
      scope,
      keys,
      page,
      pageSize: pageSize as DiscoveryQuery["pageSize"],
      q: listedIds ? listedIds.join(" ") : rawQuery.slice(0, 80),
      status,
      purpose,
      includeStatic: body.includeStatic === true || body.includeStatic === "1",
      includeSensitive: body.includeSensitive === true || body.includeSensitive === "1",
      includeMarketing: body.includeMarketing === true || body.includeMarketing === "1",
      method: String(body.method || "").trim().toUpperCase().slice(0, 12),
      statusCode,
      host: String(body.host || "").trim().slice(0, 80),
      path: String(body.path || "").trim().slice(0, 120),
      originClass,
      result,
      vendor: String(body.vendor || "").trim().slice(0, 40),
    },
  };
}

export const GAME_ID_SEARCH_LIMIT = 100;

export function gameIdList(query: string) {
  const tokens = query.trim().split(/[\s,，;；、]+/).map((item) => item.trim()).filter(Boolean);
  if (tokens.length < 2 || !tokens.every((token) => /^\d{3,20}$/.test(token))) return null;
  return [...new Set(tokens)];
}

export type DiscoveryVendor = { code: string; name: string };

export function discoveryVendors(games: Array<{ vendor?: string; vendorName?: string }>): DiscoveryVendor[] {
  const names = new Map<string, string>();
  for (const game of games) {
    const code = String(game.vendor || "").trim();
    if (!code) continue;
    const name = String(game.vendorName || "").trim();
    if (!names.has(code) || (name && names.get(code) === code)) names.set(code, name || code);
  }
  return [...names.entries()]
    .map(([code, name]) => ({ code, name: name || code }))
    .sort((left, right) => left.name.localeCompare(right.name, "zh"));
}

export function gameRowId(game: { gameKey?: string; name?: string }) {
  return `${game.gameKey || ""}|${game.name || ""}`.slice(0, 120);
}

export type CatalogTotals = {
  discovered: number;
  open: number;
  maintenance: number;
  closed: number;
  unknown: number;
};

export function presentDiscovery(input: {
  games: unknown;
  requests: unknown;
  unclassified?: unknown;
  confirmedKeys?: string[];
  catalogTotals?: CatalogTotals | null;
  command: DiscoveryCommand;
}) {
  const confirmed = new Set(input.confirmedKeys || []);
  const games = normalizeGames(input.games, confirmed);
  const requests = normalizeRequests(input.requests);
  const unclassified = normalizeUnclassified(input.unclassified);
  const counted = discoverySummary(games, requests, unclassified.length);
  const totals = input.catalogTotals;
  const summary = totals && totals.discovered >= games.length
    ? { ...counted, discovered: totals.discovered, open: totals.open, maintenance: totals.maintenance, closed: totals.closed, unknown: totals.unknown }
    : counted;
  if (input.command.section === "unclassified") {
    const filtered = filterGames(unclassified, input.command);
    return { summary, total: filtered.length, items: filtered.slice((input.command.page - 1) * input.command.pageSize, input.command.page * input.command.pageSize), text: "" };
  }
  if (input.command.section === "games") {
    const filtered = filterGames(games, input.command);
    const chosen = pickScope(games, filtered, input.command);
    const text = input.command.format === "tsv" ? gamesToTsv(chosen) : input.command.format === "json" ? JSON.stringify(chosen) : "";
    const idSearch = Boolean(gameIdList(input.command.q));
    const items = input.command.format ? chosen : idSearch ? filtered : filtered.slice((input.command.page - 1) * input.command.pageSize, input.command.page * input.command.pageSize);
    return { summary, total: input.command.format ? chosen.length : filtered.length, items, text, vendors: discoveryVendors(games) };
  }
  const filtered = filterRequests(requests, input.command);
  const chosen = pickScope(requests, filtered, input.command);
  const text = input.command.format === "tsv" ? requestsToTsv(chosen) : input.command.format === "json" ? JSON.stringify(chosen) : "";
  return { summary, total: input.command.format ? chosen.length : filtered.length, items: input.command.format ? chosen : filtered.slice((input.command.page - 1) * input.command.pageSize, input.command.page * input.command.pageSize), text };
}

export function discoverySummary(games: DiscoveryGameRow[], requests: DiscoveryRequestRow[], unclassified = 0) {
  return {
    discovered: games.length,
    unclassified,
    open: games.filter((item) => item.catalogStatus === "OPEN").length,
    maintenance: games.filter((item) => item.catalogStatus === "MAINTENANCE").length,
    closed: games.filter((item) => item.catalogStatus === "CLOSED").length,
    unknown: games.filter((item) => item.catalogStatus === "UNKNOWN").length,
    observedRequests: requests.filter((item) => item.originClass === "OBSERVED" && item.purpose !== "static").length,
    staticRequests: requests.filter((item) => item.purpose === "static").length,
    pendingHosts: new Set(requests.filter((item) => item.purpose === "cross").map((item) => item.host || item.path)).size,
  };
}

function filterGames(games: DiscoveryGameRow[], query: DiscoveryQuery & { vendor?: string }) {
  const ids = gameIdList(query.q);
  if (ids) {
    const rank = new Map(ids.map((id, index) => [id, index]));
    return games
      .filter((game) => sameVendor(game, query.vendor || "") && (!query.status || game.catalogStatus === query.status) && rank.has(game.gameKey))
      .sort((left, right) => (rank.get(left.gameKey) ?? 0) - (rank.get(right.gameKey) ?? 0));
  }
  const keyword = query.q.toLowerCase();
  return games.filter((game) => {
    if (!sameVendor(game, query.vendor || "")) return false;
    if (query.status && game.catalogStatus !== query.status) return false;
    if (!keyword) return true;
    return [game.name, game.gameKey].some((value) => value.toLowerCase().includes(keyword));
  });
}

function sameVendor(game: DiscoveryGameRow, vendor: string) {
  return !vendor || game.vendor === vendor;
}

function filterRequests(requests: DiscoveryRequestRow[], query: DiscoveryQuery) {
  return requests.filter((item) => {
    if (query.purpose) {
      if (item.purpose !== query.purpose) return false;
    } else if (item.purpose === "static") {
      if (!query.includeStatic) return false;
    } else if (item.purpose === "other") {
      return false;
    }
    if (item.groupLabel === "账户或资金" && !query.includeSensitive) return false;
    if (item.groupLabel === "营销或推荐" && !query.includeMarketing) return false;
    if (query.originClass && item.originClass !== query.originClass) return false;
    if (query.method && item.method !== query.method) return false;
    if (query.statusCode && String(item.status) !== query.statusCode) return false;
    if (query.host && !`${item.host} ${item.path}`.toLowerCase().includes(query.host.toLowerCase())) return false;
    if (query.path && !item.path.toLowerCase().includes(query.path.toLowerCase())) return false;
    return true;
  });
}

function pickScope<T extends { id: string }>(all: T[], filtered: T[], command: DiscoveryCommand) {
  if (command.scope === "all") return all;
  if (command.scope === "selected") {
    const keys = new Set(command.keys);
    return all.filter((row) => keys.has(row.id));
  }
  return filtered;
}

export function catalogStateLabel(status: CatalogStatus) {
  if (status === "OPEN") return "已开启";
  if (status === "MAINTENANCE") return "维护中";
  if (status === "CLOSED") return "已关闭/不可用";
  return "页面未标注状态";
}

export function checkStateLabel(input: { checkStatus?: string; skipReason?: string; catalogStatus?: string; summary?: string; durationMs?: number | null; evidence?: string; launchStage?: LaunchStage | null }) {
  return classifyDisplayedResult(input).resultLabel;
}

function isLaunchStage(value: unknown): value is LaunchStage {
  return typeof value === "string" && (LAUNCH_STAGES as readonly string[]).includes(value);
}

export function displayedLaunchStage(row: { launchStage?: unknown; network?: unknown }): LaunchStage | null | undefined {
  if ("launchStage" in row) return isLaunchStage(row.launchStage) ? row.launchStage : null;
  if (!Array.isArray(row.network)) return undefined;
  const meta = row.network.find((note) => note && typeof note === "object" && (note as { kind?: string }).kind === "launch-meta") as { launch?: { stage?: unknown } } | undefined;
  if (!meta) return undefined;
  return isLaunchStage(meta.launch?.stage) ? meta.launch.stage : null;
}

export function classifyDisplayedResult(input: { checkStatus?: string; skipReason?: string; summary?: string; catalogStatus?: string; durationMs?: number | null; evidence?: string; screenshotPath?: string; launchStage?: LaunchStage | null }) {
  const status = input.checkStatus || "";
  const reason = `${input.skipReason || ""} ${input.summary || ""}`;
  const catalog = input.catalogStatus || "";
  const catalogSkip = status === "SKIPPED" && (catalog === "MAINTENANCE" || catalog === "CLOSED" || /维护|关闭|资金|下注|存款|提款/.test(reason));
  if (catalogSkip) return { result: "SKIPPED" as const, resultLabel: "已跳过", executed: false };
  const notTried = /待示教|未启动|未抽中|超过本次|任务已停止/.test(reason);
  const hasDuration = input.durationMs != null && Number.isFinite(Number(input.durationMs));
  const attempted = status === "PASSED" || status === "FAILED" || status === "CHECKING" || status === "RUNNING" || (status === "NEEDS_HUMAN" && !notTried && (hasDuration || Boolean(input.evidence) || Boolean(input.screenshotPath)));
  if (!attempted) return { result: "UNCHECKED" as const, resultLabel: "未检查", executed: false };
  if (status === "CHECKING" || status === "RUNNING") return { result: "CHECKING" as const, resultLabel: "检查中", executed: true };
  if (/等待继续确认|需要人工继续/.test(reason)) return { result: "NEEDS_HUMAN" as const, resultLabel: "需要人工继续", executed: true };
  if (/加载超时/.test(reason)) return { result: "TIMEOUT" as const, resultLabel: "加载超时", executed: true };
  if (/加载失败|加载游戏时出错/.test(reason)) return { result: "FAILED" as const, resultLabel: "加载失败", executed: true };
  if (/加载中|仍在加载|一直加载|\bloading\.{1,3}/i.test(reason)) return { result: "LOADING" as const, resultLabel: "加载中", executed: true };
  if (status === "PASSED" && input.launchStage === "UNKNOWN") return { result: "LOADING" as const, resultLabel: "加载中", executed: true };
  if (/站点已离开游戏路由/.test(reason)) return { result: "LEFT" as const, resultLabel: "站点已离开", executed: true };
  if (/游戏入口已打开|入口已打开/.test(reason)) return { result: "PASSED" as const, resultLabel: "进入成功", executed: true };
  if (status === "NEEDS_HUMAN") return { result: "NEEDS_HUMAN" as const, resultLabel: "待人工确认", executed: true };
  if (status === "PASSED") {
    return { result: "PASSED" as const, resultLabel: "进入成功", executed: true };
  }
  return { result: "FAILED" as const, resultLabel: "进入失败", executed: true };
}

export type CheckTally = {
  total: number;
  checked: number;
  passed: number;
  opened: number;
  failed: number;
  timeout: number;
  loading: number;
  skipped: number;
  needsHuman: number;
  unchecked: number;
  checking: number;
  left: number;
};

export function tallyCheckResults(rows: Array<{ resultLabel: string }>): CheckTally {
  const tally: CheckTally = { total: rows.length, checked: 0, passed: 0, opened: 0, failed: 0, timeout: 0, loading: 0, skipped: 0, needsHuman: 0, unchecked: 0, checking: 0, left: 0 };
  for (const row of rows) {
    if (row.resultLabel === "加载中") { tally.loading += 1; tally.checked += 1; }
    else if (row.resultLabel === "进入成功" || row.resultLabel === "画面已就绪" || row.resultLabel === "启动成功" || row.resultLabel === "入口已打开" || row.resultLabel === "游戏入口已打开") { tally.passed += 1; tally.checked += 1; }
    else if (row.resultLabel === "加载超时" || row.resultLabel === "超时" || row.resultLabel === "启动超时") { tally.timeout += 1; tally.checked += 1; }
    else if (row.resultLabel === "站点已离开") { tally.left += 1; tally.checked += 1; }
    else if (row.resultLabel === "进入失败" || row.resultLabel === "加载失败" || row.resultLabel === "定位失败" || row.resultLabel === "没找到卡片" || row.resultLabel === "启动失败") { tally.failed += 1; tally.checked += 1; }
    else if (row.resultLabel === "待确认" || row.resultLabel === "待人工确认" || row.resultLabel === "需要人工继续" || row.resultLabel === "未确认") { tally.needsHuman += 1; tally.checked += 1; }
    else if (row.resultLabel === "检查中") { tally.checking += 1; tally.checked += 1; }
    else if (row.resultLabel === "已跳过") tally.skipped += 1;
    else tally.unchecked += 1;
  }
  return tally;
}

export function gamesToTsv(rows: DiscoveryGameRow[]) {
  const header = ["游戏名称", "游戏 ID", "厂商", "目录状态", "检查结果", "检查时间"];
  const lines = rows.map((row) => [row.name, row.gameKey, row.vendor, catalogStateLabel(row.catalogStatus), row.checkResult, row.checkedAt ? formatTime(row.checkedAt) : ""].map(cell).join("\t"));
  return [header.join("\t"), ...lines].join("\n");
}

export function requestsToTsv(rows: DiscoveryRequestRow[]) {
  const header = ["方法", "路径", "查询参数名称", "资源类型", "用途", "采集阶段", "状态码", "Content-Type", "耗时", "发起页面", "首次观察", "最近观察", "来源", "状态", "说明"];
  const lines = rows.map((row) => [row.method, row.path, row.queryNames.join(","), row.resourceType, row.purposeLabel, row.phase, row.status || "", row.contentType, row.durationMs, row.pagePath, row.firstSeen, row.lastSeen, row.originLabel, row.review || "未批准", row.groupNote].map(cell).join("\t"));
  return [header.join("\t"), ...lines].join("\n");
}

function statusText(status: CatalogStatus) {
  return catalogStateLabel(status);
}

function cell(value: unknown) {
  return String(value ?? "").replace(/[\t\r\n]+/g, " ").slice(0, 200);
}

function normalizeGames(value: unknown, confirmed: Set<string>): DiscoveryGameRow[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const name = cell(row.name);
    const gameKey = cell(row.gameKey);
    if (!name && !gameKey) return [];
    const catalogStatus = normalizeStatus(String(row.catalogStatus || ""));
    const statusLabel = cell(row.statusText);
    const id = gameRowId({ gameKey, name });
    const isConfirmed = catalogStatus === "UNKNOWN" && confirmed.has(gameKey);
    return [{
      id,
      name,
      gameKey,
      vendor: cell(row.vendor),
      vendorName: cell(row.vendorName),
      catalogStatus,
      statusText: statusLabel,
      statusBasis: statusBasis(statusLabel, catalogStatus),
      foundVia: row.foundVia === "页面链接" || row.foundVia === "页面卡片" ? row.foundVia : "页面渲染",
      recognition: cell(row.recognition),
      discoveredAt: cell(row.discoveredAt),
      checkResult: checkStateLabel({ checkStatus: String(row.checkStatus || ""), skipReason: cell(row.skipReason), summary: cell(row.summary), catalogStatus, durationMs: row.durationMs == null ? null : Number(row.durationMs), evidence: cell(row.evidence), launchStage: displayedLaunchStage(row) }),
      checkedAt: classifyDisplayedResult({ checkStatus: String(row.checkStatus || ""), skipReason: cell(row.skipReason), summary: cell(row.summary), catalogStatus, durationMs: row.durationMs == null ? null : Number(row.durationMs), evidence: cell(row.evidence), launchStage: displayedLaunchStage(row) }).executed ? cell(row.checkedAt || row.discoveredAt) : "",
      executable: canLaunchGame(catalogStatus, isConfirmed),
      confirmed: isConfirmed,
    }];
  });
}

function normalizeUnclassified(value: unknown): DiscoveryGameRow[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const name = cell(row.name);
    if (!name) return [];
    const kind = row.kind === "payment" ? "支付方式" : row.kind === "promo" ? "广告或促销" : row.kind === "nav" ? "导航" : "未分类页面卡片";
    const recognition = cell(row.recognition) || "证据不足，不能放入游戏表。";
    return [{
      id: gameRowId({ gameKey: cell(row.gameKey), name }),
      name,
      gameKey: cell(row.gameKey),
      vendor: cell(row.vendor),
      catalogStatus: "UNKNOWN" as const,
      statusText: kind,
      statusBasis: recognition,
      foundVia: kind,
      recognition,
      discoveredAt: cell(row.discoveredAt),
      checkResult: "未检查",
      checkedAt: "",
      executable: false,
      confirmed: false,
    }];
  });
}

function normalizeRequests(value: unknown): DiscoveryRequestRow[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item, index) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const path = cell(row.path).split("?")[0];
    if (!path) return [];
    const purpose = normalizePurpose(row);
    const phase: RequestPhase = row.phase === "手动示教" || row.phase === "启动游戏" ? row.phase : "页面加载";
    const grouped = requestGroup({ purpose, path, phase });
    const originClass: DiscoveryRequestRow["originClass"] = row.originClass === "INFERRED" ? "INFERRED" : row.originClass === "APPROVED" ? "APPROVED" : "OBSERVED";
    const method = cell(row.method).toUpperCase();
    const review = row.review === "待管理员确认" || purpose === "cross" ? "待管理员确认" : "";
    const seenAt = cell(row.seenAt || row.firstSeen || row.lastSeen);
    const queryNames = Array.isArray(row.queryNames) ? row.queryNames.map((name) => cell(name)).filter((name) => name && !/token|cookie|password|otp|authorization|bearer|secret/i.test(name)).slice(0, 8) : [];
    return [{
      id: `r${index}`,
      method,
      path,
      queryNames,
      resourceType: cell(row.resourceType),
      purpose,
      purposeLabel: PURPOSE_LABEL[purpose],
      phase,
      groupLabel: grouped.groupLabel,
      groupNote: grouped.groupNote,
      status: Number(row.status || 0),
      contentType: cell(row.contentType).split(";")[0],
      durationMs: Math.max(0, Math.round(Number(row.durationMs || 0))),
      pagePath: cell(row.pagePath).split("?")[0],
      host: cell(row.host) || (purpose === "cross" ? path : "同站"),
      firstSeen: seenAt,
      lastSeen: cell(row.lastSeen) || seenAt,
      originClass,
      originLabel: ORIGIN_LABEL[originClass],
      review,
      writeNote: method && method !== "GET" && method !== "HEAD" ? "写请求，只记录，未重放" : "",
    }];
  });
}

export type CheckResultRow = {
  id: string;
  name: string;
  gameKey: string;
  vendor: string;
  catalogStatus: CatalogStatus;
  preStatus: string;
  result: string;
  resultLabel: string;
  durationMs: number | null;
  evidence: string;
  requestSummary: string;
  failureReason: string;
  resultDetail: string;
  category: string;
  checkedAt: string;
  hasScreenshot: boolean;
  stage: string;
};

export function checkCountSummary(input: { catalogTotal: number; planTotal: number; checked: number }) {
  const catalogTotal = Math.max(0, Math.floor(input.catalogTotal));
  const planTotal = Math.max(0, Math.floor(input.planTotal));
  const checked = Math.max(0, Math.floor(input.checked));
  return { catalogTotal, planTotal, checked, unchecked: Math.max(0, planTotal - checked) };
}

export function formatCheckProgress(input: { discovered: number; attempted: number; status: string; errorMessage: string; planned?: number; catalogTotal?: number }) {
  const discovered = Math.max(0, input.discovered);
  const attempted = Math.max(0, input.attempted);
  const authStopped = attempted === 0 && /授权|无法连接|连接失效/.test(input.errorMessage);
  const reason = authStopped
    ? "检查未执行：授权/连接失效。候选保持未尝试。"
    : input.errorMessage
      ? `停止原因：${publicStopReason(input.errorMessage)}`
      : input.status === "QUEUED" || input.status === "RUNNING"
        ? "检查还在进行，未尝试的候选保持未检查。"
        : attempted === 0
          ? "游戏检查未执行，候选保持未尝试。"
          : "未尝试的候选不会记成成功或失败。";
  const planned = input.planned && input.planned > 0 ? input.planned : 0;
  const catalogTotal = input.catalogTotal && input.catalogTotal > 0 ? input.catalogTotal : 0;
  const head = catalogTotal > 0 && planned > 0
    ? `目录总数 ${catalogTotal} 个；抽查计划 ${planned} 个`
    : planned > 0
      ? `计划抽查 ${planned} 个`
      : `发现候选 ${discovered} 个`;
  const unchecked = Math.max(0, (planned || discovered) - attempted);
  return `${head}；已检查 ${attempted} 个；未检查 ${unchecked} 个；${reason}`;
}

export function reportHeadings(input: { status: string; discovered: number; attempted: number; skipped?: number; resultKind?: string; errorMessage?: string; catalogComplete?: boolean | null }) {
  const catalog = input.resultKind === "CATALOG_EMPTY" || input.discovered === 0 ? "失败" : input.catalogComplete === false ? "不完整" : "已完成";
  const running = input.status === "RUNNING" || (input.status === "QUEUED" && input.attempted > 0);
  const check = running ? "运行中"
    : input.status === "CANCELLED" ? "已停止"
    : input.attempted > 0 && input.status === "NEEDS_HUMAN" ? "等待人工处理"
    : input.attempted > 0 && (input.status === "FAILED" || input.status === "TIMEOUT") ? "已停止"
    : input.attempted > 0 ? "已完成"
    : "未开始";
  return { catalog, check, showPassed: input.attempted > 0 && input.status === "PASSED" && check === "已完成" };
}

export function catalogReturnStop(message: string) {
  return /没有在期限内回到目录|目录页没有打开/.test(message);
}

export type HistoryReportPhase = "running" | "done" | "interrupted";

export function historyReportPhase(input: { status: string; finishedAt?: Date | string | null; remaining?: boolean }): HistoryReportPhase {
  if (!input.finishedAt && (input.status === "QUEUED" || input.status === "RUNNING")) return "running";
  if (input.status === "CANCELLED" || input.status === "NEEDS_HUMAN") return "interrupted";
  if (input.status === "PASSED") return "done";
  if (input.status === "FAILED" && input.remaining === false) return "done";
  return "interrupted";
}

export const historyReportLabel: Record<HistoryReportPhase, string> = {
  running: "执行中",
  done: "已完成",
  interrupted: "中断",
};

export function interruptedCheckCanResume(input: { phase: HistoryReportPhase; remaining: boolean; hasNewerTask: boolean }) {
  return input.phase === "interrupted" && input.remaining && !input.hasNewerTask;
}

export function isContinuePrompt(action: { action?: string; label?: string; text?: string } | null | undefined) {
  if (!action) return false;
  if (action.action === "resume") return true;
  return /继续|重新授权|去授权/.test(action.label || "") || /可以继续|继续检查|继续抽查/.test(action.text || "");
}

export function reportContinueAction<T extends { action?: string; label?: string; text?: string }>(input: {
  canContinue: boolean;
  unchecked: number;
  authReady: boolean;
  nextAction: T | null;
}): T | { text: string; href: string; label: string; action?: "resume" } | null {
  if (!input.canContinue) return input.nextAction && isContinuePrompt(input.nextAction) ? null : input.nextAction;
  if (input.nextAction && isContinuePrompt(input.nextAction)) return input.nextAction;
  const left = input.unchecked > 0 ? `还有 ${input.unchecked} 个游戏没点。` : "还有游戏没点完。";
  if (!input.authReady) return { text: `这次抽查中断了。${left}请先连上授权浏览器。`, href: "/automation/browser", label: "去授权浏览器" };
  return { text: `这次抽查中断了。${left}可以继续完成抽查。`, href: "", label: "继续抽查", action: "resume" };
}

export function reportNextAction(input: { check: string; catalog: string; errorMessage?: string; missingPages?: number[]; ruleVersion?: number; grant?: string; connection?: string; unchecked?: number }) {
  const authReady = input.grant === "AUTHORIZED" && input.connection === "owned";
  const authStopped = /授权|无法连接|连接失效/.test(input.errorMessage || "");
  if (authStopped && !authReady) return { text: "授权浏览器已失效：请重新授权", href: "/automation/browser", label: "重新授权" };
  if (authStopped && authReady && (input.check === "已停止" || input.check === "等待人工处理")) {
    const left = input.unchecked && input.unchecked > 0 ? `还有 ${input.unchecked} 个游戏没点。` : "还有游戏没点完。";
    return { text: `授权浏览器已连上。${left}可以继续检查。`, href: "", label: "继续检查", action: "resume" as const };
  }
  if ((input.check === "已停止" || input.check === "等待人工处理") && catalogReturnStop(input.errorMessage || "")) {
    const left = input.unchecked && input.unchecked > 0 ? `还有 ${input.unchecked} 个游戏没点。` : "后面的游戏还没点完。";
    const text = `抽查停了。浏览器没有回到游戏目录，${left}已经记下的结果还在。`;
    if (!authReady) return { text, href: "/automation/browser", label: "去授权浏览器" };
    return { text, href: "", label: "继续抽查", action: "resume" as const };
  }
  if (input.catalog === "失败") return { text: "目录采集失败：请重新读取目录", href: "/automation/games?tab=catalog", label: "补齐目录" };
  if (input.catalog === "不完整") {
    const pages = input.missingPages?.length ? `还缺第 ${input.missingPages.slice(0, 8).join("、")} 页` : "目录还没扫完";
    return { text: `目录不完整：${pages}，补齐后才能开始`, href: "/automation/games?tab=catalog", label: "补齐目录" };
  }
  if (input.check === "未开始") return { text: authReady ? "授权浏览器已连上，游戏检查还没开始" : "目录已完成，游戏检查未开始", href: "/automation/games?tab=catalog", label: "去开始检查" };
  if (input.check === "等待人工处理" || input.check === "已停止") {
    const specific = (input.errorMessage || "").trim();
    if (input.check === "已停止" && !specific) return null;
    return { text: specific || "有游戏在检查过程中需要人工确认", href: "#results", label: "查看结果" };
  }
  return null;
}

export function publicStopReason(message: string) {
  if (message.includes("登录浏览器已关闭")) return "Worker 无法连接授权浏览器。原记录把连接失败写成了浏览器已关闭；窗口是否仍开着要看当前会话，这条历史结论没有改写。";
  if (message.includes("检查数量超出上限")) return "抽查计划没有跑完。续跑时被检查数量上限拦住，已经进入的游戏仍记在结果里。";
  if (catalogReturnStop(message)) return "抽查停了。浏览器没有回到游戏目录，后面的游戏还没点完。已经记下的结果还在。";
  return message;
}

function resultKey(row: Record<string, unknown>) {
  return `${String(row.gameKey || "")}|${String(row.name || "")}`;
}

export function checkResultScope(catalog: unknown, fallback: unknown) {
  const root = catalog && typeof catalog === "object" && !Array.isArray(catalog) ? catalog as { samplePlan?: unknown } : {};
  const plan = Array.isArray(root.samplePlan) ? root.samplePlan : [];
  if (plan.length > 0) return { rows: plan, basis: "sample" as const };
  return { rows: fallback, basis: "catalog" as const };
}

export function mergeCandidateResults(candidates: unknown, items: unknown) {
  const base = Array.isArray(candidates) ? candidates : [];
  const done = Array.isArray(items) ? items : [];
  if (base.length === 0) return done;
  const byKey = new Map<string, Record<string, unknown>>();
  for (const item of done) {
    if (!item || typeof item !== "object") continue;
    const row = item as Record<string, unknown>;
    byKey.set(resultKey(row), row);
  }
  const seen = new Set<string>();
  const merged = base.flatMap((item, index) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const key = resultKey(row);
    seen.add(key);
    const hit = byKey.get(key);
    if (hit) return [{ ...row, ...hit, id: hit.id || `candidate-${index}` }];
    return [{ ...row, id: `candidate-${index}`, checkStatus: "", summary: "", skipReason: "", network: [] }];
  });
  const extras = done.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    if (!row.checkStatus || seen.has(resultKey(row))) return [];
    return [row];
  });
  return [...merged, ...extras];
}

export function presentCheckResults(items: unknown, command: DiscoveryCommand) {
  const rows = normalizeResults(items);
  const filtered = rows.filter((row) => {
    if (command.status && row.catalogStatus !== command.status) return false;
    if (command.result === "NOT_PASSED" && row.result === "PASSED") return false;
    if (command.result && command.result !== "NOT_PASSED" && row.result !== command.result) return false;
    if (command.vendor && row.vendor !== command.vendor) return false;
    if (command.q) {
      const keyword = command.q.toLowerCase();
      if (![row.name, row.gameKey].some((value) => value.toLowerCase().includes(keyword))) return false;
    }
    return true;
  });
  const chosen = command.scope === "all" ? rows : command.scope === "selected" ? rows.filter((row) => command.keys.includes(row.id)) : filtered;
  const pageItems = command.format ? chosen : chosen.slice((command.page - 1) * command.pageSize, command.page * command.pageSize);
  const text = command.format === "json" ? JSON.stringify(chosen) : command.format === "tsv" ? resultsToTsv(chosen) : "";
  const gameKeys = [...new Set(filtered.map((row) => row.gameKey).filter(Boolean))];
  const vendors = [...new Set(rows.map((row) => row.vendor).filter(Boolean))].sort((left, right) => left.localeCompare(right));
  return { total: command.format ? chosen.length : filtered.length, items: pageItems, text, gameKeys, vendors, tally: tallyCheckResults(rows) };
}

function resultsToTsv(rows: CheckResultRow[]) {
  const header = ["游戏名称", "游戏 ID", "厂商", "分类", "检查前状态", "进入结果", "结果说明", "耗时", "页面/加载证据", "相关请求摘要", "失败原因", "检查时间"];
  const lines = rows.map((row) => [row.name, row.gameKey, row.vendor, row.category, row.preStatus, row.resultLabel, row.resultDetail, row.durationMs ?? "", row.evidence, row.requestSummary, row.failureReason, row.checkedAt].map(cell).join("\t"));
  return [header.join("\t"), ...lines].join("\n");
}

function normalizeResults(value: unknown): CheckResultRow[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const summary = cell(row.summary);
    const shown = classifyDisplayedResult({
      checkStatus: String(row.checkStatus || ""),
      skipReason: cell(row.skipReason),
      summary,
      catalogStatus: String(row.catalogStatus || ""),
      durationMs: row.durationMs == null ? null : Number(row.durationMs),
      evidence: cell(row.evidence),
      screenshotPath: cell(row.screenshotPath),
      launchStage: displayedLaunchStage(row),
    });
    const result = shown.result;
    const resultLabel = shown.resultLabel;
    const requests = Array.isArray(row.network) ? row.network.flatMap((note) => {
      if (!note || typeof note !== "object") return [];
      const request = note as { kind?: string; method?: string; path?: string; status?: number };
      if (isAuxiliaryNetworkNote(request.kind)) return [];
      const requestPath = cell(request.path).split("?")[0];
      if (!requestPath || /token|cookie|password|otp/.test(requestPath)) return [];
      return [`${cell(request.method)} ${requestPath} ${Number(request.status || 0) || ""}`.trim()];
    }).slice(0, 4) : [];
    const evidenceNote = Array.isArray(row.network) ? row.network.find((note) => note && typeof note === "object" && (note as { kind?: string }).kind === "evidence") as { reason?: string; stage?: string } | undefined : undefined;
    const surface = Array.isArray(row.network) ? row.network.find((note) => note && typeof note === "object" && (note as { kind?: string }).kind === "surface") as { stages?: string[]; note?: string; betExecuted?: boolean } | undefined : undefined;
    const stage = Array.isArray(surface?.stages) ? surface.stages.join("，") : "";
    const stageText = surface ? `${stage || "已记录界面"}。${surface.betExecuted ? "已记录人工投注动作" : "未执行投注动作"}。${cell(surface.note)}` : "";
    return [{
      id: cell(row.id),
      name: cell(row.name),
      gameKey: cell(row.gameKey),
      vendor: cell(row.vendor),
      category: cell(row.category),
      catalogStatus: normalizeStatus(String(row.catalogStatus || "")),
      preStatus: statusText(normalizeStatus(String(row.catalogStatus || ""))),
      result,
      resultLabel,
      durationMs: row.durationMs == null ? null : Math.max(0, Math.round(Number(row.durationMs))),
      evidence: cell(stageText || row.evidence || row.pageTitle || summary),
      stage: stage || (result === "PASSED" ? "界面已渲染" : ""),
      requestSummary: requests.join("；"),
      failureReason: shown.executed && result !== "PASSED" && result !== "CHECKING" ? cell([evidenceNote?.stage ? `失败阶段：${evidenceNote.stage}` : "", evidenceNote?.reason || row.skipReason || summary].filter(Boolean).join("。")) : "",
      resultDetail: "",
      checkedAt: shown.executed ? cell(row.discoveredAt || row.createdAt) : "",
      hasScreenshot: Boolean(row.screenshotPath) && !String(row.screenshotPath).includes(".."),
    }];
  });
}

export function tallyStoredResults(items: unknown) {
  return tallyCheckResults(normalizeResults(items));
}

function normalizeStatus(value: string): CatalogStatus {
  if (value === "OPEN" || value === "MAINTENANCE" || value === "CLOSED") return value;
  return "UNKNOWN";
}

function normalizePurpose(row: Record<string, unknown>): RequestPurpose {
  const purpose = String(row.purpose || "");
  if (purpose === "navigation" || purpose === "api" || purpose === "static" || purpose === "other" || purpose === "cross") return purpose;
  if (row.crossOrigin === true || row.review === "待管理员确认") return "cross";
  const type = String(row.resourceType || "");
  const content = String(row.contentType || "");
  const path = String(row.path || "");
  if (type === "document" || content.includes("text/html")) return "navigation";
  if (type === "xhr" || type === "fetch" || content.includes("json")) return "api";
  if (["stylesheet", "script", "image", "font", "media"].includes(type) || /\.(css|js|png|jpe?g|svg|woff2?|ico|map)(?:$|\?)/i.test(path)) return "static";
  return "other";
}
