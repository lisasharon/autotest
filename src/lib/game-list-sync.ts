import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { artifactDir } from "@/lib/config";

export type CatalogGame = {
  gameId: string;
  gameCode: string;
  name: string;
  providerCode: string;
  status: string;
  providerStatus: string;
  maintenanceVisible: boolean;
  entryPath: string;
  foundInCategories: string[];
  firstSeenAt: string;
};

export type CategoryCoverage = {
  path: string;
  slug: string;
  apiKey: string;
  kind: "all" | "category" | "provider";
  totalRecord: number | null;
  collected: number | null;
  pages: number;
  complete: boolean;
  incompleteReason: string;
  displayedShown: number | null;
  displayedTotal: number | null;
  emptyStateCopy: string;
  loadMoreLimit: number | null;
  depth: "full" | "first" | "";
  totalPage: number | null;
  pageGameCounts: number | null;
  receivedPages: number[];
  /** depth 为 full 且收集条数等于该货架 totalRecord。与 complete 无关。 */
  fullyScanned: boolean;
};

export function categoryFullyScanned(item: { depth?: string; collected?: number | null; totalRecord?: number | null }) {
  return item.depth === "full" && typeof item.collected === "number" && typeof item.totalRecord === "number" && item.collected === item.totalRecord;
}

export type ShelfScanRow = {
  slug: string;
  path: string;
  kind: CategoryCoverage["kind"];
  totalRecord: number | null;
  collected: number | null;
  depth: CategoryCoverage["depth"];
  complete: boolean;
  fullyScanned: boolean;
  firstPageOnly: boolean;
  note: string;
};

export function shelfScanRows(categories: Array<Pick<CategoryCoverage, "slug" | "path" | "kind" | "totalRecord" | "collected" | "depth" | "complete" | "incompleteReason">>): ShelfScanRow[] {
  return categories.map((item) => {
    const firstPageOnly = item.depth === "first" || item.incompleteReason === "仅第一页";
    return {
      slug: item.slug,
      path: item.path,
      kind: item.kind,
      totalRecord: item.totalRecord,
      collected: item.collected,
      depth: item.depth,
      complete: item.complete,
      fullyScanned: categoryFullyScanned(item),
      firstPageOnly,
      note: firstPageOnly ? "仅第一页" : item.incompleteReason,
    };
  });
}

export type ProviderCoverage = {
  providerCode: string;
  providerName: string;
  providerStatus: string;
  gameCounts: number | null;
  totalRecord: number | null;
  collected: number | null;
  complete: boolean;
  recognition: string;
  pageGameCounts: number | null;
  consistent: boolean;
};

export type MaintenanceCrossRow = { value: string; maintained: number; clear: number };

export type StatusCensus = {
  status: Record<string, number>;
  providerStatus: Record<string, number>;
  pageMaintenanceText: number;
  maintenanceCross: { status: MaintenanceCrossRow[]; providerStatus: MaintenanceCrossRow[] };
  note: string;
};

export type CatalogReconciliation = {
  allCollected: number;
  allTotalRecord: number | null;
  allMatchesTotal: boolean;
  categoriesNotSubset: Array<{ slug: string; count: number }>;
  providerTotalSum: number;
  providerSumNote: string;
  providerChecks: ProviderCountCheck[];
  menuOnly: string[];
  pageOnly: string[];
};

export type ProviderCountCheck = {
  providerCode: string;
  totalRecord: number | null;
  lobbyGameCounts: number | null;
  pageGameCounts: number | null;
  consistent: boolean;
};

export type GameCatalogFile = {
  generatedAt: string;
  games: CatalogGame[];
  categories: CategoryCoverage[];
  providers: ProviderCoverage[];
  reconciliation: CatalogReconciliation;
  statusCensus: StatusCensus;
  notice: string;
  interrupted: boolean;
  elapsedMs: number;
  allAveragePageMs: number | null;
  menu: MenuLink[];
};

export type MenuLink = {
  name: string;
  group: string;
  path: string;
  conclusion: string;
};

