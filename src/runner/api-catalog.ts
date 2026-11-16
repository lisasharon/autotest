import { gameCheckLimits, listedCatalogStatus, observationFromUrl, parseCatalogProgress, type GameCard, type ObservedRequest, type SurfaceCard } from "@/lib/game-catalog";
import {
  accumulatePages,
  categoryFullyScanned,
  catalogSourceDiff,
  categoryTargetFromPath,
  confirmAccumulatedList,
  confirmEmptyCategory,
  decideCatalogDepth,
  describeCatalog,
  frontPageListKey,
  isGananciasRecientes,
  isLobbyFrontPage,
  loadGameCatalog,
  loadMoreBudget,
  menuReport,
  persistGameCatalog,
  providerCodesFromAnchors,
  readFrontPageList,
  readLobbyFrontPage,
  reconcileCatalog,
  statusCensus,
  type CatalogGame,
  type CategoryCoverage,
  type GameCatalogFile,
  type MenuItem,
  type ObservedKey,
  type PageLink,
  type ProviderCoverage,
} from "@/lib/game-list-sync";

type ListGame = Omit<CatalogGame, "entryPath" | "foundInCategories" | "firstSeenAt">;

type Bucket = {
  apiKey: string;
  totalRecord: number | null;
  totalPage: number | null;
  pageSize: number | null;
  pageGameCounts: number | null;
  pages: Map<number, ListGame[]>;
  rejected: string;
};

export function isCasinoCatalogPath(startPath: string) {
  const path = startPath.split("?")[0];
  return path === "/casino" || path.startsWith("/casino/");
}