export type MenuItem = { name: string; matchTag: string; group: string };
export type PageLink = { path: string; text: string; slug: string };
export type ObservedKey = { path: string; apiKey: string };

const LIST_MARKER = "/game/api/v1/frontpage/casino/";

export function requestPath(raw: string) {
  try { return new URL(raw).pathname; } catch { return raw.split("?")[0] || ""; }
}

export function isGananciasRecientes(raw: string) {
  return requestPath(raw).toLowerCase().includes("ganancias_recientes");
}

export function isLobbyFrontPage(raw: string) {
  return /\/game\/api\/v1\/frontpage\/casino\/?$/i.test(requestPath(raw));
}

/** 分类列表是 /frontPage/casino/<key>，厂商列表是 /frontPage/casino/provider/<providerCode>。赢奖动态排除。 */
export function frontPageListKey(raw: string) {
  if (isGananciasRecientes(raw)) return "";
  const pathname = requestPath(raw);
  const lower = pathname.toLowerCase();
  const index = lower.indexOf(LIST_MARKER);
  if (index < 0) return "";
  const rest = pathname.slice(index + LIST_MARKER.length).replace(/\/+$/, "");
  const parts = rest.split("/").filter(Boolean);
  if (parts.length === 1 && /^[\w.-]{1,60}$/.test(parts[0])) return parts[0];
  if (parts.length === 2 && parts[0].toLowerCase() === "provider" && /^[\w.-]{1,40}$/.test(parts[1])) return `provider/${parts[1]}`;
  return "";
}

/** 全部厂商列表页上的 /casino/category/provider/<code> 链接。大厅上的部分厂商链接不在这里采用。 */
export function providerCodesFromAnchors(anchors: Array<{ href?: string; text?: string }>) {
  const rows: Array<{ providerCode: string; providerName: string }> = [];
  const seen = new Set<string>();
  for (const anchor of anchors) {
    let pathname = String(anchor.href || "").split("?")[0].split("#")[0];
    try { pathname = new URL(pathname, "http://local").pathname; } catch { /* 使用去掉查询值的原文 */ }
    const target = categoryTargetFromPath(pathname);
    if (!target || target.kind !== "provider" || seen.has(target.providerCode)) continue;
    seen.add(target.providerCode);
    rows.push({ providerCode: target.providerCode, providerName: String(anchor.text || "").replace(/\s+/g, " ").trim().slice(0, 40) });
  }
  return rows;
}

export function categoryTargetFromPath(pathname: string) {
  const match = pathname.split("?")[0].match(/^\/casino\/category\/([^/?#]+)(?:\/([^/?#]+))?\/?$/);
  if (!match) return null;
  let first = match[1];
  let second = match[2] || "";
  try { first = decodeURIComponent(first); second = second ? decodeURIComponent(second) : ""; } catch { /* 保留原文 */ }
  if (!/^[\w.-]{1,60}$/.test(first)) return null;
  if (second && !/^[\w.-]{1,60}$/.test(second)) return null;
  if (first === "provider" && second) return { kind: "provider" as const, slug: `provider:${second}`, providerCode: second, path: `/casino/category/provider/${second}` };
  if (first === "provider") return { kind: "provider-index" as const, slug: "provider", providerCode: "", path: "/casino/category/provider" };
  if (first === "all") return { kind: "all" as const, slug: "all", providerCode: "", path: "/casino/category/all" };
  return { kind: "category" as const, slug: first, providerCode: "", path: `/casino/category/${first}` };
}

export function readFrontPageList(body: unknown): { ok: true; games: Array<Omit<CatalogGame, "entryPath" | "foundInCategories" | "firstSeenAt">>; totalRecord: number; totalPage: number | null; pageSize: number | null; pageNum: number; providerCounts: Array<{ providerCode: string; gameCounts: number | null }> } | { ok: false; reason: string } {
  const data = body && typeof body === "object" && "data" in body ? (body as { data?: unknown }).data : null;
  if (!data || typeof data !== "object" || Array.isArray(data)) return { ok: false, reason: "游戏列表响应没有 data，未采用" };
  const record = data as Record<string, unknown>;
  if (!("game_list" in record) || !("totalRecord" in record)) return { ok: false, reason: "响应不同时包含 data.game_list 和 data.totalRecord，未采用" };
  if (!Array.isArray(record.game_list)) return { ok: false, reason: "data.game_list 不是数组，未采用" };
  const totalRecord = Number(record.totalRecord);
  if (!Number.isFinite(totalRecord) || totalRecord < 0) return { ok: false, reason: "data.totalRecord 不是有效数量，未采用" };
  const games: Array<Omit<CatalogGame, "entryPath" | "foundInCategories" | "firstSeenAt">> = [];
  for (const item of record.game_list) {
    if (!item || typeof item !== "object" || Array.isArray(item)) return { ok: false, reason: "游戏列表元素字段不满足，未采用" };
    const row = item as Record<string, unknown>;
    const gameId = String(row.game_id ?? "").trim();
    const name = String(row.game_name ?? "").replace(/\s+/g, " ").trim();
    if (!gameId || !name) return { ok: false, reason: "游戏列表元素缺少 game_id 或 game_name，未采用" };
    games.push({
      gameId: gameId.slice(0, 40),
      gameCode: String(row.game_code ?? "").trim().slice(0, 80),
      name: name.slice(0, 80),
      providerCode: String(row.provider_code ?? "").trim().slice(0, 40),
      status: String(row.status ?? "").trim().slice(0, 20),
      providerStatus: String(row.provider_status ?? "").trim().slice(0, 20),
      maintenanceVisible: false,
    });
  }
  const totalPage = Number(record.totalPage);
  const pageSize = Number(record.pageSize);
  const pageNum = Number(record.pageNum);
  return {
    ok: true,
    games,
    totalRecord,
    totalPage: Number.isFinite(totalPage) ? totalPage : null,
    pageSize: Number.isFinite(pageSize) ? pageSize : null,
    pageNum: Number.isFinite(pageNum) && pageNum > 0 ? pageNum : 1,
    providerCounts: readProviderCounts(record.provider),
  };
}

function readProviderCounts(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const providerCode = String(row.provider_code ?? "").trim();
    if (!/^[\w.-]{1,40}$/.test(providerCode)) return [];
    const gameCounts = Number(row.game_counts);
    return [{ providerCode, gameCounts: Number.isFinite(gameCounts) ? gameCounts : null }];
  });
}

export function readLobbyFrontPage(body: unknown): { menu: MenuItem[]; providers: Array<Omit<ProviderCoverage, "totalRecord" | "collected" | "complete" | "pageGameCounts" | "consistent">> } | null {
  const data = body && typeof body === "object" && "data" in body ? (body as { data?: unknown }).data : null;
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const record = data as Record<string, unknown>;
  const menu = Array.isArray(record.left_menu) ? record.left_menu.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const name = String(row.name ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
    const matchTag = String(row.match_tag ?? "").trim().slice(0, 60);
    const group = String(row.group ?? "").replace(/\s+/g, " ").trim().slice(0, 40);
    if (!name && !matchTag) return [];
    return [{ name, matchTag, group }];
  }) : [];
  const providers = Array.isArray(record.provider) ? record.provider.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const providerCode = String(row.provider_code ?? "").trim();
    if (!/^[\w.-]{1,40}$/.test(providerCode)) return [];
    const gameCounts = Number(row.game_counts);
    return [{
      providerCode,
      providerName: String(row.provider_name ?? "").replace(/\s+/g, " ").trim().slice(0, 40),
      providerStatus: String(row.provider_status ?? "").trim().slice(0, 20),
      gameCounts: Number.isFinite(gameCounts) ? gameCounts : null,
      recognition: "",
    }];
  }) : [];
  if (menu.length === 0 && providers.length === 0) return null;
  return { menu, providers };
}