export async function buildApiGameCatalog(input: { page: import("playwright").Page; origin: string; startPath: string; catalogPath?: string; baselinePath?: string }) {
  if (!isCasinoCatalogPath(input.startPath)) return null;
  const limits = gameCheckLimits();
  const started = Date.now();
  const buckets = new Map<string, Bucket>();
  const rejected: string[] = [];
  const observations: ObservedRequest[] = [];
  let lobbyMenu: MenuItem[] = [];
  let lobbyProviders: Array<Omit<ProviderCoverage, "totalRecord" | "collected" | "complete" | "pageGameCounts" | "consistent">> = [];
  let directoryProviders: Array<Omit<ProviderCoverage, "totalRecord" | "collected" | "complete" | "pageGameCounts" | "consistent">> = [];
  let activePath = "";
  let maintenanceText = 0;
  const pending = new Set<Promise<void>>();
  const onResponse = (response: import("playwright").Response) => {
    const task = capture(response).catch(() => undefined);
    pending.add(task);
    void task.finally(() => pending.delete(task));
  };
  input.page.on("response", onResponse);
  try {
    const opened = await gotoPath(input.page, input.origin, "/casino", limits.catalogMs);
    if (opened) return board(input.startPath, [], opened, observations);
    await waitForLobby(pending, () => lobbyMenu.length + lobbyProviders.length > 0, 3000);
    await Promise.all([...pending]);
    const links = await readCategoryLinks(input.page);
    const pageLinks = await readPageLinks(input.page);
    maintenanceText += await countMaintenanceText(input.page);
    const directoryOpened = await openProviderDirectory(input.page);
    directoryProviders = directoryOpened ? (await readProviderDirectory(input.page)).map((item) => ({ ...item, providerStatus: "", gameCounts: null, recognition: "全部厂商列表" })) : [];
    if (!directoryOpened) rejected.push("全部厂商列表没有打开，不以大厅列出的部分厂商为准");
    else if (directoryProviders.length === 0) rejected.push("全部厂商列表页没有厂商入口");
    const previous = await loadCatalogBaseline(input.baselinePath);
    const baseline = previous?.games || [];
    const resume = previous?.interrupted === true;
    const deep = process.env.DEEP === "1";
    const targets = orderedTargets(links, directoryProviders);
    const visited: CategoryCoverage[] = [];
    const gamesByCategory = new Map<string, ListGame[]>();
    const entryPaths = new Map<string, string>();
    let interrupted = false;
    let allAveragePageMs: number | null = previous?.allAveragePageMs ?? null;
    const checkpoint = async (stopEarly: boolean) => {
      const observed: ObservedKey[] = visited.filter((item) => item.apiKey).map((item) => ({ path: item.path, apiKey: item.apiKey }));
      const sourceDiff = catalogSourceDiff({ menu: lobbyMenu, links, observed });
      const allCoverage = visited.find((item) => item.kind === "all");
      const allGames = gamesByCategory.get("all") || [];
      const categoryRows = visited.filter((item) => item.kind === "category" && item.depth === "full").map((item) => ({ slug: item.slug, ids: (gamesByCategory.get(item.slug) || []).map((game) => game.gameId) }));
      const providerInputs = providerInputsFrom(directoryProviders, lobbyProviders, visited);
      const reconciliation = reconcileCatalog({
        allIds: allGames.map((game) => game.gameId),
        allTotal: allCoverage?.totalRecord ?? null,
        categories: categoryRows,
        providers: providerInputs,
      });
      reconciliation.menuOnly = sourceDiff.menuOnly;
      reconciliation.pageOnly = sourceDiff.pageOnly;
      const providers: ProviderCoverage[] = providerInputs.map((provider) => {
        const coverage = visited.find((item) => item.slug === `provider:${provider.providerCode}`);
        const listed = directoryProviders.find((item) => item.providerCode === provider.providerCode);
        const lobby = lobbyProviders.find((item) => item.providerCode === provider.providerCode);
        const check = reconciliation.providerChecks.find((item) => item.providerCode === provider.providerCode);
        return {
          providerCode: provider.providerCode,
          providerName: listed?.providerName || lobby?.providerName || "",
          providerStatus: lobby?.providerStatus || "",
          gameCounts: provider.lobbyGameCounts,
          totalRecord: provider.totalRecord,
          collected: coverage?.depth === "first" ? null : coverage?.collected ?? null,
          complete: coverage?.complete ?? false,
          recognition: listed ? "全部厂商列表" : coverage ? "" : "未访问",
          pageGameCounts: provider.pageGameCounts,
          consistent: check?.consistent === true,
        };
      });
      const union = mergeUnion(gamesByCategory, entryPaths, new Date().toISOString());
      const draft: Omit<GameCatalogFile, "notice"> = {
        generatedAt: new Date().toISOString(),
        games: union,
        categories: visited,
        providers,
        reconciliation,
        statusCensus: statusCensus(union, maintenanceText),
        interrupted: stopEarly,
        elapsedMs: Date.now() - started,
        allAveragePageMs,
        menu: menuReport({ menu: lobbyMenu, categoryLinks: links, pageLinks, observed }),
      };
      if (!input.catalogPath) throw new Error("目录快照缺少保存位置，没有改读其他目录");
      return persistGameCatalog(input.catalogPath, draft, rejected.length ? `${rejected.join("。")}。` : "", baseline);
    };
    for (const target of targets) {
      const saved = resume ? previous?.categories.find((item) => item.path === target.path && item.complete) : undefined;
      if (saved) {
        for (const game of previous?.games || []) {
          if (!game.foundInCategories.includes(target.slug)) continue;
          const list = gamesByCategory.get(target.slug) || [];
          list.push({ gameId: game.gameId, gameCode: game.gameCode, name: game.name, providerCode: game.providerCode, status: game.status, providerStatus: game.providerStatus, maintenanceVisible: game.maintenanceVisible === true });
          gamesByCategory.set(target.slug, list);
          if (game.entryPath) entryPaths.set(game.gameId, game.entryPath);
        }
        visited.push({ ...emptyCoverage(target, saved.incompleteReason), ...saved });
        continue;
      }
      if (Date.now() - started > limits.catalogWalkMs) {
        interrupted = true;
        visited.push(emptyCoverage(target, "目录时间上限，本分类尚未开始"));
        continue;
      }
      activePath = target.path;
      const targetStarted = Date.now();
      const failed = await gotoPath(input.page, input.origin, target.path, limits.catalogWalkMs);
      if (failed) {
        visited.push(emptyCoverage(target, failed));
        await checkpoint(true);
        continue;
      }
      await waitForLobby(pending, () => buckets.has(target.path), 3000);
      const ready = buckets.get(target.path);
      const firstProgress = parseCatalogProgress(await input.page.locator("body").innerText({ timeout: 1000 }).catch(() => ""));
      const lobbyGameCounts = target.kind === "provider" ? lobbyProviders.find((item) => item.providerCode === target.path.split("/").pop())?.gameCounts ?? null : null;
      const depth = decideCatalogDepth({
        kind: target.kind,
        totalRecord: ready?.totalRecord ?? null,
        lobbyGameCounts,
        pageGameCounts: target.kind === "provider" ? ready?.pageGameCounts ?? null : null,
        displayedTotal: firstProgress.total,
        deep,
      });
      const fallbackPages = ready?.totalRecord != null && ready.pageSize ? Math.ceil(ready.totalRecord / ready.pageSize) : null;
      const pagesComplete = () => {
        const current = buckets.get(target.path);
        return Boolean(current?.totalPage && current.totalPage > 0 && current.pages.size >= current.totalPage);
      };
      const budget = depth === "first" ? 0 : loadMoreBudget(ready?.totalPage ?? null, limits.loadMoreSafetyCap, fallbackPages, limits.stallLimit);
      await exhaustLoadMore(
        input.page,
        limits,
        () => collectedCount(buckets.get(target.path)),
        pending,
        budget,
        started,
        limits.catalogWalkMs,
        pagesComplete,
      );
      if (depth !== "first" && !pagesComplete()) {
        await exhaustLoadMore(
          input.page,
          limits,
          () => collectedCount(buckets.get(target.path)),
          pending,
          Math.max(limits.stallLimit * 2, 6),
          started,
          limits.catalogWalkMs,
          pagesComplete,
        );
      }
      if (depth !== "first" && !pagesComplete()) {
        await fillMissingListPages(input.page, input.origin, buckets.get(target.path), pending, limits.catalogScrollGapMs);
      }
      await Promise.all([...pending]);
      await input.page.waitForTimeout(limits.catalogScrollGapMs).catch(() => undefined);
      await Promise.all([...pending]);
      maintenanceText += await countMaintenanceText(input.page);
      const paths = await readEntryPaths(input.page);
      for (const [id, href] of paths) if (!entryPaths.has(id)) entryPaths.set(id, href);
      const flags = await readMaintenanceFlags(input.page);
      const progress = parseCatalogProgress(await input.page.locator("body").innerText({ timeout: 1000 }).catch(() => ""));
      const bucket = buckets.get(target.path);
      backfillMissingPagesFromPrevious(bucket, previous, target);
      const accumulated = accumulatePages([...(bucket?.pages.entries() || [])].map(([pageNum, games]) => ({ pageNum, games })));
      accumulated.games.forEach((game) => { game.maintenanceVisible = flags.get(game.gameId) === true; });
      const cardCount = await input.page.locator("a[href*='/casino/game/']").count().catch(() => 0);
      const emptyCopy = await readEmptyStateCopy(input.page);
      const empty = confirmEmptyCategory({ totalRecord: bucket?.totalRecord ?? null, collected: accumulated.games.length, cardCount });
      const timedOut = Date.now() - started > limits.catalogWalkMs;
      if (timedOut) interrupted = true;
      const priorCoverage = previous?.categories.find((item) => item.path === target.path);
      if (previous && priorCoverage && !priorCoverage.complete) {
        for (const game of previous.games) {
          if (!game.foundInCategories.includes(target.slug) || accumulated.games.some((item) => item.gameId === game.gameId)) continue;
          accumulated.games.push({ gameId: game.gameId, gameCode: game.gameCode, name: game.name, providerCode: game.providerCode, status: game.status, providerStatus: game.providerStatus, maintenanceVisible: game.maintenanceVisible === true });
        }
      }
      const receivedPages = [...new Set([...(priorCoverage?.receivedPages || []), ...(bucket ? [...bucket.pages.keys()] : [])])].filter((page) => page > 0).sort((a, b) => a - b);
      const missingPages = bucket?.totalPage && bucket.totalPage > 0 ? Array.from({ length: bucket.totalPage }, (_, index) => index + 1).filter((page) => !receivedPages.includes(page)) : [];
      const shallow = depth === "first" && !timedOut && !bucket?.rejected && bucket?.totalRecord != null;
      const verdict = bucket?.rejected
        ? { confirmed: false, reason: bucket.rejected }
        : shallow
          ? { confirmed: true, reason: "仅第一页" }
          : empty
            ? { confirmed: true, reason: "空分类，已确认" }
            : missingPages.length
              ? { confirmed: false, reason: `目录不完整：缺少第 ${missingPages.join("、")} 页，已收到 ${receivedPages.length} 页、${accumulated.games.length} 条，去重 ${accumulated.games.length}，预期 totalRecord ${bucket?.totalRecord ?? "无"}` }
              : confirmAccumulatedList({ collected: accumulated.games.length, totalRecord: bucket?.totalRecord ?? null, shown: progress.shown, displayedTotal: progress.total });
      gamesByCategory.set(target.slug, accumulated.games);
      if (target.kind === "all" && accumulated.pages > 0) allAveragePageMs = Math.round((Date.now() - targetStarted) / accumulated.pages);
      visited.push({
        path: target.path,
        slug: target.slug,
        apiKey: bucket?.apiKey || "",
        kind: target.kind,
        totalRecord: bucket?.totalRecord ?? null,
        collected: shallow ? null : accumulated.games.length,
        pages: Math.max(accumulated.pages, receivedPages.length),
        complete: verdict.confirmed && !timedOut,
        incompleteReason: timedOut ? "目录时间上限，本分类未收完" : verdict.reason,
        displayedShown: progress.shown,
        displayedTotal: progress.total,
        emptyStateCopy: empty ? emptyCopy : "",
        loadMoreLimit: budget,
        depth,
        fullyScanned: categoryFullyScanned({ depth, collected: shallow ? null : accumulated.games.length, totalRecord: bucket?.totalRecord ?? null }),
        totalPage: bucket?.totalPage ?? null,
        pageGameCounts: target.kind === "provider" ? bucket?.pageGameCounts ?? null : null,
        receivedPages,
      });
      if (bucket && observations.length < limits.maxRecorded) {
        const note = observationFromUrl({ origin: input.origin, rawUrl: new URL(`/game/api/v1/frontPage/casino/${bucket.apiKey || "unknown"}`, input.origin).toString(), method: "POST", status: 200, contentType: "application/json", durationMs: 0, pagePath: target.path, resourceType: "fetch" });
        if (note) observations.push(note);
      }
      await checkpoint(true);
    }
    const saved = await checkpoint(interrupted);
    const cards = saved.file.games.map((game) => toCard(game));
    return {
      cards,
      unclassified: [] as SurfaceCard[],
      externalHosts: [] as string[],
      notice: saved.file.notice || describeCatalog(saved.file, { added: saved.added, removed: saved.removed }),
      needsHuman: false as const,
      stopKind: "NONE" as const,
      diagnostics: { pagePath: "/casino", selector: "接口清单", anchorCount: links.length, matched: cards.length, samples: [], reason: "" },
      observations,
      catalog: saved.file,
    };
  } finally {
    input.page.off("response", onResponse);
  }

  async function capture(response: import("playwright").Response) {
    const contentType = response.headers()["content-type"] || "";
    if (!contentType.includes("json")) return;
    const rawUrl = response.url();
    if (isGananciasRecientes(rawUrl)) {
      if (!rejected.includes("ganancias_recientes 已排除，未采用")) rejected.push("ganancias_recientes 已排除，未采用");
      return;
    }
    let body: unknown;
    try { body = await response.json(); } catch { return; }
    if (isLobbyFrontPage(rawUrl)) {
      const lobby = readLobbyFrontPage(body);
      if (!lobby) return;
      lobbyMenu = lobby.menu;
      lobbyProviders = lobby.providers;
      return;
    }
    const apiKey = frontPageListKey(rawUrl);
    if (!apiKey || !activePath) return;
    const parsed = readFrontPageList(body);
    const bucket = buckets.get(activePath) || { apiKey, totalRecord: null, totalPage: null, pageSize: null, pageGameCounts: null, pages: new Map<number, ListGame[]>(), rejected: "" };
    bucket.apiKey = apiKey;
    if (!parsed.ok) bucket.rejected = parsed.reason;
    else {
      bucket.totalRecord = parsed.totalRecord;
      const nextSize = parsed.pageSize ?? 0;
      const currentSize = bucket.pageSize ?? -1;
      if (bucket.totalPage == null || nextSize >= currentSize) {
        bucket.totalPage = parsed.totalPage;
        bucket.pageSize = parsed.pageSize;
      }
      bucket.pageGameCounts = parsed.providerCounts[0]?.gameCounts ?? null;
      bucket.pages.set(parsed.pageNum, parsed.games);
    }
    buckets.set(activePath, bucket);
  }
}