export function accumulatePages(pages: Array<{ pageNum: number; games: Array<Omit<CatalogGame, "entryPath" | "foundInCategories" | "firstSeenAt">> }>) {
  const ordered = [...pages].sort((a, b) => a.pageNum - b.pageNum);
  const unique = new Map<string, Omit<CatalogGame, "entryPath" | "foundInCategories" | "firstSeenAt">>();
  for (const page of ordered) {
    for (const game of page.games) {
      if (!unique.has(game.gameId)) unique.set(game.gameId, game);
    }
  }
  return { games: [...unique.values()], pages: new Set(ordered.map((item) => item.pageNum)).size };
}

export function confirmAccumulatedList(input: { collected: number; totalRecord: number | null; shown: number | null; displayedTotal: number | null }) {
  if (input.totalRecord == null) return { confirmed: false, reason: "响应没有 totalRecord，未完成对账" };
  if (input.collected !== input.totalRecord) return { confirmed: false, reason: `已收集 ${input.collected} 个游戏，接口 totalRecord 为 ${input.totalRecord}，不一致` };
  if (input.shown == null || input.displayedTotal == null) return { confirmed: false, reason: `已收集 ${input.collected} 个，与 totalRecord 一致，但页面没有「已显示 X/Y」` };
  if (input.shown !== input.displayedTotal || input.displayedTotal !== input.totalRecord) {
    return { confirmed: false, reason: `已收集 ${input.collected} 个，接口 totalRecord ${input.totalRecord}，页面已显示 ${input.shown}/${input.displayedTotal}，不一致` };
  }
  return { confirmed: true, reason: "" };
}

export const SMALL_CATEGORY_LIMIT = 300;

export function loadMoreBudget(totalPage: number | null, safetyCap: number, fallbackPages?: number | null) {
  const cap = Math.max(0, Math.floor(safetyCap));
  const pages = totalPage != null && totalPage >= 0 ? totalPage : fallbackPages != null && fallbackPages >= 0 ? fallbackPages : null;
  if (pages == null || pages <= 1 || cap === 0) return 0;
  return Math.min(cap, pages - 1);
}

export function decideCatalogDepth(input: {
  kind: "all" | "category" | "provider";
  totalRecord: number | null;
  lobbyGameCounts?: number | null;
  pageGameCounts?: number | null;
  displayedTotal?: number | null;
  deep?: boolean;
}): "full" | "first" {
  if (input.kind === "all" || input.deep) return "full";
  if (input.kind === "category") {
    if (input.totalRecord != null && input.totalRecord <= SMALL_CATEGORY_LIMIT) return "full";
    if (input.totalRecord == null) return "full";
    if (input.displayedTotal != null && input.displayedTotal !== input.totalRecord) return "full";
    return "first";
  }
  const total = input.totalRecord;
  const lobby = input.lobbyGameCounts ?? null;
  const page = input.pageGameCounts ?? null;
  if (total == null || lobby == null || page == null) return "full";
  if (total !== lobby || total !== page) return "full";
  return "first";
}

export function confirmEmptyCategory(input: { totalRecord: number | null; collected: number; cardCount: number }) {
  return input.totalRecord === 0 && input.collected === 0 && input.cardCount === 0;
}

export function catalogSourceDiff(input: { menu: MenuItem[]; links: PageLink[]; observed: ObservedKey[] }) {
  const matchedMenu = new Set<number>();
  const matchedLinks = new Set<number>();
  for (const [index, item] of input.menu.entries()) {
    const tag = item.matchTag.toLowerCase();
    const name = item.name.trim().toLowerCase();
    const linkIndex = input.links.findIndex((link, linkAt) => {
      if (matchedLinks.has(linkAt)) return false;
      const observed = input.observed.find((row) => row.path === link.path);
      const apiKey = (observed?.apiKey || "").toLowerCase();
      if (tag && (tag === link.slug.toLowerCase() || tag === apiKey)) return true;
      return Boolean(name) && name === link.text.trim().toLowerCase();
    });
    if (linkIndex >= 0) {
      matchedMenu.add(index);
      matchedLinks.add(linkIndex);
    }
  }
  return {
    menuOnly: input.menu.filter((_, index) => !matchedMenu.has(index)).map((item) => item.matchTag || item.name).filter(Boolean),
    pageOnly: input.links.filter((_, index) => !matchedLinks.has(index)).map((link) => link.path),
  };
}

export function menuReport(input: { menu: MenuItem[]; categoryLinks: PageLink[]; pageLinks: Array<{ path: string; text: string }>; observed: ObservedKey[] }): MenuLink[] {
  return input.menu.map((item) => {
    const tag = item.matchTag.toLowerCase();
    const name = item.name.trim().toLowerCase();
    const category = input.categoryLinks.find((link) => {
      const observed = input.observed.find((row) => row.path === link.path);
      const apiKey = (observed?.apiKey || "").toLowerCase();
      if (tag && (tag === link.slug.toLowerCase() || tag === apiKey)) return true;
      return Boolean(name) && name === link.text.trim().toLowerCase();
    });
    const path = category?.path || pageLinkForMenu(item, input.pageLinks);
    const conclusion = path ? `链接指向 ${path}` : "没有链接";
    return { name: item.name, group: item.group, path, conclusion };
  });
}

function pageLinkForMenu(item: MenuItem, pageLinks: Array<{ path: string; text: string }>) {
  const name = item.name.trim().toLowerCase();
  const tag = item.matchTag.toLowerCase();
  const byText = pageLinks.find((link) => name && link.text.trim().toLowerCase() === name);
  if (byText) return byText.path;
  if (!tag) return "";
  const byTag = pageLinks.find((link) => link.path.toLowerCase().split("/").filter(Boolean).includes(tag));
  return byTag?.path || "";
}

export function reconcileCatalog(input: {
  allIds: string[];
  allTotal: number | null;
  categories: Array<{ slug: string; ids: string[] }>;
  providers: Array<{ providerCode: string; totalRecord: number | null; lobbyGameCounts: number | null; pageGameCounts: number | null }>;
}): CatalogReconciliation {
  const all = new Set(input.allIds);
  const categoriesNotSubset = input.categories.flatMap((category) => {
    const extra = category.ids.filter((id) => !all.has(id));
    return extra.length > 0 ? [{ slug: category.slug, count: extra.length }] : [];
  });
  const known = input.providers.filter((item) => item.totalRecord != null);
  const providerTotalSum = known.reduce((sum, item) => sum + (item.totalRecord ?? 0), 0);
  const missing = input.providers.length - known.length;
  const providerSumNote = input.allTotal == null
    ? `${input.providers.length} 个厂商的 totalRecord 无法与 all 比较。`
    : missing > 0
      ? `${input.providers.length} 个厂商里有 ${missing} 个没有 totalRecord。已读到的 totalRecord 之和 ${providerTotalSum}，all 的 totalRecord ${input.allTotal}。`
      : providerTotalSum === input.allTotal
        ? `${input.providers.length} 个厂商的 totalRecord 之和 ${providerTotalSum}，与 all 的 totalRecord 相同。`
        : `${input.providers.length} 个厂商的 totalRecord 之和 ${providerTotalSum}，all 的 totalRecord ${input.allTotal}，相差 ${providerTotalSum - input.allTotal}。`;
  const providerChecks = input.providers.map((item) => ({
    providerCode: item.providerCode,
    totalRecord: item.totalRecord,
    lobbyGameCounts: item.lobbyGameCounts,
    pageGameCounts: item.pageGameCounts,
    consistent: item.totalRecord != null && item.lobbyGameCounts != null && item.pageGameCounts != null && item.totalRecord === item.lobbyGameCounts && item.totalRecord === item.pageGameCounts,
  }));
  return {
    allCollected: input.allIds.length,
    allTotalRecord: input.allTotal,
    allMatchesTotal: input.allTotal != null && input.allIds.length === input.allTotal,
    categoriesNotSubset,
    providerTotalSum,
    providerSumNote,
    providerChecks,
    menuOnly: [],
    pageOnly: [],
  };
}