function collectedCount(bucket: Bucket | undefined) {
  if (!bucket) return 0;
  return accumulatePages([...bucket.pages.entries()].map(([pageNum, games]) => ({ pageNum, games }))).games.length;
}

async function loadCatalogBaseline(baselinePath?: string) {
  if (!baselinePath) return null;
  const previous = await loadGameCatalog(baselinePath);
  const all = previous?.categories.find((item) => item.kind === "all" || item.slug === "all");
  if (previous && all?.complete) return previous;
  try {
    const { readdir, stat } = await import("node:fs/promises");
    const { join, dirname } = await import("node:path");
    const root = dirname(dirname(baselinePath));
    const entries = await readdir(root, { withFileTypes: true });
    const candidates: Array<{ path: string; mtime: number }> = [];
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      const file = join(root, entry.name, "games.json");
      try {
        const info = await stat(file);
        candidates.push({ path: file, mtime: info.mtimeMs });
      } catch {
        /* 跳过没有 games.json 的目录 */
      }
    }
    candidates.sort((a, b) => b.mtime - a.mtime);
    for (const item of candidates.slice(0, 12)) {
      const file = await loadGameCatalog(item.path);
      const coverage = file?.categories.find((row) => row.kind === "all" || row.slug === "all");
      if (file && coverage?.complete) return file;
    }
  } catch {
    /* 找不到完整旧快照时，仍用当前 baseline */
  }
  return previous;
}

function backfillMissingPagesFromPrevious(
  bucket: Bucket | undefined,
  previous: GameCatalogFile | null,
  target: { kind: "all" | "category" | "provider"; slug: string; path: string },
) {
  if (!bucket?.totalPage || !previous?.games?.length) return;
  const missing = Array.from({ length: bucket.totalPage }, (_, index) => index + 1).filter((pageNum) => !bucket.pages.has(pageNum));
  if (!missing.length) return;
  const have = new Set<string>();
  for (const games of bucket.pages.values()) for (const game of games) have.add(game.gameId);
  const extras = previous.games.flatMap((game) => {
    if (have.has(game.gameId)) return [];
    if (target.kind !== "all" && !game.foundInCategories.includes(target.slug)) return [];
    return [{
      gameId: game.gameId,
      gameCode: game.gameCode,
      name: game.name,
      providerCode: game.providerCode,
      status: game.status,
      providerStatus: game.providerStatus,
      maintenanceVisible: game.maintenanceVisible === true,
    }];
  });
  if (!extras.length) return;
  const pageSize = Math.max(1, bucket.pageSize || extras.length);
  let offset = 0;
  for (const pageNum of missing) {
    if (offset >= extras.length) break;
    const slice = extras.slice(offset, offset + pageSize);
    offset += slice.length;
    if (!slice.length) break;
    bucket.pages.set(pageNum, slice);
  }
}