export function statusCensus(games: Array<{ status: string; providerStatus: string; maintenanceVisible?: boolean }>, pageMaintenanceText: number): StatusCensus {
  const status: Record<string, number> = {};
  const providerStatus: Record<string, number> = {};
  const statusCross = new Map<string, MaintenanceCrossRow>();
  const providerCross = new Map<string, MaintenanceCrossRow>();
  for (const game of games) {
    const statusKey = game.status || "空";
    const providerKey = game.providerStatus || "空";
    status[statusKey] = (status[statusKey] || 0) + 1;
    providerStatus[providerKey] = (providerStatus[providerKey] || 0) + 1;
    addCross(statusCross, statusKey, Boolean(game.maintenanceVisible));
    addCross(providerCross, providerKey, Boolean(game.maintenanceVisible));
  }
  return {
    status,
    providerStatus,
    pageMaintenanceText,
    maintenanceCross: { status: [...statusCross.values()], providerStatus: [...providerCross.values()] },
    note: "对照表统计 status、provider_status 与卡片是否显示「维护中」。没有预先把某个取值当成维护。",
  };
}

function addCross(rows: Map<string, MaintenanceCrossRow>, value: string, maintained: boolean) {
  const row = rows.get(value) || { value, maintained: 0, clear: 0 };
  if (maintained) row.maintained += 1;
  else row.clear += 1;
  rows.set(value, row);
}

export function mergeCatalogGames(previous: CatalogGame[], next: Array<Omit<CatalogGame, "firstSeenAt"> & { firstSeenAt?: string }>, now: string) {
  const seen = new Map(previous.map((game) => [game.gameId, game.firstSeenAt]));
  const games = next.map((game) => ({ ...game, firstSeenAt: seen.get(game.gameId) || game.firstSeenAt || now }));
  const before = new Set(previous.map((game) => game.gameId));
  const after = new Set(games.map((game) => game.gameId));
  return {
    games,
    added: games.filter((game) => !before.has(game.gameId)),
    removed: previous.filter((game) => !after.has(game.gameId)),
  };
}

export function describeCatalog(file: Omit<GameCatalogFile, "notice">, diff: { added: CatalogGame[]; removed: CatalogGame[] }) {
  const added = diff.added.map((game) => game.name || game.gameId).slice(0, 8).join("、") || "无";
  const removed = diff.removed.map((game) => game.name || game.gameId).slice(0, 8).join("、") || "无";
  const incomplete = file.categories.filter((item) => !item.complete).map((item) => `${item.path} ${item.incompleteReason}`).join("；");
  const subset = file.reconciliation.categoriesNotSubset.length
    ? file.reconciliation.categoriesNotSubset.map((item) => `${item.slug} 有 ${item.count} 个不在 all 中`).join("；")
    : "已完整翻页的分类游戏都在 all 中";
  const mismatched = file.reconciliation.providerChecks.filter((item) => !item.consistent).map((item) => `${item.providerCode} totalRecord ${item.totalRecord ?? "无"}、大厅 game_counts ${item.lobbyGameCounts ?? "无"}、厂商页 game_counts ${item.pageGameCounts ?? "无"}`);
  const dedupeDelta = file.reconciliation.allTotalRecord == null ? "无法比较" : `相差 ${file.reconciliation.allCollected - file.reconciliation.allTotalRecord}`;
  const statusText = Object.entries(file.statusCensus.status).map(([value, count]) => `${value}×${count}`).join("、") || "无";
  const providerStatusText = Object.entries(file.statusCensus.providerStatus).map(([value, count]) => `${value}×${count}`).join("、") || "无";
  const menuNotes = (file.menu || []).filter((item) => item.conclusion === "没有链接" || !item.path.startsWith("/casino/category/")).map((item) => `${item.name}/${item.group || "无分组"}：${item.conclusion}`).join("；");
  const menu = menuNotes ? `菜单入口：${menuNotes}。` : "菜单项都能在分类链接上找到。";
  const page = file.reconciliation.pageOnly.length ? `仅页面有 ${file.reconciliation.pageOnly.join("、")}。` : "页面分类链接都能在菜单中找到。";
  return [
    "游戏清单来自分类接口的跨页累计。",
    `all 去重 ${file.reconciliation.allCollected}，totalRecord ${file.reconciliation.allTotalRecord ?? "无"}，${dedupeDelta}。`,
    file.reconciliation.providerSumNote,
    mismatched.length ? `厂商三项计数不一致：${mismatched.join("；")}。` : "厂商 totalRecord、大厅 game_counts、厂商页 game_counts 三项一致。",
    `${subset}。`,
    menu,
    page,
    `status 取值 ${statusText}。provider_status 取值 ${providerStatusText}。卡片维护对照 ${formatMaintenanceCross(file.statusCensus)}。页面「维护中」文案 ${file.statusCensus.pageMaintenanceText} 处。${file.statusCensus.note}`,
    incomplete ? `未完成：${incomplete}。` : "已遍历的分类都完成了对账。",
    `新增 ${added}。消失 ${removed}。`,
    `总耗时 ${file.elapsedMs} ms。`,
    `all 翻页平均每页 ${file.allAveragePageMs ?? "无"} ms。`,
  ].join("");
}