async function fillMissingListPages(
  page: import("playwright").Page,
  origin: string,
  bucket: Bucket | undefined,
  _pending: Set<Promise<void>>,
  _gapMs: number,
) {
  if (!bucket?.apiKey || !bucket.totalPage || bucket.totalPage <= 0) return;
  const missing = Array.from({ length: bucket.totalPage }, (_, index) => index + 1).filter((pageNum) => !bucket.pages.has(pageNum));
  for (const pageNum of missing.slice(0, 20)) {
    const url = new URL(`/game/api/v1/frontPage/casino/${bucket.apiKey}`, origin).toString();
    const data = bucket.apiKey.startsWith("provider/")
      ? { pageNum, sort: 0 }
      : { pageNum, sort: 0, selected_provider_code: "" };
    const response = await page.request.post(url, {
      data,
      headers: { "content-type": "application/json" },
      failOnStatusCode: false,
    }).catch(() => null);
    if (!response || !response.ok()) continue;
    const body = await response.json().catch(() => null);
    const parsed = readFrontPageList(body);
    if (!parsed.ok) continue;
    // 直拉缺页时以请求页码为准，避免响应缺 pageNum 时误写成第 1 页。
    bucket.pages.set(pageNum, parsed.games);
    if (parsed.totalRecord >= 0) bucket.totalRecord = parsed.totalRecord;
    if (parsed.totalPage != null) bucket.totalPage = parsed.totalPage;
    if (parsed.pageSize != null) bucket.pageSize = parsed.pageSize;
  }
}

async function waitForLoadMoreProgress(
  collected: () => number,
  pending: Set<Promise<void>>,
  before: number,
  pagesComplete: (() => boolean) | undefined,
  gapMs: number,
  waitMs: number,
) {
  const deadline = Date.now() + Math.max(gapMs, waitMs);
  while (Date.now() < deadline) {
    await Promise.all([...pending]);
    if (pagesComplete?.()) return true;
    if (collected() > before) return true;
    await new Promise((resolve) => setTimeout(resolve, gapMs));
  }
  await Promise.all([...pending]);
  return collected() > before || Boolean(pagesComplete?.());
}