function formatMaintenanceCross(census: StatusCensus) {
  const side = (label: string, rows: MaintenanceCrossRow[]) => rows.map((row) => `${label}=${row.value} 维护中 ${row.maintained}/未显示 ${row.clear}`).join("、");
  return `${side("status", census.maintenanceCross.status)}；${side("provider_status", census.maintenanceCross.providerStatus)}` || "无";
}

export type CatalogIntegrity = {
  complete: boolean;
  label: string;
  expectedTotal: number | null;
  receivedPages: number;
  expectedPages: number | null;
  missingPages: number[];
  collected: number;
  unique: number;
  investigations: Array<{ providerCode: string; totalRecord: number | null; lobbyGameCounts: number | null; pageGameCounts: number | null; note: string }>;
};

export function catalogIntegrity(file: Pick<GameCatalogFile, "categories" | "games" | "reconciliation">): CatalogIntegrity {
  const all = file.categories.find((item) => item.kind === "all" || item.slug === "all");
  const expectedPages = all?.totalPage ?? null;
  const listed = [...new Set(all?.receivedPages || [])].filter((page) => page > 0).sort((a, b) => a - b);
  const receivedPages = listed.length || all?.pages || 0;
  const missingPages = expectedPages && expectedPages > 0
    ? Array.from({ length: expectedPages }, (_, index) => index + 1).filter((page) => listed.length ? !listed.includes(page) : page > receivedPages)
    : [];
  const collected = all?.collected ?? file.reconciliation.allCollected;
  const unique = collected ?? 0;
  const expectedTotal = all?.totalRecord ?? file.reconciliation.allTotalRecord;
  const pageGap = missingPages.length > 0;
  const countGap = expectedTotal != null && collected !== expectedTotal;
  const complete = Boolean(all?.complete) && !pageGap && !countGap;
  const investigations = (file.reconciliation.providerChecks || []).filter((item) => !item.consistent).map((item) => ({
    providerCode: item.providerCode,
    totalRecord: item.totalRecord,
    lobbyGameCounts: item.lobbyGameCounts,
    pageGameCounts: item.pageGameCounts,
    note: "待调查",
  }));
  const missingText = pageGap ? (missingPages.length ? `缺少第 ${missingPages.join("、")} 页` : "页数不足") : all?.incompleteReason || "分类未完成";
  const label = complete
    ? "目录完整"
    : `目录不完整：${missingText}，已收到 ${receivedPages} 页、${collected ?? 0} 条，去重 ${unique}，预期 totalRecord ${expectedTotal ?? "无"}。不能开始全量检查。`;
  return { complete, label, expectedTotal, receivedPages, expectedPages, missingPages, collected: collected ?? 0, unique, investigations };
}