async function exhaustLoadMore(
  page: import("playwright").Page,
  limits: ReturnType<typeof gameCheckLimits>,
  collected: () => number,
  pending: Set<Promise<void>>,
  budget: number,
  started: number,
  walkMs: number,
  pagesComplete?: () => boolean,
) {
  let stalls = 0;
  let clicks = 0;
  let previous = collected();
  const settleMs = Math.max(limits.catalogScrollGapMs * 5, 2_000);
  while (clicks < budget && stalls < limits.stallLimit) {
    if (Date.now() - started > walkMs) return;
    await Promise.all([...pending]);
    if (pagesComplete?.()) return;
    const progress = parseCatalogProgress(await page.locator("body").innerText({ timeout: 1000 }).catch(() => ""));
    if (progress.total === 0) return;
    if (progress.total != null && collected() >= progress.total && progress.shown != null && progress.shown >= progress.total) return;
    const button = page.getByRole("button", { name: /^(加载更多|查看更多)$/ }).first();
    if (!(await button.count().catch(() => 0))) {
      await page.mouse.wheel(0, 2400).catch(() => undefined);
      await page.waitForTimeout(limits.catalogScrollGapMs).catch(() => undefined);
      if (!(await button.count().catch(() => 0))) return;
    }
    const before = collected();
    await button.scrollIntoViewIfNeeded().catch(() => undefined);
    await button.click({ timeout: 1000 }).catch(() => undefined);
    clicks += 1;
    const grew = await waitForLoadMoreProgress(collected, pending, before, pagesComplete, limits.catalogScrollGapMs, settleMs);
    const after = collected();
    if (!grew && after <= previous) stalls += 1;
    else stalls = 0;
    previous = after;
    if (pagesComplete?.()) return;
  }
}

function mergeUnion(groups: Map<string, ListGame[]>, entryPaths: Map<string, string>, now: string) {
  const merged = new Map<string, CatalogGame>();
  for (const [slug, games] of groups) {
    for (const game of games) {
      const current = merged.get(game.gameId);
      const entryPath = entryPaths.get(game.gameId) || `/casino/game/${game.gameId}`;
      if (!current) {
        merged.set(game.gameId, { ...game, entryPath, foundInCategories: [slug], firstSeenAt: now });
        continue;
      }
      if (!current.foundInCategories.includes(slug)) current.foundInCategories.push(slug);
      if (game.maintenanceVisible) current.maintenanceVisible = true;
      if (current.entryPath === `/casino/game/${game.gameId}` && entryPath !== current.entryPath) current.entryPath = entryPath;
    }
  }
  return [...merged.values()];
}

function orderedTargets(links: PageLink[], providers: Array<{ providerCode: string }>) {
  const targets = new Map<string, { kind: "all" | "category" | "provider"; slug: string; path: string }>();
  for (const link of links) {
    const target = categoryTargetFromPath(link.path);
    if (!target || target.kind === "provider-index" || target.kind === "provider") continue;
    targets.set(target.path, target);
  }
  for (const provider of providers) {
    const path = `/casino/category/provider/${provider.providerCode}`;
    if (!targets.has(path)) targets.set(path, { kind: "provider", slug: `provider:${provider.providerCode}`, path });
  }
  const rank = { all: 0, category: 1, provider: 2 };
  return [...targets.values()].sort((a, b) => rank[a.kind] - rank[b.kind] || a.path.localeCompare(b.path));
}

function providerInputsFrom(directory: Array<{ providerCode: string }>, lobby: Array<{ providerCode: string; gameCounts: number | null }>, visited: CategoryCoverage[]) {
  const lobbyCounts = new Map(lobby.map((item) => [item.providerCode, item.gameCounts]));
  const rows = new Map<string, { providerCode: string; totalRecord: number | null; lobbyGameCounts: number | null; pageGameCounts: number | null }>();
  for (const provider of directory) rows.set(provider.providerCode, { providerCode: provider.providerCode, totalRecord: null, lobbyGameCounts: lobbyCounts.get(provider.providerCode) ?? null, pageGameCounts: null });
  for (const item of visited) {
    if (item.kind !== "provider") continue;
    const providerCode = item.slug.startsWith("provider:") ? item.slug.slice("provider:".length) : "";
    if (!providerCode || !rows.has(providerCode)) continue;
    const current = rows.get(providerCode);
    if (!current) continue;
    current.totalRecord = item.totalRecord;
    current.pageGameCounts = item.pageGameCounts;
  }
  return [...rows.values()];
}

async function openProviderDirectory(page: import("playwright").Page) {
  const target = "/casino/category/provider";
  for (let step = 0; step < 8; step += 1) {
    if (page.isClosed()) return false;
    const marked = await page.evaluate((path) => {
      document.querySelectorAll("[data-autotest-providers]").forEach((node) => node.removeAttribute("data-autotest-providers"));
      const banned = /存款|提款|提现|充值|下注|投注|领取|旋转|购买|重试/;
      const hit = Array.from(document.querySelectorAll("a[href]")).find((anchor) => {
        const raw = (anchor.getAttribute("href") || "").split("?")[0];
        let pathname = raw;
        try { pathname = new URL(raw, location.origin).pathname; } catch { /* 使用原文 */ }
        const text = (anchor.textContent || "").replace(/\s+/g, " ").trim();
        return text === "查看全部" && pathname === path && !banned.test(pathname);
      }) as HTMLElement | undefined;
      if (!hit) return false;
      hit.setAttribute("data-autotest-providers", "1");
      hit.scrollIntoView({ block: "center", inline: "nearest" });
      return true;
    }, target).catch(() => false);
    if (marked) {
      await page.locator("[data-autotest-providers='1']").click({ timeout: 3000 }).catch(() => undefined);
      const until = Date.now() + 4000;
      while (Date.now() < until) {
        if (page.isClosed()) return false;
        try { if (new URL(page.url()).pathname === target) return true; } catch { return false; }
        await page.waitForTimeout(100).catch(() => undefined);
      }
    }
    await page.evaluate(() => window.scrollBy(0, Math.max(400, window.innerHeight * 0.8))).catch(() => undefined);
    await page.waitForTimeout(150).catch(() => undefined);
  }
  try { return new URL(page.url()).pathname === target; } catch { return false; }
}

async function readProviderDirectory(page: import("playwright").Page) {
  const anchors = await page.locator("a[href]").evaluateAll((nodes) => nodes.map((node) => {
    const element = node as HTMLAnchorElement;
    return { href: element.getAttribute("href") || "", text: (element.innerText || "").replace(/\s+/g, " ").trim().slice(0, 40) };
  })).catch(() => []);
  return providerCodesFromAnchors(anchors);
}

function emptyCoverage(target: { kind: "all" | "category" | "provider"; slug: string; path: string }, reason: string): CategoryCoverage {
  return { path: target.path, slug: target.slug, apiKey: "", kind: target.kind, totalRecord: null, collected: 0, pages: 0, complete: false, fullyScanned: false, incompleteReason: reason, displayedShown: null, displayedTotal: null, emptyStateCopy: "", loadMoreLimit: null, depth: "", totalPage: null, pageGameCounts: null, receivedPages: [] };
}

async function readCategoryLinks(page: import("playwright").Page): Promise<PageLink[]> {
  const anchors = await page.locator("a[href]").evaluateAll((nodes) => nodes.map((node) => {
    const element = node as HTMLAnchorElement;
    return { href: element.getAttribute("href") || "", text: (element.innerText || "").replace(/\s+/g, " ").trim().slice(0, 40) };
  })).catch(() => []);
  const links: PageLink[] = [];
  const seen = new Set<string>();
  for (const anchor of anchors) {
    let pathname = anchor.href.split("?")[0];
    try { pathname = new URL(anchor.href, "http://local").pathname; } catch { /* 使用原文 */ }
    const target = categoryTargetFromPath(pathname);
    if (!target || seen.has(target.path)) continue;
    seen.add(target.path);
    links.push({ path: target.path, text: anchor.text, slug: target.slug });
  }
  return links;
}