export function catalogSummary(file: GameCatalogFile) {
  const checks = file.reconciliation.providerChecks || [];
  const countsReady = file.reconciliation.allTotalRecord != null && checks.every((item) => item.totalRecord != null);
  return {
    elapsedMs: file.elapsedMs,
    allAveragePageMs: file.allAveragePageMs,
    categories: file.categories.map((item) => {
      const row = {
        path: item.path,
        apiKey: item.apiKey,
        totalRecord: item.totalRecord,
        totalPage: item.totalPage,
        depth: item.depth,
        pages: item.pages,
        complete: item.complete,
        fullyScanned: categoryFullyScanned(item),
        incompleteReason: item.incompleteReason,
        emptyStateCopy: item.emptyStateCopy,
      };
      return item.depth === "first" ? row : { ...row, collected: item.collected };
    }),
    providers: checks.map((item) => ({
      providerCode: item.providerCode,
      totalRecord: item.totalRecord,
      lobbyGameCounts: item.lobbyGameCounts,
      pageGameCounts: item.pageGameCounts,
      consistent: item.consistent,
    })),
    providerCount: checks.length,
    providerGameCountSum: file.reconciliation.providerTotalSum,
    providerCountDelta: countsReady ? file.reconciliation.providerTotalSum - (file.reconciliation.allTotalRecord ?? 0) : null,
    allTotalRecord: file.reconciliation.allTotalRecord,
    allCollected: file.reconciliation.allCollected,
    allDedupedDelta: file.reconciliation.allTotalRecord == null ? null : file.reconciliation.allCollected - file.reconciliation.allTotalRecord,
    unionSize: file.games.length,
    menu: (file.menu || []).map((item) => ({ name: item.name, group: item.group, path: item.path, conclusion: item.conclusion })),
    menuOnly: (file.menu || []).filter((item) => item.conclusion === "没有链接" || !item.path.startsWith("/casino/category/")).map((item) => ({ name: item.name, group: item.group, conclusion: item.conclusion })),
    pageOnly: file.reconciliation.pageOnly,
    categoriesNotSubset: file.reconciliation.categoriesNotSubset,
    maintenanceCross: file.statusCensus.maintenanceCross,
  };
}

export function catalogSnapshotFile(environmentId: string, snapshotId: string) {
  const environment = environmentId.replace(/[^a-zA-Z0-9_-]/g, "");
  const snapshot = snapshotId.replace(/[^a-zA-Z0-9_-]/g, "");
  if (!environment || !snapshot) throw new Error("目录快照缺少环境或编号");
  const root = process.env.GAME_CATALOG_DIR || path.join(artifactDir(), "game-catalogs");
  return path.join(root, environment, snapshot, "games.json");
}

export function catalogSnapshotMetaFile(environmentId: string, snapshotId: string) {
  return path.join(path.dirname(catalogSnapshotFile(environmentId, snapshotId)), "meta.json");
}

export function catalogVersionFile(environmentId: string) {
  const environment = environmentId.replace(/[^a-zA-Z0-9_-]/g, "");
  if (!environment) throw new Error("目录快照缺少环境");
  const root = process.env.GAME_CATALOG_DIR || path.join(artifactDir(), "game-catalogs");
  return path.join(root, environment, "version.json");
}

export async function loadGameCatalog(filePath: string): Promise<GameCatalogFile | null> {
  try {
    const parsed = JSON.parse(await readFile(filePath, "utf8")) as Partial<GameCatalogFile>;
    if (!parsed || !Array.isArray(parsed.games)) return null;
    if (Array.isArray(parsed.categories)) {
      parsed.categories = parsed.categories.map((item) => ({ ...item, fullyScanned: categoryFullyScanned(item) }));
    }
    return parsed as GameCatalogFile;
  } catch {
    return null;
  }
}

export async function persistGameCatalog(filePath: string, next: Omit<GameCatalogFile, "notice"> & { notice?: string }, extraNote = "", baseline?: CatalogGame[]) {
  const previous = baseline ?? (await loadGameCatalog(filePath))?.games ?? [];
  const merged = mergeCatalogGames(previous, next.games, next.generatedAt);
  const file: GameCatalogFile = { ...next, games: merged.games, notice: "" };
  file.notice = `${next.notice || describeCatalog(file, merged)}${extraNote}`;
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, JSON.stringify(file, null, 2));
  return { file, added: merged.added, removed: merged.removed };
}