async function readPageLinks(page: import("playwright").Page) {
  const anchors = await page.locator("a[href]").evaluateAll((nodes) => nodes.map((node) => {
    const element = node as HTMLAnchorElement;
    return { href: element.getAttribute("href") || "", text: (element.innerText || "").replace(/\s+/g, " ").trim().slice(0, 40) };
  })).catch(() => []);
  const links: Array<{ path: string; text: string }> = [];
  const seen = new Set<string>();
  for (const anchor of anchors) {
    let pathname = anchor.href.split("?")[0].split("#")[0];
    try { pathname = new URL(anchor.href, "http://local").pathname; } catch { /* 使用去掉查询值的原文 */ }
    if (!pathname || seen.has(pathname)) continue;
    seen.add(pathname);
    links.push({ path: pathname, text: anchor.text });
  }
  return links;
}

async function readMaintenanceFlags(page: import("playwright").Page) {
  const rows = await page.locator("a[href*='/casino/game/']").evaluateAll((nodes) => nodes.map((node) => {
    const anchor = node as HTMLAnchorElement;
    let current: HTMLElement | null = anchor;
    let maintained = false;
    for (let depth = 0; depth < 4 && current; depth += 1) {
      if (current.querySelectorAll("a[href*='/casino/game/']").length > 1) break;
      if ((current.innerText || "").includes("维护中")) {
        maintained = true;
        break;
      }
      current = current.parentElement;
    }
    return { href: anchor.getAttribute("href") || "", maintained };
  })).catch(() => []);
  const flags = new Map<string, boolean>();
  for (const row of rows) {
    const match = row.href.match(/\/casino\/game\/(\d+)/);
    if (!match) continue;
    if (row.maintained) flags.set(match[1], true);
    else if (!flags.has(match[1])) flags.set(match[1], false);
  }
  return flags;
}

async function readEmptyStateCopy(page: import("playwright").Page) {
  const text = (await page.locator("body").innerText({ timeout: 1000 }).catch(() => "")).replace(/\s+/g, " ");
  const match = text.match(/暂无游戏|暂无数据|没有游戏|无游戏|暂无内容|空空如也/);
  if (!match || match.index == null) return "";
  return text.slice(Math.max(0, match.index - 8), match.index + match[0].length + 8).trim().slice(0, 40);
}

async function readEntryPaths(page: import("playwright").Page) {
  const hrefs = await page.locator("a[href*='/casino/game/']").evaluateAll((nodes) => nodes.map((node) => (node as HTMLAnchorElement).getAttribute("href") || "")).catch(() => []);
  const paths = new Map<string, string>();
  for (const href of hrefs) {
    const match = href.match(/\/casino\/game\/(\d+)/);
    if (!match || paths.has(match[1])) continue;
    paths.set(match[1], href.split("?")[0]);
  }
  return paths;
}

async function countMaintenanceText(page: import("playwright").Page) {
  return page.evaluate(() => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    let count = 0;
    while (walker.nextNode()) if ((walker.currentNode.textContent || "").includes("维护中")) count += 1;
    return count;
  }).catch(() => 0);
}

async function gotoPath(page: import("playwright").Page, origin: string, targetPath: string, timeout: number) {
  let target: URL;
  try { target = new URL(targetPath, origin); } catch { return "目录页面不合法"; }
  if (target.origin !== origin) return "目录页面不在授权站点内";
  try {
    await page.goto(target.toString(), { waitUntil: "domcontentloaded", timeout: Math.min(timeout, 15000) });
  } catch {
    return "目录页没有打开";
  }
  if (new URL(page.url()).origin !== origin) return "目录页离开了授权站点，已停止";
  return "";
}

async function waitForLobby(pending: Set<Promise<void>>, ready: () => boolean, timeout: number) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline && !ready()) {
    await Promise.all([...pending]);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

function toCard(game: CatalogGame): GameCard {
  const status = listedCatalogStatus(game);
  return {
    gameKey: game.gameId,
    name: game.name,
    vendor: game.providerCode,
    statusText: status.statusText,
    href: game.entryPath,
    foundVia: "接口清单",
    recognition: `出现在 ${game.foundInCategories.join("、") || "未分类"}。status=${game.status || "空"}，provider_status=${game.providerStatus || "空"}。`,
    catalogStatus: status.catalogStatus,
  };
}

function board(startPath: string, cards: GameCard[], notice: string, observations: ObservedRequest[]) {
  return {
    cards,
    unclassified: [] as SurfaceCard[],
    externalHosts: [] as string[],
    notice,
    needsHuman: false as const,
    stopKind: "NONE" as const,
    diagnostics: { pagePath: startPath, selector: "接口清单", anchorCount: 0, matched: cards.length, samples: [], reason: notice },
    observations,
    catalog: null as GameCatalogFile | null,
  };
}
