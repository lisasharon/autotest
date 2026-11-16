import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { artifactDir } from "@/lib/config";
import { assessLaunchSignals, beginIframeDocument, buildLaunchMeta, canLaunchGame, capWait, cardFromCatalogGame, cardFromGameLink, catalogAdvance, catalogCoverage, catalogFailureReason, catalogPageKey, choosePatrolQueue, completeIframeDocument, decideHref, failIframeDocument, formatCatalogAmount, formatCheckEvidence, frameEndpoint, GAME_LOAD_FAILURE_SOURCE, gameCheckLimits, GAME_CHECK_LIMITS, iframeFailureApplies, interpretRecordedCards, isAllowedGameHost, judgeEntry, observationFromUrl, orderSelectedQueue, parseCatalogProgress, pathIdConflict, pendingHostObservation, publicFrameUrl, publishIframeLoads, queryIdConflict, readLaunchRoute, sampleCardsPerVendor, SELECTED_RECHECK_LIMIT, selectedLaunchAllowance, selectCatalogLinks, skipReason, countCards, unclassifiedCards, validateSelectedSamplePlan, type CatalogStatus, type CheckEvidence, type GameCard, type IframeCycle, type LaunchMeta, type ObservedRequest, type PatrolSelection, type RawGameCard, type RequestPhase, type SurfaceCard } from "@/lib/game-catalog";
import { nextFrameEvents, observeGame, type FrameMarks } from "@/lib/observe-log";
import { loadGameCatalog } from "@/lib/game-list-sync";
import type { CatalogIdentity, SearchInputStatus } from "@/lib/lobby-card-locate";
import { categoryPageCountsAsCatalog } from "@/lib/selected-lobby-path";
import { locateSelectedLobbyCard } from "@/runner/selected-lobby-search";
import { applyRegionCapture, assignFrameLoad, frameShotCoversElement, observeLaunchStep, recordLaunchRecovery, retireRegionMemory, selectGameFrame, settleLaunch, type LaunchAttempt, type LaunchFacts, type LaunchFrame, type RegionMemory } from "@/lib/game-launch-state";
import { buildApiGameCatalog, isCasinoCatalogPath } from "@/runner/api-catalog";
import { startTeachCapture, stopTeachCapture } from "@/runner/teach-snapshot";
import { judgeGameScreenshot, paintIsMeaningful, pngDifference, scanPng, type VisionJudgement } from "@/lib/screenshot-judge";
import type { PageSnapshot } from "@/lib/game-criteria";
import { buildSurfaceReport, type SurfaceReport } from "@/lib/game-surface";
import { redactText } from "@/lib/logger";
import { challengeMessage } from "@/lib/sandbox";

export const SHOTS_PER_GAME = 3;
export const PAINT_GAP_MS = 4_000;

export function shouldCaptureShot(input: { used: number; limit: number; lastState: string; state: string; lastAt: number; now: number; gapMs: number; hasSaved: boolean; required: boolean }) {
  if (input.required) return !input.hasSaved;
  if (input.state === "no-surface" || input.used >= input.limit) return false;
  if (input.state !== input.lastState) return true;
  return input.now - input.lastAt >= input.gapMs;
}

export type GameCheckStopName = "NONE" | "AUTH" | "CHALLENGE" | "CROSS_ORIGIN" | "CANCEL";
export type GameItemStatus = "PASSED" | "FAILED" | "SKIPPED" | "NEEDS_HUMAN";

export type NetworkNote = ObservedRequest;

export type CatalogDiagnostics = {
  pagePath: string;
  selector: string;
  anchorCount: number;
  matched: number;
  samples: Array<{ tag: string; text: string; path: string }>;
  reason: string;
};

export type GameCheckDraft = {
  name: string;
  gameKey: string;
  vendor: string;
  catalogStatus: CatalogStatus;
  statusText: string;
  checkStatus: GameItemStatus;
  durationMs: number | null;
  summary: string;
  skipReason: string;
  stopKind: GameCheckStopName;
  screenshotPath: string;
  entryPath: string;
  pageTitle: string;
  evidence: string;
  evidenceDetail?: CheckEvidence;
  network: NetworkNote[];
  surface?: SurfaceReport;
  launchMeta?: LaunchMeta;
};

export type GameCheckOutcome = {
  status: "PASSED" | "FAILED" | "CANCELLED" | "TIMEOUT" | "NEEDS_HUMAN";
  stopKind: GameCheckStopName;
  errorMessage: string;
  catalogEmpty: boolean;
  catalog: ReturnType<typeof countCards> & {
    notice: string;
    discovered: number;
    eligible: number;
    attempted: number;
    passed: number;
    failed: number;
    skipped: number;
    needsHuman: number;
    observations: ObservedRequest[];
  };
  diagnostics: CatalogDiagnostics;
  items: GameCheckDraft[];
  resume: boolean;
  hold: "" | "auth" | "catalog" | "challenge";
  checkedKeys: string[];
  attemptedLaunches: number;
  remaining: number;
  samplePlan?: VendorSample[];
  attemptCounts?: Record<string, number>;
};

export type VendorSample = GameCard & { catalogPath: string };

const EMPTY_NOTICE = "这个目录页上没有读到游戏入口。请确认当前已登录并停在娱乐场目录，或调整解析规则后重新预览。";

export async function readGameCatalog(input: { page: import("playwright").Page; origin: string; startPath: string; cardSelector: string; catalogPath?: string; baselinePath?: string }) {
  if (isCasinoCatalogPath(input.startPath)) {
    const built = await buildApiGameCatalog(input);
    if (built) return built;
  }
  const observations: ObservedRequest[] = [];
  const stop = watchRequests(input.page, input.origin, input.startPath, observations, gameCheckLimits().maxRecorded, "页面加载");
  try {
    const opened = await openCatalog(input.page, input.origin, input.startPath);
    if (opened) {
      return { cards: [] as GameCard[], unclassified: [] as SurfaceCard[], notice: opened, needsHuman: false as const, stopKind: "NONE" as const, diagnostics: emptyDiagnostics(input.startPath, input.cardSelector, opened), observations };
    }
    const read = await readBoard(input.page, input.origin, input.cardSelector);
    await input.page.waitForTimeout(200).catch(() => undefined);
    return { ...read, observations: mergeObservations(observations, read.externalHosts, read.diagnostics.pagePath) };
  } finally {
    stop();
  }
}

export async function runGameCheck(input: {
  page: import("playwright").Page;
  origin: string;
  startPath: string;
  cardSelector: string;
  requireCanvas: boolean;
  requireTitle: boolean;
  vendor: string;
  vendorScope?: string;
  ruleConfirmed?: boolean;
  confirmedUnknownKeys: string[];
  maxGames: number;
  perVendor?: number;
  selectionMode?: PatrolSelection;
  samplePlan?: VendorSample[];
  launchTimeoutMs?: number;
  checkedKeys?: string[];
  recheckKeys?: string[];
  attemptCounts?: Record<string, number>;
  priorAttempts?: number;
  gapMs: number;
  taskId: string;
  catalogPath?: string;
  shouldCancel: () => Promise<boolean>;
  stillOwner?: () => Promise<boolean>;
  grantExpired: () => Promise<string>;
  onItem?: (item: GameCheckDraft) => Promise<void>;
}): Promise<GameCheckOutcome> {
  const observations: ObservedRequest[] = [];
  const stopWatch = watchRequests(input.page, input.origin, input.startPath, observations, gameCheckLimits().maxRecorded, "页面加载");
  let stored: Awaited<ReturnType<typeof loadGameCatalog>> = null;
  if (isCasinoCatalogPath(input.startPath) && input.catalogPath) {
    stored = await loadGameCatalog(input.catalogPath);
  }
  let read: { cards: GameCard[]; notice: string; needsHuman: boolean; stopKind: GameCheckStopName; diagnostics: CatalogDiagnostics; externalHosts: string[] };
  if (stored && stored.games.length > 0) {
    stopWatch();
    const notice = `检查清单来自 games.json，未重新扫描目录。${stored.notice || ""}`;
    read = {
      cards: stored.games.map((game) => cardFromCatalogGame(game)),
      notice,
      needsHuman: false,
      stopKind: "NONE",
      diagnostics: emptyDiagnostics(input.startPath, input.cardSelector, notice),
      externalHosts: [],
    };
  } else if (stored) {
    stopWatch();
    return pack("FAILED", "NONE", "确认的目录快照没有可检查的游戏，没有改读其他目录", [], [], "确认的目录快照没有可检查的游戏，没有改读其他目录", emptyDiagnostics(input.startPath, input.cardSelector, "确认的目录快照没有可检查的游戏"), true, observations);
  } else {
    const opened = await openCatalog(input.page, input.origin, input.startPath);
    if (opened) {
      stopWatch();
      return pack("FAILED", "NONE", opened, [], [], opened, emptyDiagnostics(input.startPath, input.cardSelector, opened), true, observations);
    }
    read = await readBoard(input.page, input.origin, input.cardSelector);
    stopWatch();
  }
  const seen = mergeObservations(observations, read.externalHosts, read.diagnostics.pagePath);
  if (read.needsHuman) {
    return pack("NEEDS_HUMAN", read.stopKind, read.notice, skippedAll(read.cards, read.notice, read.stopKind), read.cards, read.notice, read.diagnostics, false, seen);
  }
  if (read.cards.length === 0) return pack("FAILED", "NONE", read.notice, [], [], read.notice, read.diagnostics, true, seen);
  const items: GameCheckDraft[] = [];
  const pushItem = async (item: GameCheckDraft) => {
    items.push(item);
    await input.onItem?.(item).catch(() => undefined);
  };
  const limits = gameCheckLimits();
  const checked = new Set(input.checkedKeys || []);
  const priorAttempts = input.priorAttempts || 0;
  let launched = 0;
  let batchPaused = false;
  let hold: GameCheckOutcome["hold"] = "";
  let stopKind: GameCheckStopName = "NONE";
  let stopMessage = "";
  let catalogBlocked = "";
  const batchStarted = Date.now();
  const cardKey = (card: GameCard) => card.gameKey || card.name;
  if (input.selectionMode === "selected") {
    const catalogIds = stored && stored.games.length > 0 ? new Set(stored.games.map((game) => game.gameId).filter(Boolean)) : undefined;
    const matched = validateSelectedSamplePlan(input.samplePlan || [], catalogIds);
    if (!matched.ok) {
      return pack("FAILED", "NONE", matched.error, [], [], matched.error, emptyDiagnostics(input.startPath, input.cardSelector, matched.error), false, seen);
    }
  }
  const chosen = choosePatrolQueue({
    mode: input.selectionMode === "selected" ? "selected" : input.selectionMode === "one-vendor" ? "one-vendor" : "vendor",
    perVendor: input.perVendor,
    storedPlan: input.samplePlan || [],
    allCards: read.cards.map((card) => ({ ...card, catalogPath: input.startPath })),
    buildRandom: () => buildVendorClickQueue(read.cards, input.startPath, input.perVendor || 1),
  });
  if (chosen.error || (input.selectionMode === "selected" && chosen.queue.length === 0)) {
    const reason = chosen.error || "指定游戏抽查没有可执行的游戏";
    return pack("FAILED", "NONE", reason, [], [], reason, emptyDiagnostics(input.startPath, input.cardSelector, reason), false, seen);
  }
  const catalogById = new Map<string, CatalogIdentity>();
  if (stored) {
    const providerNames = new Map(stored.providers.map((item) => [item.providerCode, item.providerName]));
    for (const game of stored.games) {
      if (!game.gameId || catalogById.has(game.gameId)) continue;
      catalogById.set(game.gameId, { gameId: game.gameId, name: game.name, gameCode: game.gameCode || "", providerCode: game.providerCode, providerName: providerNames.get(game.providerCode) || "" });
    }
  }
  const queue: VendorSample[] = chosen.queue;
  const launchLimit = chosen.limited ? queue.length : input.maxGames;
  const sampledNotice = input.selectionMode === "selected"
    ? `${read.notice} 按指定的 ${queue.length} 款游戏点击卡片进入，不随机抽取。`
    : input.selectionMode === "one-vendor"
      ? `${read.notice} 先打开全部厂商列表，点开指定厂商，再随机抽查最多 ${input.perVendor || queue.length} 款。`
      : input.perVendor
      ? `${read.notice} 每个厂商优先抽还没检查过的游戏，最多 ${input.perVendor} 款，在授权浏览器里点击游戏卡片进入。`
      : read.notice;
  const recheckKeys = new Set(input.recheckKeys || []);
  const attemptCounts = new Map<string, number>();
  for (const [key, value] of Object.entries(input.attemptCounts || {})) {
    const count = Number(value);
    if (key.trim() && Number.isFinite(count) && count > 0) attemptCounts.set(key, Math.floor(count));
  }
  const alreadyAttempted = new Set<string>([...checked, ...recheckKeys]);
  for (const [key, count] of attemptCounts) if (count > 0) alreadyAttempted.add(key);
  const ordered = input.selectionMode === "selected" ? orderSelectedQueue(queue, cardKey, alreadyAttempted) : queue;
  for (const card of ordered) {
    if (input.stillOwner && !(await input.stillOwner())) break;
    const identity = cardKey(card);
    if (checked.has(identity)) continue;
    if (!canLaunchGame(card.catalogStatus)) {
      await pushItem(skipped(card, skipReason(card.catalogStatus) || "页面状态不是可打开", "NONE"));
      checked.add(identity);
      continue;
    }
    if (stopKind !== "NONE") {
      await pushItem(skipped(card, "任务已停止，未启动", stopKind));
      checked.add(identity);
      continue;
    }
    if (input.selectionMode === "selected") {
      const attempts = attemptCounts.get(identity) ?? (recheckKeys.has(identity) ? 1 : 0);
      const allowance = selectedLaunchAllowance({ attempts, recheck: recheckKeys.has(identity) });
      if (allowance === "budget" || allowance === "done") {
        if (allowance === "budget") attemptCounts.set(identity, Math.max(attempts, 1 + SELECTED_RECHECK_LIMIT));
        checked.add(identity);
        continue;
      }
    } else if (priorAttempts + launched >= launchLimit) {
      await pushItem(skipped(card, "超过本次检查上限，未启动", "NONE"));
      checked.add(identity);
      continue;
    }
    if (launched >= limits.batchSize || (launched > 0 && Date.now() - batchStarted > limits.batchMs)) {
      batchPaused = true;
      break;
    }
    if (await input.shouldCancel()) {
      stopKind = "CANCEL";
      stopMessage = "用户停止了后续游戏检查";
      await pushItem(skipped(card, "任务已停止，未启动", "CANCEL"));
      checked.add(identity);
      continue;
    }
    const authReason = await input.grantExpired();
    if (authReason) {
      hold = "auth";
      stopMessage = authReason;
      break;
    }
    const decision = decideHref(input.origin, card.href || input.startPath);
    if (card.href && decision.kind === "cross" && !isAllowedGameHost(decision.host)) {
      const detail = evidenceDetail({ reason: `入口指向白名单外的域名 ${decision.host}，本游戏待人工确认`, network: [], consoleErrors: [] });
      await pushItem({ ...baseItem(card), checkStatus: "NEEDS_HUMAN", summary: detail.reason, stopKind: "NONE", evidence: formatCheckEvidence(detail), evidenceDetail: detail });
      checked.add(identity);
      continue;
    }
    if (card.href && decision.kind === "unsafe") {
      await pushItem(skipped(card, "入口路径包含资金或账务操作，未打开", "NONE"));
      checked.add(identity);
      continue;
    }
    if (launched > 0 && input.gapMs > 0) await waitGap(input.gapMs, input.shouldCancel);
    if (await input.shouldCancel()) {
      stopKind = "CANCEL";
      stopMessage = "用户停止了后续游戏检查";
      await pushItem(skipped(card, "任务已停止，未启动", "CANCEL"));
      checked.add(identity);
      continue;
    }
    const target = card.catalogPath || input.startPath;
    const beforeCatalog = safePath(input.page.url());
    const viaProviderList = input.selectionMode === "one-vendor" && target !== input.startPath;
    let ready = await ensureCatalog(input.page, input.origin, target, viaProviderList);
    if (ready && target !== input.startPath && input.selectionMode !== "one-vendor") ready = await ensureCatalog(input.page, input.origin, input.startPath);
    const afterCatalog = safePath(input.page.url());
    if (ready || beforeCatalog !== afterCatalog) {
      observeGame("game.directory.restored", {
        task_id: input.taskId,
        game_id: card.gameKey || card.name,
        provider: card.vendor,
        source: "ensureCatalog",
        ok: !ready,
        before_path: beforeCatalog,
        after_path: afterCatalog,
        reason: ready,
      });
    }
    if (ready) {
      if (input.page.isClosed()) {
        hold = "auth";
        stopMessage = "授权页面已关闭，巡检已暂停，等待重新授权。";
        break;
      }
      catalogBlocked = ready;
      break;
    }
    launched += 1;
    if (input.selectionMode === "selected") {
      const before = attemptCounts.get(identity) ?? (recheckKeys.has(identity) ? 1 : 0);
      attemptCounts.set(identity, before + 1);
    }
    const judged = await clickAndJudge({ ...input, allowLobbySearch: input.selectionMode === "selected", catalogIdentity: (gameId) => catalogById.get(gameId) || null }, card);
    if (input.stillOwner && !(await input.stillOwner())) break;
    if (judged.stopKind !== "CANCEL" && judged.stopKind !== "AUTH" && judged.stopKind !== "CHALLENGE") {
      const beforeRecover = safePath(input.page.url());
      const recovered = await recoverToCatalog(input.page, input.origin, card.catalogPath || input.startPath, input.selectionMode === "one-vendor");
      const afterRecover = safePath(input.page.url());
      noteInspectorReturn(judged, beforeRecover, afterRecover);
      const preserved = recordLaunchRecovery(judged.launchMeta, { ok: recovered.ok, reason: recovered.reason || "" });
      if (preserved) judged.launchMeta = preserved;
      observeGame("game.directory.restored", {
        task_id: input.taskId,
        game_id: card.gameKey || card.name,
        provider: card.vendor,
        source: "recoverToCatalog",
        ok: recovered.ok,
        before_path: beforeRecover,
        after_path: afterRecover,
        already_on_catalog: Boolean(beforeRecover) && beforeRecover === afterRecover,
        site_left_before_restore: judged.summary.includes("站点已离开游戏路由"),
      });
      if (!recovered.ok && input.page.isClosed()) {
        hold = "auth";
        stopMessage = recovered.reason;
      }
    }
    await pushItem(judged);
    checked.add(identity);
    await closeStrayGamePages(input.page);
    if (hold) break;
    if (judged.stopKind === "CANCEL") {
      stopKind = "CANCEL";
      stopMessage = "用户停止了后续游戏检查";
      break;
    }
    if (judged.stopKind === "AUTH" || judged.stopKind === "CHALLENGE") {
      hold = judged.stopKind === "AUTH" ? "auth" : "challenge";
      stopMessage = judged.summary;
      break;
    }
  }
  const remaining = queue.filter((card) => !checked.has(cardKey(card)) && canLaunchGame(card.catalogStatus)).length;
  const progress = {
    resume: batchPaused && remaining > 0 && stopKind === "NONE" && hold === "",
    checkedKeys: [...checked],
    attemptedLaunches: priorAttempts + launched,
    remaining,
    ...(input.selectionMode === "selected" ? { attemptCounts: Object.fromEntries(attemptCounts) } : {}),
  };
  const failed = items.some((item) => item.checkStatus === "FAILED");
  const needsHuman = items.some((item) => item.checkStatus === "NEEDS_HUMAN");
  const attachPlan = (outcome: GameCheckOutcome): GameCheckOutcome => chosen.limited ? { ...outcome, samplePlan: queue } : outcome;
  if (catalogBlocked && launched === 0) {
    return attachPlan(finishBatch(pack("FAILED", "NONE", `${catalogBlocked}。授权浏览器没有打开游戏目录，所以没有点击游戏卡片。`, items, queue, sampledNotice, read.diagnostics, false, seen), { ...progress, resume: false }));
  }
  if (catalogBlocked) {
    return attachPlan(finishBatch(pack("NEEDS_HUMAN", "NONE", `页面没有在期限内回到目录，已停止继续点击。${catalogBlocked}`, items, queue, sampledNotice, read.diagnostics, false, seen), { ...progress, resume: false }));
  }
  if (hold) {
    const kind = hold === "auth" ? "AUTH" : hold === "challenge" ? "CHALLENGE" : "NONE";
    return attachPlan({ ...finishBatch(pack("NEEDS_HUMAN", kind, stopMessage, items, queue, sampledNotice, read.diagnostics, false, seen), { ...progress, resume: false }), hold });
  }
  if (stopKind === "CANCEL") return attachPlan(finishBatch(pack("CANCELLED", "CANCEL", stopMessage, items, queue, sampledNotice, read.diagnostics, false, seen), { ...progress, resume: false }));
  const counted = countCards(queue);
  const notice = counted.open + counted.unknown === 0 ? "没有待验证候选。维护中和关闭的卡片已跳过。" : sampledNotice;
  if (failed) return attachPlan(finishBatch(pack("FAILED", "NONE", "有游戏未能确认已经打开", items, queue, notice, read.diagnostics, false, seen), progress));
  if (needsHuman) return attachPlan(finishBatch(pack("NEEDS_HUMAN", "NONE", "有游戏待人工确认", items, queue, notice, read.diagnostics, false, seen), progress));
  return attachPlan(finishBatch(pack("PASSED", "NONE", "", items, queue, notice, read.diagnostics, false, seen), progress));
}

function providerCatalogPath(vendor: string, startPath: string) {
  const code = vendor.trim();
  const base = startPath.split("?")[0];
  if (base !== "/casino" && !base.startsWith("/casino/")) return "";
  if (!/^[\w.-]{1,40}$/.test(code)) return "";
  return `/casino/category/provider/${code}`;
}

export function buildVendorClickQueue(cards: GameCard[], startPath: string, perVendor: number) {
  const groups = new Map<string, GameCard[]>();
  for (const card of cards) {
    if (!canLaunchGame(card.catalogStatus)) continue;
    const vendor = card.vendor.trim() || "未标注厂商";
    const list = groups.get(vendor) || [];
    list.push(card);
    groups.set(vendor, list);
  }
  const queue: VendorSample[] = [];
  for (const [vendor, list] of groups) {
    const providerPath = providerCatalogPath(vendor, startPath);
    const catalogPath = providerPath && providerPath !== startPath ? providerPath : startPath;
    for (const card of sampleCardsPerVendor(list, perVendor)) {
      queue.push({ ...card, vendor: card.vendor || vendor, catalogPath });
    }
  }
  return queue;
}

async function ensureCatalog(page: import("playwright").Page, origin: string, startPath: string, viaProviderList = false) {
  if (page.isClosed()) return "授权页面已关闭";
  if (await isCatalogReady(page, origin, startPath)) return "";
  let pathname = "";
  try {
    pathname = new URL(startPath, origin).pathname;
  } catch {
    return "目录页面不合法";
  }
  if (viaProviderList && /^\/casino\/category\/provider\/[^/]+$/.test(pathname)) {
    const opened = await openProviderFromList(page, origin, pathname);
    if (!opened) return "";
    if (page.isClosed()) return "授权页面已关闭";
    return opened;
  }
  if (pathname.startsWith("/casino/category/")) {
    const openedByClick = await openCasinoCatalogByClick(page, origin, pathname);
    if (!openedByClick) return "";
    if (page.isClosed()) return "授权页面已关闭";
  }
  const opened = await openCatalog(page, origin, startPath, pathname.startsWith("/casino/") ? 8_000 : gameCheckLimits().recoverMs);
  if (!opened && (await isCatalogReady(page, origin, startPath) || (categoryPageCountsAsCatalog(pathname) && usableCasinoCatalog(page, pathname)))) return "";
  if (sameCatalog(page, origin, startPath)) {
    const recovered = await recoverToCatalog(page, origin, startPath);
    if (recovered.ok) return "";
    return recovered.reason;
  }
  if (pathname.startsWith("/casino/") && onCasinoSurface(page)) return "";
  return opened || "目录页没有打开";
}

function isCasinoLobbyPath(pathname: string) {
  return pathname === "/casino" || pathname === "/casino/";
}

function onCasinoSurface(page: import("playwright").Page) {
  const path = safePath(page.url());
  return isCasinoLobbyPath(path) || path.startsWith("/casino/category/");
}

function usableCasinoCatalog(page: import("playwright").Page, target: string) {
  const path = safePath(page.url());
  if (path === target) return true;
  return path.startsWith("/casino/category/") && path !== "/casino/category/provider";
}

async function openCasinoCatalogByClick(page: import("playwright").Page, origin: string, target: string) {
  if (page.isClosed()) return "授权页面已关闭";
  if (!(await isCatalogReady(page, origin, target))) {
    await reachCasinoLobby(page, origin);
    if (page.isClosed()) return "授权页面已关闭";
    if (!(await isCatalogReady(page, origin, target))) {
      const before = safePath(page.url());
      const clicked = await scrollAndClickHref(page, target);
      if (!clicked) await scrollAndClickViewAll(page, target);
      if (await waitForOpenedCatalog(page, target, before, 5_000)) return "";
    }
  }
  if (await isCatalogReady(page, origin, target)) return "";
  return "目录入口没有点开";
}

async function reachCasinoLobby(page: import("playwright").Page, origin: string) {
  if (page.isClosed() || isCasinoLobbyPath(safePath(page.url()))) return;
  const marked = await page.evaluate(() => {
    document.querySelectorAll("[data-autotest-lobby]").forEach((node) => node.removeAttribute("data-autotest-lobby"));
    const banned = /存款|提款|提现|充值|下注|投注|领取|旋转|购买|重试|优惠/;
    const nodes = Array.from(document.querySelectorAll("a, button, [role='tab'], [role='button']"));
    const hit = nodes.find((node) => {
      const text = (node.textContent || "").replace(/\s+/g, " ").trim();
      const href = (node.getAttribute("href") || "").split("?")[0];
      if (text !== "娱乐场") return false;
      if (banned.test(`${text} ${href}`)) return false;
      if (href && href !== "/casino" && !href.endsWith("/casino")) return false;
      return true;
    }) as HTMLElement | undefined;
    if (!hit) return false;
    hit.setAttribute("data-autotest-lobby", "1");
    return true;
  }).catch(() => false);
  if (marked) {
    await page.locator("[data-autotest-lobby='1']").first().click({ timeout: 3000, noWaitAfter: true }).catch(() => undefined);
    if (await waitForOpenedCatalog(page, "/casino", "", 4_000)) return;
  }
  await openCatalog(page, origin, "/casino", 8_000);
}

async function scrollAndClickHref(page: import("playwright").Page, hrefPath: string) {
  const expected = hrefPath.split("?")[0];
  if (!expected.startsWith("/casino/category/")) return false;
  for (let step = 0; step < 12; step += 1) {
    const marked = await page.evaluate((path) => {
      document.querySelectorAll("[data-autotest-catalog]").forEach((node) => node.removeAttribute("data-autotest-catalog"));
      const banned = /存款|提款|提现|充值|下注|投注|领取|旋转|购买|重试|优惠活动/;
      const hit = Array.from(document.querySelectorAll("a[href]")).find((anchor) => {
        const href = (anchor.getAttribute("href") || "").split("?")[0];
        const text = (anchor.textContent || "").replace(/\s+/g, " ").trim();
        return href === path && !banned.test(`${text} ${href}`);
      }) as HTMLElement | undefined;
      if (!hit) return false;
      hit.setAttribute("data-autotest-catalog", "1");
      hit.scrollIntoView({ block: "center", inline: "nearest" });
      return true;
    }, expected).catch(() => false);
    if (marked) {
      await page.locator("[data-autotest-catalog='1']").first().click({ timeout: 3000, noWaitAfter: true }).catch(() => undefined);
      return true;
    }
    const moved = await revealMoreCards(page);
    if (!moved) break;
    await page.waitForTimeout(200).catch(() => undefined);
  }
  return false;
}

async function scrollAndClickViewAll(page: import("playwright").Page, target: string) {
  for (let step = 0; step < 12; step += 1) {
    const marked = await page.evaluate((wanted) => {
      document.querySelectorAll("[data-autotest-catalog]").forEach((node) => node.removeAttribute("data-autotest-catalog"));
      const banned = /存款|提款|提现|充值|下注|投注|领取|旋转|购买|重试|优惠活动/;
      const vendor = wanted.split("/").pop() || "";
      const links = Array.from(document.querySelectorAll("a[href]")).flatMap((anchor) => {
        const href = (anchor.getAttribute("href") || "").split("?")[0];
        const text = (anchor.textContent || "").replace(/\s+/g, " ").trim();
        if (text !== "查看全部" || !href.startsWith("/casino/category/") || href.includes("/game/") || banned.test(`${text} ${href}`)) return [];
        return [{ anchor: anchor as HTMLElement, href }];
      });
      const hit = links.find((item) => vendor && item.href.includes(`/${vendor}`)) || links[0];
      if (!hit) return false;
      hit.anchor.setAttribute("data-autotest-catalog", "1");
      hit.anchor.scrollIntoView({ block: "center", inline: "nearest" });
      return true;
    }, target).catch(() => false);
    if (marked) {
      await page.locator("[data-autotest-catalog='1']").first().click({ timeout: 3000, noWaitAfter: true }).catch(() => undefined);
      return true;
    }
    const moved = await revealMoreCards(page);
    if (!moved) break;
    await page.waitForTimeout(200).catch(() => undefined);
  }
  return false;
}

async function waitForOpenedCatalog(page: import("playwright").Page, target: string, before: string, timeoutMs: number) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (page.isClosed()) return false;
    const path = safePath(page.url());
    if (isCasinoLobbyPath(target) && isCasinoLobbyPath(path)) return true;
    if (path === target) return true;
    if (before && path !== before && target.startsWith("/casino/category/") && path.startsWith("/casino/category/") && path !== "/casino/category/provider") return true;
    await page.waitForTimeout(200).catch(() => undefined);
  }
  return false;
}

async function isCatalogReady(page: import("playwright").Page, origin: string, startPath: string) {
  if (page.isClosed()) return false;
  let current: URL;
  let expected = "";
  try {
    current = new URL(page.url());
    expected = catalogPageKey(startPath, origin);
  } catch {
    return false;
  }
  if (current.origin !== origin || catalogPageKey(`${current.pathname}${current.search}`, origin) !== expected) return false;
  const covered = await within(1_500, page.evaluate(() => {
    const viewW = window.innerWidth || 1;
    const viewH = window.innerHeight || 1;
    return Array.from(document.querySelectorAll("iframe")).some((node) => {
      const box = node.getBoundingClientRect();
      const style = getComputedStyle(node);
      if (style.display === "none" || style.visibility === "hidden") return false;
      return box.width >= viewW * 0.55 && box.height >= viewH * 0.45;
    });
  }), false);
  return !covered;
}

async function openProviderFromList(page: import("playwright").Page, origin: string, providerPath: string) {
  if (page.isClosed()) return "授权页面已关闭";
  const code = providerPath.split("/").filter(Boolean).pop() || "";
  if (!/^[\w.-]{1,40}$/.test(code)) return "没有指定厂商";
  if (safePath(page.url()) === providerPath && await isCatalogReady(page, origin, providerPath)) return "";
  const index = "/casino/category/provider";
  if (safePath(page.url()) !== index) {
    await reachCasinoLobby(page, origin);
    if (page.isClosed()) return "授权页面已关闭";
    if (safePath(page.url()) !== index) {
      const clicked = await clickResolvedPath(page, index, "查看全部");
      if (!clicked || !(await waitForExactPath(page, index, 5_000))) return "没有点开全部厂商列表";
    }
  }
  const clickedVendor = await clickResolvedPath(page, providerPath);
  if (!clickedVendor || !(await waitForExactPath(page, providerPath, 5_000))) return `厂商列表里没有进入 ${code}`;
  return "";
}

async function clickResolvedPath(page: import("playwright").Page, hrefPath: string, label = "") {
  const expected = hrefPath.split("?")[0];
  if (!expected.startsWith("/casino/category/")) return false;
  for (let step = 0; step < 12; step += 1) {
    const marked = await page.evaluate(({ path, wanted }) => {
      document.querySelectorAll("[data-autotest-provider-list]").forEach((node) => node.removeAttribute("data-autotest-provider-list"));
      const banned = /存款|提款|提现|充值|下注|投注|领取|旋转|购买|重试|优惠活动/;
      const hit = Array.from(document.querySelectorAll("a[href]")).find((anchor) => {
        const raw = (anchor.getAttribute("href") || "").split("?")[0];
        let pathname = raw;
        try { pathname = new URL(raw, location.origin).pathname; } catch { /* 使用原文 */ }
        const text = (anchor.textContent || "").replace(/\s+/g, " ").trim();
        if (banned.test(`${text} ${pathname}`)) return false;
        if (wanted && text !== wanted) return false;
        return pathname === path;
      }) as HTMLElement | undefined;
      if (!hit) return false;
      hit.setAttribute("data-autotest-provider-list", "1");
      hit.scrollIntoView({ block: "center", inline: "nearest" });
      return true;
    }, { path: expected, wanted: label }).catch(() => false);
    if (marked) {
      await page.locator("[data-autotest-provider-list='1']").first().click({ timeout: 3000, noWaitAfter: true }).catch(() => undefined);
      return true;
    }
    const moved = await revealMoreCards(page);
    if (!moved) break;
    await page.waitForTimeout(200).catch(() => undefined);
  }
  return false;
}

async function waitForExactPath(page: import("playwright").Page, target: string, timeoutMs: number) {
  const until = Date.now() + timeoutMs;
  while (Date.now() < until) {
    if (page.isClosed()) return false;
    if (safePath(page.url()) === target) return true;
    await page.waitForTimeout(200).catch(() => undefined);
  }
  return false;
}

async function recoverToCatalog(page: import("playwright").Page, origin: string, startPath: string, viaProviderList = false) {
  if (page.isClosed()) return { ok: false, reason: "授权页面已关闭，巡检已暂停，等待重新授权。" };
  if (await isCatalogReady(page, origin, startPath)) return { ok: true, reason: "" };
  let target = "";
  try { target = new URL(startPath, origin).pathname; } catch { target = ""; }
  if (viaProviderList && /^\/casino\/category\/provider\/[^/]+$/.test(target)) {
    const opened = await openProviderFromList(page, origin, target);
    if (!opened) return { ok: true, reason: "" };
    return { ok: false, reason: opened };
  }
  if (target.startsWith("/casino/category/")) {
    const opened = await openCasinoCatalogByClick(page, origin, target);
    if (!opened) return { ok: true, reason: "" };
  }
  const deadline = Date.now() + gameCheckLimits().recoverMs;
  const label = await markCloseControl(page);
  if (label) {
    await within(3_500, page.locator("[data-autotest-close='1']").first().click({ timeout: 3000, noWaitAfter: true }).then(() => undefined, () => undefined), undefined);
    const settle = Math.min(deadline, Date.now() + 800);
    while (Date.now() < settle) {
      if (page.isClosed()) return { ok: false, reason: "授权页面已关闭，巡检已暂停，等待重新授权。" };
      if (await isCatalogReady(page, origin, startPath)) return { ok: true, reason: "" };
      await page.waitForTimeout(200).catch(() => undefined);
    }
  }
  const linked = await clickCatalogLink(page, startPath);
  if (linked) {
    const settle = Math.min(deadline, Date.now() + 800);
    while (Date.now() < settle) {
      if (page.isClosed()) return { ok: false, reason: "授权页面已关闭，巡检已暂停，等待重新授权。" };
      if (await isCatalogReady(page, origin, startPath)) return { ok: true, reason: "" };
      await page.waitForTimeout(200).catch(() => undefined);
    }
  }
  if (Date.now() >= deadline) return { ok: false, reason: "关闭游戏后 15 秒内没有回到目录，巡检已暂停。" };
  const opened = await openCatalog(page, origin, startPath, Math.max(1_000, deadline - Date.now()));
  if (!opened && await isCatalogReady(page, origin, startPath)) return { ok: true, reason: "" };
  if (page.isClosed()) return { ok: false, reason: "授权页面已关闭，巡检已暂停，等待重新授权。" };
  return { ok: false, reason: opened || "关闭游戏后没有回到目录，巡检已暂停。" };
}

async function markCloseControl(page: import("playwright").Page) {
  return within(1_500, page.evaluate(() => {
    const words = new Set(["关闭", "返回", "退出", "关闭游戏"]);
    const nodes = Array.from(document.querySelectorAll("button, [role='button'], a"));
    const hit = nodes.find((node) => {
      const element = node as HTMLElement;
      const text = (element.innerText || element.getAttribute("aria-label") || element.getAttribute("title") || "").replace(/\s+/g, " ").trim();
      return words.has(text) && !/下注|旋转|存款|提款|充值|提现|领取|购买|重试/.test(text);
    }) as HTMLElement | undefined;
    document.querySelectorAll("[data-autotest-close]").forEach((node) => node.removeAttribute("data-autotest-close"));
    if (!hit) return "";
    hit.setAttribute("data-autotest-close", "1");
    return (hit.innerText || hit.getAttribute("aria-label") || hit.getAttribute("title") || "").replace(/\s+/g, " ").trim().slice(0, 20);
  }), "");
}

async function clickCatalogLink(page: import("playwright").Page, startPath: string) {
  const href = await within(1_500, page.evaluate((expected) => {
    document.querySelectorAll("[data-autotest-back]").forEach((node) => node.removeAttribute("data-autotest-back"));
    const target = expected.split("?")[0];
    const anchors = Array.from(document.querySelectorAll("a[href]"));
    const hit = anchors.find((anchor) => {
      const path = (anchor.getAttribute("href") || "").split("?")[0];
      return path === target && !path.includes("/game/") && !/存款|提款|下注|投注|领取/.test(`${path} ${anchor.textContent || ""}`);
    });
    if (!hit) return "";
    hit.setAttribute("data-autotest-back", "1");
    return (hit.getAttribute("href") || "").split("?")[0];
  }, startPath), "");
  if (!href) return false;
  await within(3_500, page.locator("[data-autotest-back='1']").first().click({ timeout: 3000, noWaitAfter: true }).then(() => undefined, () => undefined), undefined);
  return true;
}

async function openCatalog(page: import("playwright").Page, origin: string, startPath: string, timeoutMs = gameCheckLimits().catalogMs) {
  let catalog: URL;
  try {
    catalog = new URL(startPath, origin);
  } catch {
    return "目录页面不合法";
  }
  if (catalog.origin !== origin) return "目录页面不在授权站点内";
  if (isGameRoute(catalog.pathname)) return "恢复目标不是本次目录，不能当作游戏启动入口";
  const target = `${catalog.pathname}${catalog.search}`;
  if (sameCatalog(page, origin, target)) return "";
  const moved = await within(timeoutMs + 300, page.goto(catalog.toString(), { waitUntil: "domcontentloaded", timeout: timeoutMs }).then(() => true, () => false), false);
  if (!moved) {
    if (sameCatalog(page, origin, target)) return "";
    return "目录页没有打开";
  }
  await within(2_000, page.waitForLoadState("load", { timeout: 2000 }).then(() => undefined, () => undefined), undefined);
  try {
    if (new URL(page.url()).origin !== origin) return "目录页离开了授权站点，已停止";
  } catch {
    return "目录页没有打开";
  }
  return "";
}

function sameCatalog(page: import("playwright").Page, origin: string, target: string) {
  try {
    const current = new URL(page.url());
    return current.origin === origin && catalogPageKey(`${current.pathname}${current.search}`, origin) === catalogPageKey(target, origin);
  } catch {
    return false;
  }
}

async function readBoard(page: import("playwright").Page, origin: string, selector: string) {
  await page.waitForFunction(() => document.querySelectorAll("a[href], img").length > 0, { timeout: GAME_CHECK_LIMITS.catalogSettleMs }).catch(() => undefined);
  const text = await page.locator("body").innerText().catch(() => "");
  const challenge = challengeMessage(200, text);
  const found = await collectCards(page, origin, selector, text.length);
  const base = { cards: found.cards, unclassified: found.unclassified, diagnostics: found.diagnostics, externalHosts: found.externalHosts };
  if (challenge) return { ...base, notice: challenge, needsHuman: true as const, stopKind: "CHALLENGE" as const };
  const expanded = await expandCatalog(page, origin, selector, found, found.loadMore);
  const merged = { ...base, cards: expanded.cards, unclassified: expanded.unclassified, diagnostics: { ...found.diagnostics, pagePath: found.diagnostics.pagePath, matched: expanded.cards.length, reason: expanded.cards.length === 0 ? found.diagnostics.reason : expanded.coverage } };
  if (expanded.cards.length === 0) {
    const extra = expanded.unclassified.length ? `另有 ${expanded.unclassified.length} 张支付、导航、广告或未分类卡片，证据不足，没有放入游戏表。` : "";
    return { ...merged, notice: `${found.diagnostics.reason || EMPTY_NOTICE}${extra}`, needsHuman: false as const, stopKind: "NONE" as const };
  }
  return { ...merged, notice: `目录来自 ${found.diagnostics.pagePath} 上同一卡片内同时具备名称和游戏 ID、厂商或游戏入口的卡片。没有维护中或关闭标记的游戏列为待检查候选。${expanded.coverage}`, needsHuman: false as const, stopKind: "NONE" as const };
}

async function collectCards(page: import("playwright").Page, origin: string, selector: string, textLength: number) {
  const limits = gameCheckLimits();
  const started = Date.now();
  let found = await readRenderedCards(page, origin, selector);
  let loadMore = 0;
  let progress = parseCatalogProgress(await page.locator("body").innerText({ timeout: 1000 }).catch(() => ""));
  let capped = false;
  let stop = "";
  let stalls = 0;
  for (let step = 0; step < limits.maxCatalogScrolls && found.cards.length < limits.maxRecorded; step += 1) {
    if (Date.now() - started > limits.catalogMs) {
      capped = true;
      stop = "到达配置的目录时间上限，未遍历完";
      break;
    }
    const beforeCards = found.cards.length;
    const beforeShown = progress.shown;
    const moved = await revealMoreCards(page);
    if (moved === "more") loadMore += 1;
    if (!moved) {
      const unmatched = progress.total != null && progress.shown != null && progress.shown < progress.total;
      capped = unmatched;
      stop = unmatched ? "加载更多或滚动已停止，但未与页面总数对账，未遍历完" : loadMore > 0 ? "加载更多已消失，并结束本次分页" : "";
      break;
    }
    await page.waitForTimeout(GAME_CHECK_LIMITS.catalogScrollGapMs);
    const next = await readRenderedCards(page, origin, selector);
    const after = parseCatalogProgress(await page.locator("body").innerText({ timeout: 1000 }).catch(() => ""));
    if (after.shown != null) progress = after;
    const recorded = interpretRecordedCards([...found.cards, ...next.cards]);
    found = { ...next, cards: recorded.cards, truncated: found.truncated || next.truncated || recorded.truncated, unclassified: dedupeSurface([...found.unclassified, ...next.unclassified]) };
    const grew = found.cards.length > beforeCards || (progress.shown != null && beforeShown != null && progress.shown > beforeShown);
    const advance = catalogAdvance({ grew, stalls, shown: progress.shown, total: progress.total, stallLimit: limits.stallLimit });
    stalls = advance.stalls;
    if (advance.done) {
      stop = advance.reason;
      capped = !advance.complete;
      break;
    }
    if (loadMore >= limits.maxLoadMore || found.cards.length >= limits.maxRecorded) {
      capped = true;
      if (found.cards.length >= limits.maxRecorded) found = { ...found, truncated: true };
      stop = "到达配置上限，未遍历完";
      break;
    }
  }
  const pagePath = safePath(page.url());
  if (found.cards.length === 0 && !found.reason) {
    found.reason = catalogFailureReason({ pagePath, anchorCount: found.anchorCount, textLength });
  }
  return {
    cards: found.cards,
    unclassified: found.unclassified,
    externalHosts: found.externalHosts,
    loadMore,
    truncated: found.truncated,
    progress: { shown: progress.shown, total: progress.total, capped, stop },
    diagnostics: { pagePath, selector, anchorCount: found.anchorCount, matched: found.cards.length, samples: found.samples, reason: found.cards.length === 0 ? found.reason : "" },
  };
}

async function readRenderedCards(page: import("playwright").Page, origin: string, selector: string) {
  const pagePath = safePath(page.url());
  const limit = gameCheckLimits().maxRecorded;
  const anchorScan = await readAnchors(page, 60);
  const anchors = anchorScan.items;
  let truncated = anchorScan.truncated;
  let raw: RawGameCard[] = [];
  let reason = "";
  try {
    const scanned = await page.locator(selector).evaluateAll((elements, cap: number) => {
      const list = elements as HTMLElement[];
      return {
        truncated: list.length > cap,
        items: list.slice(0, cap).map((node) => {
          const element = node as HTMLElement;
          const section = element.closest("footer, nav, section, aside, [data-section]");
          return {
            gameKey: element.getAttribute("data-game-id") || "",
            name: element.getAttribute("data-game-name") || "",
            vendor: element.getAttribute("data-game-vendor") || element.getAttribute("data-vendor") || "",
            statusText: element.getAttribute("data-game-status") || "",
            href: element.getAttribute("href") || "",
            context: (section?.getAttribute("data-section") || section?.getAttribute("aria-label") || "").slice(0, 80),
            text: (element.innerText || element.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim().slice(0, 80),
          };
        }),
      };
    }, limit);
    truncated = truncated || scanned.truncated;
    const nodes = scanned.items;
    raw = nodes.flatMap((item) => {
      if (item.gameKey || item.name || item.statusText) {
        return [{ gameKey: item.gameKey, name: item.name || item.text, vendor: item.vendor, statusText: item.statusText || "未标注", href: item.href, context: item.context, foundVia: "页面卡片" }];
      }
      const link = cardFromGameLink(origin, item.href, item.text);
      return link ? [{ ...link, context: item.context }] : [];
    });
  } catch {
    reason = "目录发现失败，未发现游戏入口。页面选择器无法执行。";
  }
  const visible = await visibleCardSnapshot(page, limit);
  raw = [...raw, ...visible.cards];
  truncated = truncated || visible.truncated;
  const recorded = interpretRecordedCards(raw);
  truncated = truncated || recorded.truncated;
  const cards = recorded.cards;
  const unclassified = unclassifiedCards(raw);
  const samples = anchors.filter((item) => !cards.some((card) => card.name && item.text.includes(card.name))).slice(0, 8).map((item) => ({
    tag: item.tag,
    text: item.text || "无文本",
    path: safePath(item.href, origin),
  }));
  const externalHosts = anchors.flatMap((item) => {
    const decision = decideHref(origin, item.href);
    return decision.kind === "cross" ? [decision.host] : [];
  });
  return { cards, unclassified, reason, truncated, anchorCount: anchorScan.total, samples, externalHosts: [...new Set(externalHosts)].slice(0, 8), pagePath };
}

async function readAnchors(page: import("playwright").Page, textLimit: number) {
  const cap = gameCheckLimits().maxRecorded;
  return page.locator("a[href]").evaluateAll((nodes, spec: { cap: number; textLimit: number }) => {
    const list = nodes as HTMLAnchorElement[];
    return {
      total: list.length,
      truncated: list.length > spec.cap,
      items: list.slice(0, spec.cap).map((node) => {
        const element = node as HTMLAnchorElement;
        return { tag: "a", href: element.getAttribute("href") || "", text: (element.innerText || element.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim().slice(0, spec.textLimit) };
      }),
    };
  }, { cap, textLimit }).catch(() => ({ total: 0, truncated: false, items: [] as Array<{ tag: string; href: string; text: string }> }));
}

function dedupeSurface(items: SurfaceCard[]) {
  const seen = new Set<string>();
  return items.filter((item) => {
    const key = `${item.kind}|${item.name}|${item.href}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

async function visibleCardSnapshot(page: import("playwright").Page, limit: number): Promise<{ cards: RawGameCard[]; truncated: boolean }> {
  return page.evaluate((cap: number) => {
    const statusOf = (text: string) => (/维护中|维护/.test(text) ? "维护中" : /已关闭|关闭|停用|不可用|已下线/.test(text) ? "关闭" : "未标注");
    const seen = new Set<string>();
    const cards: RawGameCard[] = [];
    let truncated = false;
    for (const node of Array.from(document.querySelectorAll("a, button, div, li"))) {
      const element = node as HTMLElement;
      const box = element.getBoundingClientRect();
      if (box.width < 64 || box.height < 48) continue;
      const image = element.querySelector("img");
      const explicit = element.getAttribute("data-game-status") || "";
      const name = (element.getAttribute("data-game-name") || image?.getAttribute("alt") || "").replace(/\s+/g, " ").trim();
      const gameKey = element.getAttribute("data-game-id") || "";
      if (!gameKey && element.querySelector("[data-game-id]")) continue;
      if (!gameKey && element.querySelectorAll("img").length > 1) continue;
      if (!name || name.length > 40) continue;
      const section = element.closest("footer, nav, section, aside, [data-section]");
      const href = (element.closest("a")?.getAttribute("href") || element.getAttribute("href") || "");
      const vendor = element.getAttribute("data-game-vendor") || element.getAttribute("data-vendor") || "";
      const identity = `${gameKey}|${name}|${href}`;
      if (seen.has(identity)) continue;
      seen.add(identity);
      if (cards.length >= cap) {
        truncated = true;
        break;
      }
      cards.push({
        gameKey,
        name: name.slice(0, 80),
        vendor,
        statusText: explicit || statusOf((element.innerText || "").replace(/\s+/g, " ").slice(0, 80)),
        href,
        context: (section?.getAttribute("data-section") || section?.getAttribute("aria-label") || "").slice(0, 80),
        foundVia: "页面卡片",
      });
    }
    return { cards, truncated };
  }, limit).catch(() => ({ cards: [], truncated: false }));
}

async function expandCatalog(
  page: import("playwright").Page,
  origin: string,
  selector: string,
  found: { cards: GameCard[]; unclassified: SurfaceCard[]; truncated?: boolean; progress?: { shown: number | null; total: number | null; capped: boolean; stop: string } },
  initialLoadMore: number,
) {
  const limits = gameCheckLimits();
  const started = Date.now();
  const pageKey = (raw: string) => catalogPageKey(raw, origin);
  const startPath = pageKey(page.url());
  const scanned = [startPath];
  const seen = new Set(scanned);
  const queue: Array<{ path: string; depth: number }> = [];
  let cards = found.cards;
  let unclassified = found.unclassified;
  let truncated = Boolean(found.truncated);
  let loadMore = initialLoadMore;
  let progress = found.progress || { shown: null as number | null, total: null as number | null, capped: false, stop: "" };
  const held = new Set<string>();
  const skipped: Array<{ path: string; reason: string }> = [];
  const enqueue = async (depth: number) => {
    const anchors = await readAnchors(page, 40);
    truncated = truncated || anchors.truncated;
    const selected = selectCatalogLinks(origin, anchors.items, page.url());
    for (const item of selected.skipped) {
      if (!skipped.some((row) => row.path === item.path)) skipped.push(item);
    }
    for (const link of selected.links) {
      const linkKey = pageKey(link.path);
      if (seen.has(linkKey) || queue.some((item) => item.path === linkKey)) continue;
      if (depth > limits.maxCatalogDepth || scanned.length + queue.length >= limits.maxCatalogPages) {
        held.add(linkKey);
        continue;
      }
      held.delete(linkKey);
      queue.push({ path: linkKey, depth });
    }
  };
  await enqueue(1);
  let categoryPages = 0;
  while (queue.length > 0 && scanned.length < limits.maxCatalogPages && Date.now() - started < limits.catalogMs) {
    const next = queue.shift();
    if (!next || seen.has(next.path)) continue;
    seen.add(next.path);
    const opened = await openCatalog(page, origin, next.path);
    if (opened) continue;
    const landed = pageKey(page.url());
    seen.add(landed);
    if (scanned.includes(landed)) continue;
    scanned.push(landed);
    if (landed.split("?")[0].includes("/category/")) categoryPages += 1;
    const more = await collectCards(page, origin, selector, 0);
    loadMore += more.loadMore;
    progress = {
      shown: more.progress.shown != null && (progress.shown == null || more.progress.shown >= progress.shown) ? more.progress.shown : progress.shown,
      total: more.progress.total ?? progress.total,
      capped: progress.capped || more.progress.capped,
      stop: more.progress.stop || progress.stop,
    };
    const recorded = interpretRecordedCards([...cards, ...more.cards]);
    cards = recorded.cards;
    truncated = truncated || more.truncated || recorded.truncated;
    unclassified = dedupeSurface([...unclassified, ...more.unclassified]);
    await enqueue(next.depth + 1);
  }
  const skipNote = skipped.filter((item) => !/\/bet(?:\/|$)|\/wager|下注|投注/.test(item.path)).length
    ? `跳过 ${skipped.filter((item) => !/\/bet(?:\/|$)|\/wager|下注|投注/.test(item.path)).slice(0, 3).map((item) => item.path).join("、")}：资金或活动入口。`
    : skipped.length ? "已跳过资金或活动入口，不记录下注地址。" : "";
  const amount = formatCatalogAmount({ collected: cards.length, shown: progress.shown, total: progress.total, capped: progress.capped || queue.length + held.size > 0 });
  const stopNote = progress.stop ? `加载更多停止：${progress.stop}。` : "";
  return {
    cards,
    unclassified,
    coverage: `${catalogCoverage({ start: startPath, categoryPages, unscanned: queue.length + held.size })}加载更多 ${loadMore} 次。${amount}${stopNote}${truncated ? "本遍被截断。" : ""}${skipNote}`,
    scanned,
  };
}

async function revealCatalogPage(page: import("playwright").Page) {
  const moved = await revealMoreCards(page);
  if (moved) return true;
  const next = page.locator("a[href]").filter({ hasText: /^(下一页|查看全部|加载更多|查看更多)$/ }).first();
  if ((await next.count().catch(() => 0)) < 1) return false;
  const href = (await next.getAttribute("href").catch(() => "")) || "";
  if (/\/game\/|存款|提款|下注|领取/.test(href)) return false;
  await next.click({ timeout: 1000 }).catch(() => undefined);
  await page.waitForTimeout(200).catch(() => undefined);
  return true;
}

async function revealMoreCards(page: import("playwright").Page): Promise<"more" | "scroll" | ""> {
  const more = page.getByRole("button", { name: /^(加载更多|查看更多)$/ }).first();
  if (await more.count().catch(() => 0)) {
    await more.click({ timeout: 1000 }).catch(() => undefined);
    return "more";
  }
  const scrolled = await page.evaluate(() => {
    const nodes = [document.querySelector("main"), document.querySelector("[data-game-board]"), document.scrollingElement].filter((node): node is HTMLElement => Boolean(node));
    for (const node of nodes) {
      if (node.scrollHeight <= node.clientHeight + 24) continue;
      const before = node.scrollTop;
      node.scrollBy(0, Math.max(240, node.clientHeight || 240));
      if (node.scrollTop !== before) return true;
    }
    return false;
  }).catch(() => false);
  return scrolled ? "scroll" : "";
}

type TeachClick = { name: string; gameKey: string; vendor: string; href: string; context: string; matchCount: number; text: string; testId?: string; progress?: string };
type TeachSession = { status: "observing"; startedAt: string; before: PageSnapshot; network: ObservedRequest[]; errors: string[]; stop: () => void; onConsole: (message: import("playwright").ConsoleMessage) => void; onError: (error: Error) => void };

const teachingSessions = new Map<string, TeachSession>();

export async function beginTeaching(input: { grantId: string; page: import("playwright").Page; origin: string }) {
  const current = teachingSessions.get(input.grantId);
  if (current) current.stop();
  const before = await readPageSnapshot(input.page);
  const network: ObservedRequest[] = [];
  const errors: string[] = [];
  const stopWatch = watchRequests(input.page, input.origin, before.path, network, 20, "手动示教");
  const onConsole = (message: import("playwright").ConsoleMessage) => {
    if (message.type() !== "error" || errors.length >= 5) return;
    errors.push(redactText(message.text()).slice(0, 160));
  };
  const onError = (error: Error) => {
    if (errors.length >= 5) return;
    errors.push(redactText(error.message).slice(0, 160));
  };
  input.page.on("console", onConsole);
  input.page.on("pageerror", onError);
  await input.page.evaluate(() => {
    const holder = window as unknown as { __autotestTeachBound?: boolean };
    sessionStorage.removeItem("autotest-teach-clicks");
    if (holder.__autotestTeachBound) return;
    holder.__autotestTeachBound = true;
    document.addEventListener("click", (event) => {
      const target = event.target instanceof Element ? event.target : null;
      const element = target?.closest("[data-game-id], [data-game-card], a, button, img") as HTMLElement | null;
      if (!element) return;
      const image = element instanceof HTMLImageElement ? element : element.querySelector("img");
      const section = element.closest("footer, nav, section, aside, [data-section]");
      const label = (element.innerText || image?.getAttribute("alt") || "").replace(/\s+/g, " ").trim().slice(0, 80);
      if (/存款|提款|提现|充值|下注|投注|领取/.test(label)) return;
      const count = (document.body.innerText || "").replace(/\s+/g, " ").match(/已显示\s*\d+\s*\/\s*\d+/);
      const detail = {
        name: (element.getAttribute("data-game-name") || image?.getAttribute("alt") || label).replace(/\s+/g, " ").trim().slice(0, 80),
        gameKey: element.getAttribute("data-game-id") || element.closest("[data-game-id]")?.getAttribute("data-game-id") || "",
        vendor: element.getAttribute("data-game-vendor") || element.getAttribute("data-vendor") || "",
        href: element.closest("a")?.getAttribute("href") || element.getAttribute("href") || "",
        context: (section?.getAttribute("data-section") || "").slice(0, 80),
        matchCount: document.querySelectorAll("[data-game-id]").length,
        text: label,
        testId: element.getAttribute("data-testid") || element.closest("[data-testid]")?.getAttribute("data-testid") || "",
        progress: count ? count[0].slice(0, 40) : "",
      };
      const current = JSON.parse(sessionStorage.getItem("autotest-teach-clicks") || "[]") as unknown[];
      current.push(detail);
      sessionStorage.setItem("autotest-teach-clicks", JSON.stringify(current.slice(-5)));
    }, true);
  });
  startTeachCapture(input.grantId, input.page);
  const stop = () => {
    stopWatch();
    stopTeachCapture(input.grantId);
    input.page.off("console", onConsole);
    input.page.off("pageerror", onError);
  };
  teachingSessions.set(input.grantId, { status: "observing", startedAt: new Date().toISOString(), before, network, errors, stop, onConsole, onError });
  return { status: "observing" as const, startedAt: teachingSessions.get(input.grantId)?.startedAt || "", before };
}

export async function finishTeaching(input: { grantId: string; page: import("playwright").Page }): Promise<{ status: "idle"; notice: string } | { status: "finished"; startedAt: string; before: PageSnapshot; after: PageSnapshot; click?: TeachClick; clicks: TeachClick[]; network: ObservedRequest[]; errors: string[] }> {
  const session = teachingSessions.get(input.grantId);
  if (!session) return { status: "idle" as const, notice: "请先开始示教。示教结束前的页面加载请求不会算进这次示教。" };
  session.stop();
  teachingSessions.delete(input.grantId);
  const clicks = await input.page.evaluate(() => {
    const raw = sessionStorage.getItem("autotest-teach-clicks") || "[]";
    sessionStorage.removeItem("autotest-teach-clicks");
    const items = JSON.parse(raw) as TeachClick[];
    return Array.isArray(items) ? items.slice(-5) : [];
  }).catch(() => [] as TeachClick[]);
  const after = await readPageSnapshot(input.page);
  const click = clicks[clicks.length - 1];
  return { status: "finished" as const, startedAt: session.startedAt, before: session.before, after, click, clicks, network: session.network, errors: session.errors };
}

export function teachingStatus(grantId: string) {
  const session = teachingSessions.get(grantId);
  return session ? { status: "observing" as const, startedAt: session.startedAt } : { status: "idle" as const, startedAt: "" };
}

export function releaseTeaching(grantId: string) {
  const session = teachingSessions.get(grantId);
  if (!session) return;
  teachingSessions.delete(grantId);
  try {
    session.stop();
  } catch {
    /* 页面已经关掉时，监听卸不下来也不再保持示教 */
  }
}

export async function observeSampleGame(input: {
  page: import("playwright").Page;
  origin: string;
  startPath: string;
  cardSelector: string;
  card: GameCard;
}) {
  const opened = await openCatalog(input.page, input.origin, input.startPath);
  if (opened) throw new Error(opened);
  const before = await readPageSnapshot(input.page);
  const network: ObservedRequest[] = [];
  const stopWatch = watchRequests(input.page, input.origin, before.path, network, 6, "启动游戏");
  try {
    const located = await locateGameCard(input.page, input.card);
    if (!located.ok) throw new Error(located.reason);
    await located.locator.scrollIntoViewIfNeeded().catch(() => undefined);
    await located.locator.click({ timeout: gameCheckLimits().perGameMs });
    await input.page.waitForTimeout(600);
    const after = await readPageSnapshot(input.page);
    return { before, after, network };
  } finally {
    stopWatch();
  }
}

export async function readPageSnapshot(page: import("playwright").Page): Promise<PageSnapshot> {
  const pathName = safePath(page.url());
  const detail = await within(1_500, page.evaluate(() => {
    const nodes = Array.from(document.querySelectorAll("canvas, iframe, h1, h2, [data-game-ready], [data-game-error], [data-game-stage]")).slice(0, 20).map((node) => {
      const element = node as HTMLElement;
      const box = element.getBoundingClientRect();
      return {
        tag: element.tagName.toLowerCase(),
        text: (element.innerText || "").replace(/\s+/g, " ").trim().slice(0, 80),
        width: Math.round(box.width),
        height: Math.round(box.height),
        marker: (element.getAttribute("data-game-ready") || element.getAttribute("data-game-error") || "").slice(0, 40),
      };
    });
    return {
      title: document.title.slice(0, 120),
      textSample: (document.body?.innerText || "").replace(/\s+/g, " ").trim().slice(0, 240),
      nodes,
    };
  }), { title: "", textSample: "", nodes: [] });
  return { path: pathName, ...detail };
}

const CARD_MARK = "data-autotest-card";
const SIDE_EFFECT_CONTROL = /旋转|下注|确认投注|购买免费|存款|提款|领取/;
const CONTINUE_LABEL = /^(继续|继续游戏|点击继续|click to continue|tap to continue|continue)$/i;

export function isContinueControl(label: string) {
  const text = label.replace(/\s+/g, " ").trim();
  if (!text || text.length > 24) return false;
  if (SIDE_EFFECT_CONTROL.test(text) || /重试|充值|提现|购买/.test(text)) return false;
  return CONTINUE_LABEL.test(text);
}

async function findContinueOverlay(page: import("playwright").Page) {
  for (const frame of page.frames()) {
    const button = frame.getByRole("button", { name: CONTINUE_LABEL }).first();
    const visible = await within(400, button.isVisible({ timeout: 250 }).then((value) => value, () => false), false);
    if (!visible) continue;
    const text = (await button.innerText({ timeout: 300 }).catch(() => "")).replace(/\s+/g, " ").trim();
    const aria = ((await button.getAttribute("aria-label").catch(() => "")) || "").replace(/\s+/g, " ").trim();
    if (isContinueControl(text) || isContinueControl(aria)) return "visible" as const;
  }
  return "absent" as const;
}

async function siblingGamePages(page: import("playwright").Page) {
  try {
    const open = page.context().pages().filter((item) => item !== page && !item.isClosed());
    const games: Array<{ page: import("playwright").Page; path: string }> = [];
    for (const item of open) {
      const pathName = safePath(item.url());
      if (isGameRoute(pathName)) games.push({ page: item, path: pathName });
    }
    return { known: true, otherGameOpen: games.length > 0, paths: games.map((item) => item.path), page: games[0]?.page };
  } catch {
    return { known: false, otherGameOpen: false, paths: [] as string[], page: undefined };
  }
}

export type FrameBaseline = { srcs: string[]; frameUrls: string[]; count: number };

export type GameFrameWatch = {
  appeared: boolean;
  sized: boolean;
  visible: boolean;
  loaded: boolean;
  src: string;
  frameUrl: string;
  width: number;
  height: number;
  nested: boolean;
  loadMs: number | null;
  explicitFailure: boolean;
};

type RawFrame = { src: string; width: number; height: number; visible: boolean; nested: boolean; loaded: boolean };

export async function locateGameCard(page: import("playwright").Page, card: Pick<GameCard, "gameKey" | "name" | "href" | "vendor">, options?: { allowLobbySearch?: boolean; catalogIdentity?: (gameId: string) => CatalogIdentity | null }): Promise<{ ok: true; locator: import("playwright").Locator; href: string; matchedBy: string; diagnosis?: string; searchEntryClicked?: boolean; searchPageReached?: boolean; searchInputStatus?: SearchInputStatus } | { ok: false; reason: string; diagnosis?: string; searchEntryClicked?: boolean; searchPageReached?: boolean; searchInputStatus?: SearchInputStatus }> {
  if (!options?.allowLobbySearch) return locateVisibleGameCard(page, card);
  return locateSelectedLobbyCard(page, { gameKey: card.gameKey, name: card.name, href: card.href, vendor: card.vendor }, {
    catalog: options.catalogIdentity?.(card.gameKey) || null,
    catalogUrl: safePath(page.url()),
  });
}

async function locateVisibleGameCard(page: import("playwright").Page, card: Pick<GameCard, "gameKey" | "name" | "href">, options?: { reveal?: boolean }): Promise<{ ok: true; locator: import("playwright").Locator; href: string; matchedBy: string } | { ok: false; reason: string }> {
  const limits = gameCheckLimits();
  const reveal = options?.reveal !== false;
  const passes = reveal ? Math.min(limits.maxLoadMore, 8) + 1 : 1;
  let lastReason = `当前已加载的目录里没有 game_id=${card.gameKey || "空"}、名称「${card.name || "空"}」的真实游戏卡片。未使用入口地址跳转。`;
  for (let attempt = 0; attempt < passes; attempt += 1) {
    const found = await markGameCard(page, card);
    if (found.ok) {
      const locator = page.locator(`[${CARD_MARK}="1"]`).first();
      if ((await locator.count().catch(() => 0)) < 1) {
        lastReason = "定位标记没有落在卡片上。";
        break;
      }
      const href = await locator.evaluate((node) => {
        const element = node as HTMLElement;
        return element.getAttribute("href") || element.closest("a")?.getAttribute("href") || "";
      }).catch(() => found.href);
      const text = (await locator.innerText().catch(() => "")).replace(/\s+/g, " ");
      if (SIDE_EFFECT_CONTROL.test(text)) return { ok: false, reason: "定位到的控件像是下注、存款或领取，已停止并待人工确认。" };
      const confirmed = cardConfirms(card, href, text, found.matchedBy);
      if (!confirmed.ok) {
        lastReason = confirmed.reason;
        if (!confirmed.reason.includes("没有包含")) return { ok: false, reason: confirmed.reason };
        await page.evaluate(() => document.querySelectorAll("[data-autotest-card]").forEach((node) => node.removeAttribute("data-autotest-card"))).catch(() => undefined);
      } else {
        await locator.scrollIntoViewIfNeeded().catch(() => undefined);
        return { ok: true, locator, href: confirmed.href, matchedBy: found.matchedBy };
      }
    }
    lastReason = found.ok ? lastReason : found.reason;
    if (!reveal || attempt >= Math.min(limits.maxLoadMore, 8)) break;
    const moved = await revealCatalogPage(page);
    if (!moved) break;
    await page.waitForTimeout(400).catch(() => undefined);
  }
  return { ok: false, reason: lastReason };
}

function cardConfirms(card: Pick<GameCard, "gameKey" | "name" | "href">, href: string, text: string, matchedBy: string): { ok: true; href: string } | { ok: false; reason: string } {
  const path = href.split("?")[0].split("#")[0];
  if (UNSAFE_HREF.test(`${path} ${text}`)) return { ok: false, reason: "定位到的链接包含资金或活动操作，未点击。" };
  if (matchedBy === "data-game-id" || matchedBy === "图片父级卡片" || matchedBy === "大厅搜索") return { ok: true, href: path || href };
  const id = gameIdOf(path);
  if (id && card.gameKey && id !== card.gameKey && !decodeURIComponent(path).includes(`${card.gameKey}-`) && id !== card.gameKey) {
    return { ok: false, reason: `卡片链接 ${path} 的游戏标识与 game_id=${card.gameKey} 不一致，未点击。` };
  }
  if (card.gameKey && !id && !path.includes(card.gameKey)) {
    return { ok: false, reason: `卡片没有包含 game_id=${card.gameKey} 的真实链接，未把清单里的备用路径当成入口。` };
  }
  if (!card.gameKey && card.name && !text.includes(card.name)) return { ok: false, reason: "卡片名称与候选不一致，未点击。" };
  return { ok: true, href: path || href };
}

function isGameRoute(path: string) {
  return /\/game\/[^/?#]+/.test(path.split("?")[0]);
}

function within<T>(ms: number, work: Promise<T>, fallback: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(fallback), ms);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      () => {
        clearTimeout(timer);
        resolve(fallback);
      },
    );
  });
}

export const SITE_LEAVE_STABLE_MS = 1_500;

export function shouldRecordSiteLeave(input: { gamePath: string; currentPath: string; iframeVisible: boolean; leftForMs: number; stableMs?: number; otherGameOpen?: boolean; pagesKnown?: boolean }) {
  if (input.iframeVisible || input.otherGameOpen) return false;
  if (input.pagesKnown === false) return false;
  if (!isGameRoute(input.gamePath) || isGameRoute(input.currentPath)) return false;
  return input.leftForMs >= (input.stableMs ?? SITE_LEAVE_STABLE_MS);
}

export function siteLeaveNeedsReview(input: { gamePath: string; currentPath: string; iframeVisible: boolean; leftForMs: number; stableMs?: number; otherGameOpen?: boolean; pagesKnown?: boolean }) {
  if (input.iframeVisible || input.otherGameOpen || shouldRecordSiteLeave(input)) return false;
  if (!isGameRoute(input.gamePath) || isGameRoute(input.currentPath)) return false;
  return input.pagesKnown === false && input.leftForMs >= (input.stableMs ?? SITE_LEAVE_STABLE_MS);
}

export function decisionAllowsPass(paint: { meaningful: boolean; flat: boolean }) {
  return paint.meaningful && !paint.flat;
}

export function unresolvedLaunchStatus(input: { iframeVisible: boolean; paintFlat: boolean; readable: boolean }) {
  if (input.paintFlat) return { checkStatus: "FAILED" as const, summary: "加载超时/待确认" };
  if (!input.readable) return { checkStatus: "NEEDS_HUMAN" as const, summary: "游戏入口已打开，画面证据不足，待人工确认" };
  if (input.iframeVisible) return { checkStatus: "NEEDS_HUMAN" as const, summary: "游戏入口已打开，未能确认游戏主体" };
  return { checkStatus: "FAILED" as const, summary: "加载超时/待确认" };
}

export function noteInspectorReturn(item: GameCheckDraft, before: string, after: string) {
  void item;
  void before;
  void after;
}

function gameIdOf(href: string) {
  const match = href.split("?")[0].match(/\/game\/([^/?#]+)/);
  if (!match) return "";
  const slug = decodeURIComponent(match[1]);
  const numeric = slug.match(/^(\d+)/);
  return numeric ? numeric[1] : slug;
}

const UNSAFE_HREF = /存款|提款|下注|投注|领取|\/bet(?:\/|$)|\/deposit(?:\/|$)|\/withdraw(?:\/|$)|\/claim(?:\/|$)/i;

async function markGameCard(page: import("playwright").Page, card: Pick<GameCard, "gameKey" | "name" | "href">) {
  return page.evaluate(({ gameKey, name, storedHref }) => {
    document.querySelectorAll("[data-autotest-card]").forEach((node) => node.removeAttribute("data-autotest-card"));
    const clean = (value: string) => value.split("?")[0].split("#")[0];
    const idOf = (href: string) => {
      const match = clean(href).match(/\/game\/([^/?#]+)/);
      if (!match) return "";
      const slug = decodeURIComponent(match[1]);
      const numeric = slug.match(/^(\d+)/);
      return numeric ? numeric[1] : slug;
    };
    const same = (href: string) => {
      if (!gameKey) return false;
      const slug = clean(href).match(/\/game\/([^/?#]+)/);
      if (!slug) return clean(href).includes(gameKey);
      const value = decodeURIComponent(slug[1]);
      return value === gameKey || value.startsWith(`${gameKey}-`) || idOf(href) === gameKey;
    };
    const generated = gameKey ? new Set([`/casino/game/${gameKey}`, `/game/${gameKey}`]) : new Set<string>();
    const anchors = Array.from(document.querySelectorAll("a[href]")) as HTMLAnchorElement[];
    const byId = anchors.filter((anchor) => same(anchor.getAttribute("href") || ""));
    const real = byId.find((anchor) => !generated.has(clean(anchor.getAttribute("href") || ""))) || byId[0];
    const marked = (element: Element, href: string, matchedBy: string) => {
      element.setAttribute("data-autotest-card", "1");
      return { ok: true as const, href, matchedBy };
    };
    const dataNode = gameKey ? document.querySelector(`[data-game-id="${CSS.escape(gameKey)}"]`) : null;
    if (dataNode) {
      const host = (dataNode.closest("a[href]") || dataNode) as HTMLElement;
      const href = host.getAttribute("href") || dataNode.getAttribute("href") || "";
      if (!href || same(href) || host.getAttribute("data-game-id") === gameKey) return marked(host, href, "data-game-id");
    }
    if (real) return marked(real, real.getAttribute("href") || "", generated.has(clean(real.getAttribute("href") || "")) ? "页面上的同标识链接" : "页面上的真实游戏链接");
    const stored = storedHref && !generated.has(clean(storedHref)) ? anchors.find((anchor) => clean(anchor.getAttribute("href") || "") === clean(storedHref) && ((gameKey && anchor.getAttribute("data-game-id") === gameKey) || (name && ((anchor.getAttribute("data-game-name") || anchor.innerText || "").includes(name))))) : null;
    if (stored) return marked(stored, stored.getAttribute("href") || "", "页面上存在的入口链接");
    if (name) {
      const image = Array.from(document.querySelectorAll("img")).find((node) => (node.getAttribute("alt") || "").trim() === name);
      const host = image?.closest("a[href], [data-game-card], [data-game-id]") as HTMLElement | null;
      if (host) {
        const href = host.getAttribute("href") || host.closest("a")?.getAttribute("href") || "";
        if (!gameKey || same(href) || host.getAttribute("data-game-id") === gameKey) return marked(host, href, "图片父级卡片");
      }
    }
    return { ok: false as const, href: "", matchedBy: "", reason: `已查看当前目录 DOM，没有 game_id=${gameKey || "空"} 的卡片。清单备用路径 ${storedHref || "无"} 不会用来跳转。` };
  }, { gameKey: card.gameKey, name: card.name, storedHref: card.href || "" }).catch(() => ({ ok: false as const, href: "", matchedBy: "", reason: "读取目录卡片失败。" }));
}

export async function captureFrameBaseline(page: import("playwright").Page): Promise<FrameBaseline> {
  await page.evaluate(() => {
    const holder = window as Window & { __autotestIframeLoads?: Array<{ src: string; at: number }> };
    if (holder.__autotestIframeLoads) return;
    holder.__autotestIframeLoads = [];
    document.addEventListener("load", (event) => {
      const target = event.target as HTMLElement | null;
      if (!target || target.tagName !== "IFRAME") return;
      const frame = target as HTMLIFrameElement;
      holder.__autotestIframeLoads?.push({ src: (frame.getAttribute("src") || frame.src || "").split("?")[0].slice(0, 180), at: Date.now() });
    }, true);
  }).catch(() => undefined);
  const frames = await readFrameTree(page);
  return { srcs: frames.map((item) => item.src).filter(Boolean), frameUrls: page.frames().filter((frame) => frame !== page.mainFrame()).map((frame) => publicFrameUrl(frame.url())), count: frames.length };
}

export async function waitForGameFrame(page: import("playwright").Page, beforeFrames: FrameBaseline, timeoutMs: number): Promise<GameFrameWatch> {
  const started = Date.now();
  let last = emptyFrameWatch();
  while (Date.now() - started <= timeoutMs) {
    const text = await page.locator("body").innerText({ timeout: 1000 }).catch(() => "");
    last = await inspectGameFrames(page, beforeFrames, started);
    if (/游戏打开失败/.test(text)) return { ...last, explicitFailure: true };
    if (last.appeared && last.sized) return last;
    if (Date.now() - started >= timeoutMs) break;
    await page.waitForTimeout(300).catch(() => undefined);
  }
  return last;
}

function emptyFrameWatch(): GameFrameWatch {
  return { appeared: false, sized: false, visible: false, loaded: false, src: "", frameUrl: "", width: 0, height: 0, nested: false, loadMs: null, explicitFailure: false };
}

async function inspectGameFrames(page: import("playwright").Page, beforeFrames: FrameBaseline, started: number): Promise<GameFrameWatch> {
  const frames = await readFrameTree(page);
  const known = new Set(beforeFrames.srcs);
  const knownUrls = new Set(beforeFrames.frameUrls);
  const frameUrls = page.frames().filter((frame) => frame.parentFrame() && frame.parentFrame() !== page.mainFrame()).map((frame) => publicFrameUrl(frame.url()));
  const nestedUrl = frameUrls.find((url) => url && url !== "about:blank" && !knownUrls.has(url)) || "";
  const fresh = frames.filter((item) => item.src && !known.has(item.src));
  const changed = fresh[0] || frames.find((item) => item.visible && item.width >= 160 && item.height >= 120 && !known.has(item.src));
  const pick = changed || (nestedUrl ? { src: nestedUrl, width: 0, height: 0, visible: false, nested: true, loaded: true } : null);
  if (!pick && frames.length <= beforeFrames.count) return emptyFrameWatch();
  const chosen = pick || frames.find((item) => item.width >= 160 && item.height >= 120) || null;
  if (!chosen) return { ...emptyFrameWatch(), appeared: frames.length > beforeFrames.count, src: publicFrameUrl(frames[0]?.src || ""), nested: Boolean(nestedUrl) };
  const sized = chosen.width >= 160 && chosen.height >= 120;
  return {
    appeared: true,
    sized,
    visible: chosen.visible || sized,
    loaded: chosen.loaded,
    src: publicFrameUrl(chosen.src),
    frameUrl: nestedUrl || publicFrameUrl(chosen.src),
    width: Math.round(chosen.width),
    height: Math.round(chosen.height),
    nested: chosen.nested || Boolean(nestedUrl),
    loadMs: chosen.loaded || sized ? Date.now() - started : null,
    explicitFailure: false,
  };
}

async function readFrameTree(page: import("playwright").Page): Promise<RawFrame[]> {
  const collect = () => {
    const read = (nested: boolean) => Array.from(document.querySelectorAll("iframe")).map((node) => {
      const frame = node as HTMLIFrameElement;
      const box = frame.getBoundingClientRect();
      const style = getComputedStyle(frame);
      const src = frame.getAttribute("src") || "";
      const loads = (window as Window & { __autotestIframeLoads?: Array<{ src: string }> }).__autotestIframeLoads || [];
      return {
        src: src.split("?")[0],
        width: box.width,
        height: box.height,
        visible: style.display !== "none" && style.visibility !== "hidden" && box.width > 0 && box.height > 0,
        nested,
        loaded: loads.some((item) => item.src && src && item.src === src.split("?")[0]) || frame.dataset.loaded === "1",
      };
    });
    return read(false);
  };
  const top = await page.evaluate(collect).catch(() => [] as RawFrame[]);
  const nested: RawFrame[] = [];
  for (const frame of page.frames()) {
    if (frame === page.mainFrame()) continue;
    const rows = await frame.evaluate(collect).catch(() => [] as RawFrame[]);
    nested.push(...rows.map((row) => ({ ...row, nested: true })));
  }
  return [...top, ...nested].map((row) => ({ ...row, src: publicFrameUrl(row.src) }));
}

async function clickAndJudge(
  input: { page: import("playwright").Page; origin: string; cardSelector: string; taskId: string; requireCanvas: boolean; requireTitle: boolean; launchTimeoutMs?: number; shouldCancel?: () => Promise<boolean>; allowLobbySearch?: boolean; catalogIdentity?: (gameId: string) => CatalogIdentity | null },
  card: GameCard,
): Promise<GameCheckDraft> {
  const limits = { ...gameCheckLimits(), perGameMs: input.launchTimeoutMs || gameCheckLimits().perGameMs };
  const started = Date.now();
  const network: NetworkNote[] = [];
  const consoleErrors: string[] = [];
  const seenFailures = new Set<string>();
  const noteConsole = (text: string) => {
    const clean = text.replace(/\s+/g, " ").slice(0, 120);
    if (!clean || consoleErrors.length >= 5 || consoleErrors.includes(clean)) return;
    consoleErrors.push(clean);
    observeGame("game.console.error", {
      task_id: input.taskId,
      game_id: card.gameKey || card.name,
      provider: card.vendor,
      message: clean,
      elapsed_ms: Date.now() - openedAt,
      clicked_at: clickedAt,
    });
  };
  const onConsole = (message: import("playwright").ConsoleMessage) => {
    if (message.type() !== "error") return;
    noteConsole(message.text());
  };
  const onPageError = (error: Error) => noteConsole(error.message);
  input.page.on("console", onConsole);
  input.page.on("pageerror", onPageError);
  const route = { game: "", current: safePath(input.page.url()) };
  const routeIds = { pathGameId: null as string | null, queryGameId: null as string | null, routeGameName: null as string | null, routeGameCode: null as string | null, routeProviderCode: null as string | null };
  const captureRoute = (raw: string) => {
    const read = readLaunchRoute(raw);
    if (!read.onGameRoute) return;
    routeIds.pathGameId = read.pathGameId;
    routeIds.queryGameId = read.queryGameId;
    routeIds.routeGameName = read.routeGameName;
    routeIds.routeGameCode = read.routeGameCode;
    routeIds.routeProviderCode = read.routeProviderCode;
  };
  const iframeNotes: IframeCycle[] = [];
  const iframeByFrame = new Map<import("playwright").Frame, IframeCycle>();
  const iframeSeenUrl = new Map<import("playwright").Frame, string>();
  const iframeRetiredUrl = new Map<import("playwright").Frame, Set<string>>();
  const frameIds = new Map<import("playwright").Frame, string>();
  const noteByFrameId = new Map<string, IframeCycle>();
  let frameSerial = 0;
  let regionMemory: (RegionMemory & { bytes: Buffer }) | null = null;
  const identityOf = (frame: import("playwright").Frame) => {
    const existing = frameIds.get(frame);
    if (existing) return existing;
    frameSerial += 1;
    const id = `pf-${frameSerial}`;
    frameIds.set(frame, id);
    return id;
  };
  let metaSealed = false;
  let sealedIframes: LaunchMeta["iframes"] | null = null;
  const storeIframe = (frame: import("playwright").Frame, previous: IframeCycle | null, next: IframeCycle) => {
    const id = identityOf(frame);
    if (!previous) iframeNotes.push(next);
    else {
      const index = iframeNotes.indexOf(previous);
      if (index >= 0) iframeNotes[index] = next;
    }
    iframeByFrame.set(frame, next);
    noteByFrameId.set(id, next);
    if (previous && next.generation !== previous.generation) {
      const retired = retireRegionMemory(regionMemory, id, next.generation);
      regionMemory = retired ? regionMemory : null;
    }
  };
  const noteChildFrame = (frame: import("playwright").Frame, event: "attach" | "navigate") => {
    if (metaSealed || !frame.parentFrame()) return 0;
    const currentUrl = frame.url();
    const previous = iframeByFrame.get(frame) ?? null;
    if (!previous && iframeNotes.length >= 6) return 0;
    const seenUrl = iframeSeenUrl.get(frame);
    const documentChanged = event === "navigate" && seenUrl !== undefined && seenUrl !== currentUrl;
    if (documentChanged && seenUrl) {
      const retired = iframeRetiredUrl.get(frame) ?? new Set<string>();
      retired.add(seenUrl);
      iframeRetiredUrl.set(frame, retired);
    }
    const next = beginIframeDocument(previous, frameEndpoint(publicFrameUrl(currentUrl)), documentChanged);
    storeIframe(frame, previous, next);
    iframeSeenUrl.set(frame, currentUrl);
    return next.generation;
  };
  const sealIframes = (budgetEnded: boolean) => {
    if (sealedIframes) return sealedIframes;
    metaSealed = true;
    sealedIframes = publishIframeLoads(iframeNotes, budgetEnded);
    return sealedIframes;
  };
  let locateNote = "";
  const launchFacts: LaunchFacts = {
    attemptId: `${card.gameKey}:${started}`,
    clicked: false,
    clickMissed: false,
    routeMatched: false,
    routeConflict: false,
    offOrigin: false,
    explicitFailure: "",
    frames: [],
    observedIframeCount: 0,
    body: { kind: "none", meaningful: false, stable: false, coversGameFrame: false },
    continueVisible: false,
    budgetEnded: false,
  };
  let launchArmed = false;
  let launchResult: LaunchAttempt | null = null;
  let launchSurface = input.page;
  const refreshRouteFacts = () => {
    const pathConflict = pathIdConflict(card.gameKey, routeIds.pathGameId);
    const queryConflict = queryIdConflict(card.gameKey, routeIds.queryGameId);
    const codeConflict = Boolean(routeIds.routeGameCode && card.gameCode && routeIds.routeGameCode !== card.gameCode);
    const vendorConflict = Boolean(routeIds.routeProviderCode && card.vendor && routeIds.routeProviderCode !== card.vendor);
    launchFacts.routeConflict = Boolean(route.game) && (pathConflict === true || queryConflict === true || codeConflict || vendorConflict);
    launchFacts.routeMatched = Boolean(route.game) && !launchFacts.routeConflict;
  };
  const syncLaunchFrames = async (target: import("playwright").Page) => {
    launchFacts.frames = await collectLaunchFrames(target, input.origin, noteByFrameId, identityOf);
    launchFacts.observedIframeCount = iframeNotes.length;
    refreshRouteFacts();
  };
  const noteGameFrameRegion = async (target: import("playwright").Page) => {
    await syncLaunchFrames(target);
    const selected = selectGameFrame(launchFacts.frames);
    if (selected.frame) {
      const retired = retireRegionMemory(regionMemory, selected.frame.id, selected.frame.generation);
      regionMemory = retired ? regionMemory : null;
    }
    const capture = !selected.ambiguous && selected.frame ? await captureFrameRegion(target, selected.frame.id, selected.frame.generation) : null;
    const pixelsUnchanged = Boolean(
      capture
      && regionMemory
      && regionMemory.frameId === capture.frameId
      && regionMemory.generation === capture.generation
      && pngDifference(regionMemory.bytes, capture.bytes).changed === false,
    );
    const applied = applyRegionCapture({
      memory: regionMemory,
      selected: selected.frame ? { id: selected.frame.id, generation: selected.frame.generation } : null,
      ambiguous: selected.ambiguous,
      capture: capture ? { frameId: capture.frameId, generation: capture.generation, meaningful: capture.meaningful, attributed: capture.attributed, byteLength: capture.bytes.length } : null,
      pixelsUnchanged,
    });
    regionMemory = applied.memory && capture ? { ...applied.memory, bytes: capture.bytes } : null;
    launchFacts.body = applied.body;
  };
  const attachLaunchMeta = (draft: GameCheckDraft, budgetEnded: boolean): GameCheckDraft => {
    launchFacts.budgetEnded = budgetEnded;
    launchFacts.observedIframeCount = iframeNotes.length;
    refreshRouteFacts();
    const launch = launchArmed ? launchResult ?? settleLaunch({ ...launchFacts, budgetEnded }, launchResult) : null;
    const noted = locateNote && !draft.evidence.includes(locateNote.slice(0, 24))
      ? { ...draft, evidence: `${draft.evidence} ${locateNote}`.slice(0, 500), evidenceDetail: draft.evidenceDetail ? { ...draft.evidenceDetail, note: `${draft.evidenceDetail.note} ${locateNote}`.slice(0, 800) } : draft.evidenceDetail }
      : draft;
    return {
      ...noted,
      launchMeta: buildLaunchMeta({
        catalogGameId: card.gameKey,
        catalogGameCode: card.gameCode || null,
        pathGameId: routeIds.pathGameId,
        queryGameId: routeIds.queryGameId,
        routeGameName: routeIds.routeGameName,
        routeGameCode: routeIds.routeGameCode,
        routeProviderCode: routeIds.routeProviderCode,
        iframes: sealIframes(budgetEnded),
        ...(launch ? { launch } : {}),
      }),
    };
  };
  const frameState = { iframePresent: false, iframeLoaded: false, iframeUrl: "" };
  let sawIframe = false;
  let budgetEnded = false;
  const marks: FrameMarks = { detected: false, loaded: false, surface: false, ready: false };
  let clickedAt = "";
  let openedAt = started;
  let terminalLogged = false;
  const rememberFrame = (frame: import("playwright").Frame, event: "attach" | "navigate") => {
    if (!frame.parentFrame()) return;
    frameState.iframePresent = true;
    const current = frame.url();
    if (current && current !== "about:blank") frameState.iframeUrl = current;
    const generation = noteChildFrame(frame, event);
    if (!generation) return;
    void frame.waitForLoadState("load").then(() => {
      if (metaSealed) return;
      const loaded = frame.url();
      const note = iframeByFrame.get(frame);
      if (!note || metaSealed) return;
      const next = completeIframeDocument(note, generation, frameEndpoint(publicFrameUrl(loaded)), Boolean(loaded && loaded !== "about:blank"));
      if (next === note) return;
      storeIframe(frame, note, next);
      if (next.load !== "SUCCESS") return;
      frameState.iframeLoaded = true;
      frameState.iframeUrl = loaded;
    }).catch(() => undefined);
  };
  const onFrameAttached = (frame: import("playwright").Frame) => rememberFrame(frame, "attach");
  const onFrameRequestFailed = (request: import("playwright").Request) => {
    if (metaSealed || request.resourceType() !== "document") return;
    const frame = request.frame();
    if (!frame || !frame.parentFrame()) return;
    let failedUrl = "";
    try {
      failedUrl = request.url();
    } catch {
      failedUrl = "";
    }
    const generation = noteChildFrame(frame, "attach");
    const note = iframeByFrame.get(frame);
    if (!note || !generation || metaSealed) return;
    const seen = iframeSeenUrl.get(frame) || "";
    if (!iframeFailureApplies(seen, failedUrl, iframeRetiredUrl.get(frame)?.has(failedUrl) ?? false)) return;
    const next = failIframeDocument(note, generation);
    if (next !== note) storeIframe(frame, note, next);
  };
  const onNavigate = (frame: import("playwright").Frame) => {
    if (frame !== input.page.mainFrame()) {
      rememberFrame(frame, "navigate");
      return;
    }
    captureRoute(frame.url());
    const path = safePath(frame.url());
    if (!path) return;
    route.current = path;
    if (isGameRoute(path)) route.game = path;
  };
  const onFrameDetached = (frame: import("playwright").Frame) => {
    const id = frameIds.get(frame);
    frameIds.delete(frame);
    iframeByFrame.delete(frame);
    iframeSeenUrl.delete(frame);
    iframeRetiredUrl.delete(frame);
    if (!id) return;
    noteByFrameId.delete(id);
    if (regionMemory?.frameId === id) {
      regionMemory = null;
      launchFacts.body = { kind: "none", meaningful: false, stable: false, coversGameFrame: false };
    }
  };
  input.page.on("framenavigated", onNavigate);
  input.page.on("frameattached", onFrameAttached);
  input.page.on("framedetached", onFrameDetached);
  input.page.on("requestfailed", onFrameRequestFailed);
  const stopWatch = watchRequests(input.page, input.origin, safePath(input.page.url()), network, 12, "启动游戏", (failed) => {
    const key = `${failed.method} ${failed.status} ${failed.path}`;
    if (seenFailures.has(key) || seenFailures.size >= 4) return;
    seenFailures.add(key);
    observeGame("game.request.failed", {
      task_id: input.taskId,
      game_id: card.gameKey || card.name,
      provider: card.vendor,
      method: failed.method,
      path: failed.path,
      status: failed.status,
      error: failed.error,
      elapsed_ms: Date.now() - openedAt,
      clicked_at: clickedAt,
    });
  });
  const budget = limits.perGameMs;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const watchLaunchRemainder = async (target: import("playwright").Page) => {
    if (!launchArmed) return;
    const deadlineAt = openedAt + budget;
    const task = { checkStatus: "", summary: "", evidence: "", evidenceNote: "" };
    const sample = async () => {
      if (target.isClosed()) return;
      try {
        const landed = new URL(target.url());
        captureRoute(target.url());
        launchFacts.offOrigin = landed.origin !== input.origin && !isAllowedGameHost(landed.host);
      } catch {
        launchFacts.offOrigin = true;
      }
      const snapshot = await readPageSnapshot(target).catch(() => null);
      if (snapshot) {
        if (snapshot.path) route.current = snapshot.path;
        if (isGameRoute(snapshot.path)) route.game = snapshot.path;
        const judged = assessLaunchSignals({ text: snapshot.textSample, title: snapshot.title, offOrigin: launchFacts.offOrigin, visibleSurface: false, meaningfulPaint: false, brokenMedia: false, flatPlaceholder: false });
        if (judged.verdict === "failed") launchFacts.explicitFailure = judged.basis;
      }
      const overlay = await findContinueOverlay(target).catch(() => "absent" as const);
      if (overlay === "visible") launchFacts.continueVisible = true;
      await noteGameFrameRegion(target);
    };
    while (Date.now() + 200 < deadlineAt) {
      if (launchResult?.stage === "GAME_READY" || launchResult?.stage === "START_FAILED") return;
      if (target.isClosed()) break;
      try {
        await sample();
      } catch {
        break;
      }
      const step = observeLaunchStep({ now: Date.now(), startedAt: openedAt, deadlineAt, previous: launchResult, facts: launchFacts, task });
      launchResult = step.attempt;
      if (step.done) return;
      const pause = Math.min(400, deadlineAt - Date.now());
      if (pause <= 0) break;
      await target.waitForTimeout(pause).catch(() => undefined);
    }
    if (!target.isClosed() && launchResult?.stage !== "GAME_READY" && launchResult?.stage !== "START_FAILED") await sample().catch(() => undefined);
    launchFacts.budgetEnded = true;
    const step = observeLaunchStep({ now: deadlineAt, startedAt: openedAt, deadlineAt, previous: launchResult, facts: { ...launchFacts, budgetEnded: true }, task });
    launchResult = step.attempt;
  };
  try {
    const catalogPath = safePath(input.page.url());
    const located = await locateGameCard(input.page, card, { allowLobbySearch: input.allowLobbySearch === true, catalogIdentity: input.catalogIdentity });
    locateNote = located.ok ? located.diagnosis || "" : "";
    if (located.ok) launchArmed = true;
    if (!located.ok) {
      const detail = evidenceDetail({ reason: located.reason, network, consoleErrors, stage: "定位卡片" });
      return attachLaunchMeta({ ...baseItem(card), checkStatus: "FAILED", durationMs: Date.now() - started, summary: "进入失败", evidence: formatCheckEvidence(detail), evidenceDetail: detail, network }, false);
    }
    openedAt = Date.now();
    clickedAt = new Date(openedAt).toISOString();
    observeGame("game.click.started", {
      task_id: input.taskId,
      game_id: card.gameKey || card.name,
      provider: card.vendor,
      clicked_at: clickedAt,
      elapsed_ms: 0,
      page_path: catalogPath,
    });
    input.page.setDefaultTimeout(budget);
    input.page.setDefaultNavigationTimeout(budget);
    let lastSurface = false;
    const emitSignals = (bodyReady: boolean, elapsedMs: number, pagePath: string) => {
      const signals = nextFrameEvents(marks, {
        iframePresent: frameState.iframePresent,
        iframeLoaded: frameState.iframeLoaded,
        surfaceVisible: lastSurface,
        bodyReady,
      });
      for (const signal of signals) {
        observeGame(signal, {
          task_id: input.taskId,
          game_id: card.gameKey || card.name,
          provider: card.vendor,
          clicked_at: clickedAt,
          elapsed_ms: elapsedMs,
          iframe_url: frameState.iframeUrl,
          page_path: pagePath,
          means_body_ready: signal === "ready.confirmed",
        });
      }
      if (bodyReady) terminalLogged = true;
    };
    const shots = { used: 0, lastAt: 0, lastState: "", shooting: false, kept: { meaningful: false, flat: false, path: "", note: "" } };
    let surfacePage = input.page;
    launchSurface = surfacePage;
    async function lookAtScreen(required: boolean, visibleSurface = false, decide = false) {
      const state = !visibleSurface && !required ? "no-surface" : shots.kept.meaningful ? "painted" : shots.kept.flat ? "flat" : "surface";
      const take = decide || shouldCaptureShot({ used: shots.used, limit: SHOTS_PER_GAME, lastState: shots.lastState, state, lastAt: shots.lastAt, now: Date.now(), gapMs: PAINT_GAP_MS, hasSaved: Boolean(shots.kept.path), required });
      const wait = required || decide ? 800 : capWait(budget, Date.now() - openedAt, 800);
      if (decide && shots.shooting) {
        const started = Date.now();
        while (shots.shooting && Date.now() - started < 900) await new Promise((resolve) => setTimeout(resolve, 40));
      }
      if ((!decide && (!take || shots.shooting || (!required && wait < 200))) || surfacePage.isClosed()) {
        if (!required && state === "no-surface") shots.lastState = state;
        return shots.kept;
      }
      shots.shooting = true;
      shots.used += 1;
      shots.lastAt = Date.now();
      try {
        const paint = await samplePaint(surfacePage, input.taskId, card.gameKey || card.name, wait, required && !decide);
        shots.lastState = !visibleSurface && !required ? "no-surface" : paint.meaningful ? "painted" : paint.flat ? "flat" : "surface";
        if (paint.path || paint.meaningful || paint.flat) shots.kept = { meaningful: paint.meaningful, flat: paint.flat, path: paint.path || shots.kept.path, note: paint.note };
        await noteGameFrameRegion(surfacePage).catch(() => undefined);
        return shots.kept;
      } finally {
        shots.shooting = false;
      }
    }
    const logTimeout = (elapsedMs: number, pagePath: string) => {
      if (terminalLogged) return;
      emitSignals(false, elapsedMs, pagePath);
      terminalLogged = true;
      observeGame("game.loading.timeout", {
        task_id: input.taskId,
        game_id: card.gameKey || card.name,
        provider: card.vendor,
        clicked_at: clickedAt,
        elapsed_ms: elapsedMs,
        page_path: pagePath,
        iframe_detected: marks.detected,
        iframe_loaded: marks.loaded,
        surface_visible: marks.surface,
        ready_confirmed: false,
      });
    };
    const observe = async (): Promise<GameCheckDraft> => {
      const elapsed = () => Date.now() - openedAt;
      try {
        await located.locator.click({ timeout: Math.max(200, capWait(budget, elapsed(), 5_000)), noWaitAfter: true });
        launchFacts.clicked = true;
      } catch {
        launchFacts.clickMissed = true;
        const detail = evidenceDetail({ reason: "没有点开游戏入口", network, consoleErrors, stage: "打开入口" });
        return { ...baseItem(card), checkStatus: "FAILED", durationMs: elapsed(), summary: "进入失败", evidence: formatCheckEvidence(detail), evidenceDetail: detail, network };
      }
      let lastBasis = "还没有游戏主体已就绪的证据";
      let leftSince = 0;
      const elapsedAt = (from: number) => Date.now() - from;
      while (capWait(budget, elapsed(), 1) > 0) {
        const left = Math.max(200, capWait(budget, elapsed(), budget));
        input.page.setDefaultTimeout(left);
        input.page.setDefaultNavigationTimeout(left);
        if (input.shouldCancel && await input.shouldCancel()) {
          const detail = evidenceDetail({ reason: "用户停止了后续游戏检查，本游戏页已关闭", network, consoleErrors, stage: "停止" });
          return { ...baseItem(card), checkStatus: "SKIPPED", durationMs: elapsed(), summary: "任务已停止", skipReason: "任务已停止，未继续等待", stopKind: "CANCEL", evidence: formatCheckEvidence(detail), evidenceDetail: detail, network };
        }
        if (input.page.isClosed()) {
          const detail = evidenceDetail({ reason: "授权页面已关闭", network, consoleErrors, stage: "授权" });
          return { ...baseItem(card), checkStatus: "NEEDS_HUMAN", durationMs: elapsed(), summary: "授权浏览器已关闭", stopKind: "AUTH", evidence: formatCheckEvidence(detail), evidenceDetail: detail, network };
        }
        let offOrigin = false;
        try {
          const landed = new URL(input.page.url());
          captureRoute(input.page.url());
          offOrigin = landed.origin !== input.origin && !isAllowedGameHost(landed.host);
        } catch {
          offOrigin = true;
        }
        launchFacts.offOrigin = offOrigin;
        const snapshot = await readPageSnapshot(input.page);
        const body = snapshot.textSample;
        const challenge = challengeMessage(200, body);
        const loginExpired = /登录已过期|登录失效|请重新登录/.test(body);
        if ((challenge || loginExpired) && !/游戏打开失败/.test(body)) {
          const detail = evidenceDetail({ reason: "进入后遇到登录失效或验证挑战，未绕过，不能记为进入成功", network, consoleErrors, stage: "授权" });
          return { ...baseItem(card), checkStatus: "NEEDS_HUMAN", durationMs: elapsed(), summary: challenge || "登录已失效，请重新登录后再继续。", stopKind: loginExpired && !challenge ? "AUTH" : "CHALLENGE", entryPath: snapshot.path, pageTitle: snapshot.title, evidence: formatCheckEvidence(detail), evidenceDetail: detail, network };
        }
        if (snapshot.path) route.current = snapshot.path;
        if (isGameRoute(snapshot.path)) route.game = snapshot.path;
        const seen = await readLaunchSurface(input.page);
        await syncLaunchFrames(surfacePage);
        if (seen.iframeVisible) sawIframe = true;
        lastSurface = seen.visibleSurface;
        const siblings = await siblingGamePages(input.page);
        if (siblings.page) {
          surfacePage = siblings.page;
          if (!route.game) route.game = siblings.paths[0] || route.game;
        } else {
          surfacePage = input.page;
        }
        launchSurface = surfacePage;
        const loadExcerpt = await findGameLoadFailure(surfacePage).catch(() => "") || (surfacePage === input.page ? "" : await findGameLoadFailure(input.page).catch(() => ""));
        if (loadExcerpt) {
          launchFacts.explicitFailure = "游戏画面显示加载失败";
          terminalLogged = true;
          const failedShot = await lookAtScreen(true, seen.visibleSurface);
          const detail = evidenceDetail({ reason: `游戏画面显示加载失败：${loadExcerpt}。没有点击再试一次或返回大厅。`, network, consoleErrors, stage: "加载失败", note: failedShot.note });
          return { ...baseItem(card), checkStatus: "FAILED" as const, durationMs: elapsed(), summary: "加载失败", screenshotPath: failedShot.path, entryPath: route.game || snapshot.path, pageTitle: snapshot.title, evidence: formatCheckEvidence(detail), evidenceDetail: detail, network };
        }
        const awayFor = route.game && route.current && !isGameRoute(route.current) && !offOrigin && !seen.iframeVisible;
        if (awayFor) {
          if (!leftSince) leftSince = Date.now();
        } else {
          leftSince = 0;
        }
        const leaveInput = { gamePath: route.game, currentPath: awayFor ? route.current : route.game, iframeVisible: seen.iframeVisible, leftForMs: leftSince ? elapsedAt(leftSince) : 0, otherGameOpen: siblings.otherGameOpen, pagesKnown: siblings.known };
        if (siteLeaveNeedsReview(leaveInput)) {
          const detail = evidenceDetail({ reason: `顶层地址已从 ${route.game} 离开到 ${route.current}，但没能确认游戏 frame 或新标签页是否仍打开。证据不足，待人工确认。没有点击继续、下注或旋转。`, network, consoleErrors, stage: "待人工确认" });
          return { ...baseItem(card), checkStatus: "NEEDS_HUMAN", durationMs: elapsed(), summary: "顶层地址已变化，游戏画面证据不足，待人工确认", entryPath: route.game, pageTitle: snapshot.title, evidence: formatCheckEvidence(detail), evidenceDetail: detail, network };
        }
        if (shouldRecordSiteLeave(leaveInput)) {
          terminalLogged = true;
          const leaving = await lookAtScreen(true, true);
          const errors = consoleErrors.slice(0, 5).join("；");
          const detail = evidenceDetail({
            reason: `站点已离开游戏路由。离开前 ${route.game}，离开后 ${route.current}。判定用时 ${elapsed()} 毫秒。此时巡检器尚未恢复目录。离开时没有可见的游戏 iframe。${errors ? `离开时控制台：${errors}` : "离开时没有读到控制台错误。"}`,
            network,
            consoleErrors,
            stage: "站点离开游戏路由",
          });
          return { ...baseItem(card), checkStatus: "FAILED", durationMs: elapsed(), summary: "站点已离开游戏路由", screenshotPath: leaving.path, entryPath: route.game, pageTitle: snapshot.title, evidence: formatCheckEvidence(detail), evidenceDetail: detail, network };
        }
        let paint = await lookAtScreen(false, seen.visibleSurface);
        const judged = assessLaunchSignals({ text: body || seen.text, title: snapshot.title || seen.title, offOrigin, visibleSurface: seen.visibleSurface, meaningfulPaint: paint.meaningful, brokenMedia: seen.brokenMedia, flatPlaceholder: paint.flat });
        lastBasis = judged.basis;
        emitSignals(false, elapsed(), snapshot.path);
        if (judged.verdict === "failed") {
          launchFacts.explicitFailure = judged.basis;
          terminalLogged = true;
          paint = await lookAtScreen(true, seen.visibleSurface);
        }
        if (judged.verdict === "passed") {
          const confirmed = await lookAtScreen(true, true, true);
          paint = confirmed;
          const overlay = await findContinueOverlay(surfacePage).catch(() => "absent" as const);
          if (overlay === "visible") {
            launchFacts.continueVisible = true;
            const surface = await describeSurface(surfacePage, input.origin, card.name, catalogPath);
            const detail = evidenceDetail({ reason: "游戏画面上有继续或开始覆盖层。没有自动点击，因为该按钮可能进入可投注画面或开始一局。", network, consoleErrors, stage: "等待继续", note: surface.note });
            return { ...baseItem(card), checkStatus: "NEEDS_HUMAN", durationMs: elapsed(), summary: "游戏已加载，等待继续确认", screenshotPath: confirmed.path, entryPath: route.game || snapshot.path, pageTitle: snapshot.title, evidence: formatCheckEvidence(detail), evidenceDetail: detail, surface, network };
          }
          const stage = settleLaunch({ ...launchFacts, budgetEnded: false }, launchResult).stage;
          if (!decisionAllowsPass(confirmed) || stage !== "GAME_READY") {
            lastBasis = stage === "GAME_READY"
              ? "当前游戏画面截图仍是空白或加载占位，不能记为游戏主体已就绪。iframe、load、地址和标题都不能单独算成功。"
              : "画面仍是加载中，游戏主体还没有稳定，不能记为进入成功。";
          } else {
            const surface = await describeSurface(surfacePage, input.origin, card.name, catalogPath);
            const where = siblings.otherGameOpen ? `游戏在新标签页 ${siblings.paths[0] || route.game}。` : isGameRoute(snapshot.path) ? `判定时页面仍在游戏路由 ${snapshot.path}，尚未恢复目录。` : "";
            const detail = evidenceDetail({ reason: "游戏主体已就绪：当前游戏画面截图有实际内容，不是空白、加载占位或外层容器。没有点击继续、下注或旋转。", network, consoleErrors, stage: "游戏主体", note: `${where}${surface.note}${confirmed.note}` });
            emitSignals(true, elapsed(), route.game || snapshot.path);
            return { ...baseItem(card), checkStatus: "PASSED", durationMs: elapsed(), summary: "进入成功，未执行投注", screenshotPath: confirmed.path, entryPath: route.game || snapshot.path, pageTitle: snapshot.title, evidence: formatCheckEvidence(detail), evidenceDetail: detail, surface, network };
          }
        }
        if (judged.verdict === "failed") {
          const surface = await describeSurface(input.page, input.origin, card.name, catalogPath);
          const stillOnGame = isGameRoute(snapshot.path) ? `判定时页面仍在游戏路由 ${snapshot.path}，尚未恢复目录。` : "";
          const detail = evidenceDetail({ reason: judged.basis, network, consoleErrors, stage: "启动错误", note: `${stillOnGame}${surface.note}${paint.note}` });
          return { ...baseItem(card), checkStatus: "FAILED", durationMs: elapsed(), summary: /加载失败/.test(judged.basis) ? "加载失败" : "进入失败", screenshotPath: paint.path, entryPath: snapshot.path, pageTitle: snapshot.title, evidence: formatCheckEvidence(detail), evidenceDetail: detail, surface, network };
        }
        const pause = capWait(budget, elapsed(), 400);
        if (pause <= 0) break;
        await input.page.waitForTimeout(pause).catch(() => undefined);
      }
      budgetEnded = true;
      const snapshot = await readPageSnapshot(input.page);
      route.current = snapshot.path;
      if (isGameRoute(snapshot.path)) route.game = snapshot.path;
      const seen = await readLaunchSurface(input.page);
      if (seen.iframeVisible) sawIframe = true;
      const paint = await lookAtScreen(true, true, true);
      const closingFailure = await findGameLoadFailure(surfacePage).catch(() => "") || (surfacePage === input.page ? "" : await findGameLoadFailure(input.page).catch(() => ""));
      if (closingFailure) {
        launchFacts.explicitFailure = "游戏画面显示加载失败";
        const detail = evidenceDetail({ reason: `游戏画面显示加载失败：${closingFailure}。没有点击再试一次或返回大厅。`, network, consoleErrors, stage: "加载失败", note: paint.note });
        return { ...baseItem(card), checkStatus: "FAILED" as const, durationMs: Math.min(budget, elapsed()), summary: "加载失败", screenshotPath: paint.path, entryPath: route.game || snapshot.path, pageTitle: snapshot.title, evidence: formatCheckEvidence(detail), evidenceDetail: detail, network };
      }
      const overlay = await findContinueOverlay(surfacePage).catch(() => "absent" as const);
      if (overlay === "visible") {
        launchFacts.continueVisible = true;
        const detail = evidenceDetail({ reason: "期限到达时仍看到继续或开始覆盖层。没有自动点击。", network, consoleErrors, stage: "等待继续", note: paint.note });
        return { ...baseItem(card), checkStatus: "NEEDS_HUMAN", durationMs: Math.min(budget, elapsed()), summary: "游戏已加载，等待继续确认", screenshotPath: paint.path, entryPath: route.game || snapshot.path, pageTitle: snapshot.title, evidence: formatCheckEvidence(detail), evidenceDetail: detail, network };
      }
      const stage = settleLaunch({ ...launchFacts, budgetEnded: true }, launchResult).stage;
      if (decisionAllowsPass(paint) && stage === "GAME_READY") {
        const detail = evidenceDetail({ reason: "游戏主体已就绪：期限前最后一次游戏画面截图有实际内容。没有点击继续、下注或旋转。", network, consoleErrors, stage: "游戏主体", note: paint.note });
        emitSignals(true, elapsed(), route.game || snapshot.path);
        return { ...baseItem(card), checkStatus: "PASSED", durationMs: Math.min(budget, elapsed()), summary: "进入成功，未执行投注", screenshotPath: paint.path, entryPath: route.game || snapshot.path, pageTitle: snapshot.title, evidence: formatCheckEvidence(detail), evidenceDetail: detail, network };
      }
      if (decisionAllowsPass(paint)) {
        const detail = evidenceDetail({ reason: "等到单款期限，画面仍是加载中，不能记为进入成功。没有点击继续、下注或旋转。", network, consoleErrors, stage: "主体加载", note: paint.note });
        logTimeout(Math.min(budget, elapsed()), route.game || snapshot.path);
        return { ...baseItem(card), checkStatus: "FAILED", durationMs: Math.min(budget, elapsed()), summary: "加载中", screenshotPath: paint.path, entryPath: route.game || snapshot.path, pageTitle: snapshot.title, evidence: formatCheckEvidence(detail), evidenceDetail: detail, network };
      }
      const unresolved = unresolvedLaunchStatus({ iframeVisible: sawIframe, paintFlat: paint.flat, readable: Boolean(paint.path) });
      if (unresolved.checkStatus === "NEEDS_HUMAN") {
        const detail = evidenceDetail({ reason: `${unresolved.summary}。${isGameRoute(snapshot.path) ? `路由仍是 ${snapshot.path}。` : ""}没有把 iframe 出现或 load 当成游戏主体。没有点击继续、下注或旋转。`, network, consoleErrors, stage: "可投注确认", note: paint.note });
        return { ...baseItem(card), checkStatus: "NEEDS_HUMAN", durationMs: Math.min(budget, elapsed()), summary: unresolved.summary, screenshotPath: paint.path, entryPath: route.game || snapshot.path, pageTitle: snapshot.title, evidence: formatCheckEvidence(detail), evidenceDetail: detail, network };
      }
      const placeholder = paint.flat ? "画面仍是空白或灰色占位。" : "";
      const stillOnGame = isGameRoute(snapshot.path) ? `判定时游戏路由仍打开：${snapshot.path}。尚未恢复目录。` : "";
      const detail = evidenceDetail({ reason: `加载超时/待确认。${placeholder}${stillOnGame}${lastBasis} 已到单款 ${Math.round(budget / 1000)} 秒期限，导航和动画不能延长。`, network, consoleErrors, stage: "加载期限", note: paint.note });
      logTimeout(Math.min(budget, elapsed()), route.game || snapshot.path);
      return { ...baseItem(card), checkStatus: "FAILED", durationMs: Math.min(budget, elapsed()), summary: unresolved.summary, screenshotPath: paint.path, entryPath: route.game || snapshot.path, pageTitle: snapshot.title, evidence: formatCheckEvidence(detail), evidenceDetail: detail, network };
    };
    const launched = await new Promise<GameCheckDraft>((resolve, reject) => {
      let settled = false;
      const finish = (value: GameCheckDraft) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        resolve(value);
      };
      timer = setTimeout(() => {
        void (async () => {
          const where = isGameRoute(route.current) ? `判定时游戏路由仍打开：${route.current}。尚未恢复目录。` : "";
          const paint = await within(2_000, lookAtScreen(true, true, true), { meaningful: false, flat: true, path: "", note: "截图没有在期限内返回。" });
          if (settled) return;
          const timedFailure = await within(1_500, findGameLoadFailure(surfacePage).then((value) => value, () => ""), "");
          if (settled) return;
          if (timedFailure) {
            launchFacts.explicitFailure = "游戏画面显示加载失败";
            const detail = evidenceDetail({ reason: `游戏画面显示加载失败：${timedFailure}。没有点击再试一次或返回大厅。`, network, consoleErrors, stage: "加载失败" });
            budgetEnded = true;
            finish({ ...baseItem(card), checkStatus: "FAILED", durationMs: budget, summary: "加载失败", screenshotPath: paint.path, entryPath: route.game || route.current, evidence: formatCheckEvidence(detail), evidenceDetail: detail, network });
            return;
          }
          const overlay = await within(800, findContinueOverlay(surfacePage).then((value) => value, () => "absent" as const), "absent" as const);
          if (settled) return;
          if (overlay === "visible") {
            launchFacts.continueVisible = true;
            const detail = evidenceDetail({ reason: `期限到达时仍看到继续或开始覆盖层。没有自动点击。${where}`, network, consoleErrors, stage: "等待继续" });
            budgetEnded = true;
            finish({ ...baseItem(card), checkStatus: "NEEDS_HUMAN", durationMs: budget, summary: "游戏已加载，等待继续确认", screenshotPath: paint.path, entryPath: route.game || route.current, evidence: formatCheckEvidence(detail), evidenceDetail: detail, network });
            return;
          }
          const stage = settleLaunch({ ...launchFacts, budgetEnded: true }, launchResult).stage;
          if (decisionAllowsPass(paint) && stage === "GAME_READY") {
            const detail = evidenceDetail({ reason: `游戏主体已就绪：期限前最后一次游戏画面截图有实际内容。没有点击继续、下注或旋转。${where}`, network, consoleErrors, stage: "游戏主体" });
            budgetEnded = true;
            finish({ ...baseItem(card), checkStatus: "PASSED", durationMs: budget, summary: "进入成功，未执行投注", screenshotPath: paint.path, entryPath: route.game || route.current, evidence: formatCheckEvidence(detail), evidenceDetail: detail, network });
            return;
          }
          if (decisionAllowsPass(paint)) {
            const detail = evidenceDetail({ reason: `等到单款期限，画面仍是加载中，不能记为进入成功。没有点击继续、下注或旋转。${where}`, network, consoleErrors, stage: "主体加载" });
            budgetEnded = true;
            logTimeout(budget, route.game || route.current);
            finish({ ...baseItem(card), checkStatus: "FAILED", durationMs: budget, summary: "加载中", screenshotPath: paint.path, entryPath: route.game || route.current, evidence: formatCheckEvidence(detail), evidenceDetail: detail, network });
            return;
          }
          const unresolved = unresolvedLaunchStatus({ iframeVisible: sawIframe, paintFlat: paint.flat || !paint.path, readable: Boolean(paint.path) });
          const reason = unresolved.checkStatus === "NEEDS_HUMAN"
            ? `${unresolved.summary}。没有把加载画面或 iframe 当成游戏主体。没有点击继续、下注或旋转。${where}`
            : `已到单款加载期限，仍不能确认游戏主体，记为加载超时/待确认。${where}`;
          const detail = evidenceDetail({ reason, network, consoleErrors, stage: unresolved.checkStatus === "NEEDS_HUMAN" ? "可投注确认" : "加载期限" });
          if (unresolved.checkStatus === "FAILED") logTimeout(budget, route.game || route.current);
          budgetEnded = true;
          finish({ ...baseItem(card), checkStatus: unresolved.checkStatus, durationMs: budget, summary: unresolved.summary, screenshotPath: paint.path, entryPath: route.game || route.current, evidence: formatCheckEvidence(detail), evidenceDetail: detail, network });
        })();
      }, budget + 1_500);
      observe().then(finish, (error) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        reject(error);
      });
    });
    const taskDraft = await launched;
    const frozen = { checkStatus: taskDraft.checkStatus, summary: taskDraft.summary, evidence: taskDraft.evidence, note: taskDraft.evidenceDetail?.note ?? "" };
    await watchLaunchRemainder(launchSurface);
    taskDraft.checkStatus = frozen.checkStatus;
    taskDraft.summary = frozen.summary;
    taskDraft.evidence = frozen.evidence;
    if (taskDraft.evidenceDetail) taskDraft.evidenceDetail = { ...taskDraft.evidenceDetail, note: frozen.note };
    return attachLaunchMeta(taskDraft, launchFacts.budgetEnded);
  } catch (error) {
    const message = redactText(error instanceof Error ? error.message : "检查这一款时出现异常").replace(/\s+/g, " ").slice(0, 160);
    const opened = Boolean(route.game) || frameState.iframePresent;
    const detail = evidenceDetail({ reason: opened ? `游戏页已打开后检查中断：${message}。没有点击继续、下注或旋转。` : `检查这一款时出现异常：${message}`, network, consoleErrors, stage: opened ? "可投注确认" : "检查异常" });
    const draft = opened
      ? { ...baseItem(card), checkStatus: "NEEDS_HUMAN" as const, durationMs: Math.min(budget, Date.now() - openedAt), summary: "游戏入口已打开，未能确认游戏主体", entryPath: route.game, evidence: formatCheckEvidence(detail), evidenceDetail: detail, network }
      : { ...baseItem(card), checkStatus: "FAILED" as const, durationMs: Math.min(budget, Date.now() - openedAt), summary: "进入失败", evidence: formatCheckEvidence(detail), evidenceDetail: detail, network };
    const frozen = { checkStatus: draft.checkStatus, summary: draft.summary, evidence: draft.evidence, note: draft.evidenceDetail?.note ?? "" };
    await watchLaunchRemainder(launchSurface).catch(() => undefined);
    draft.checkStatus = frozen.checkStatus;
    draft.summary = frozen.summary;
    draft.evidence = frozen.evidence;
    if (draft.evidenceDetail) draft.evidenceDetail = { ...draft.evidenceDetail, note: frozen.note };
    return attachLaunchMeta(draft, launchFacts.budgetEnded);
  } finally {
    if (timer) clearTimeout(timer);
    if (!input.page.isClosed()) {
      input.page.setDefaultTimeout(30_000);
      input.page.setDefaultNavigationTimeout(30_000);
    }
    stopWatch();
    input.page.off("console", onConsole);
    input.page.off("pageerror", onPageError);
    input.page.off("framenavigated", onNavigate);
    input.page.off("frameattached", onFrameAttached);
    input.page.off("framedetached", onFrameDetached);
    input.page.off("requestfailed", onFrameRequestFailed);
    await closeStrayGamePages(input.page);
  }
}


export async function closeStrayGamePages(page: import("playwright").Page) {
  let context: import("playwright").BrowserContext;
  try {
    context = page.context();
  } catch {
    return;
  }
  const others = context.pages().filter((item) => item !== page && !item.isClosed());
  await Promise.all(others.map((item) => Promise.race([
    item.close().catch(() => undefined),
    new Promise((resolve) => setTimeout(resolve, 1_500)),
  ])));
}

async function captureFrameRegion(page: import("playwright").Page, frameId: string, generation: number) {
  const selector = `[data-autotest-frame-id="${frameId}"]`;
  try {
    const locator = page.locator(selector);
    if (await locator.count() !== 1) return null;
    const proof = await locator.evaluate((node, expected) => {
      const element = node as HTMLIFrameElement;
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      const opacity = Number(style.opacity || "1");
      return {
        id: element.getAttribute("data-autotest-frame-id") || "",
        width: box.width,
        height: box.height,
        visible: style.display !== "none" && style.visibility !== "hidden" && opacity > 0,
        inViewport: box.bottom > 0 && box.right > 0 && box.top < window.innerHeight && box.left < window.innerWidth,
        expected,
      };
    }, frameId);
    const bytes = await locator.screenshot({ timeout: 800 });
    if (!bytes?.length || !proof) return null;
    const scan = scanPng(bytes);
    const attributed = frameShotCoversElement({
      shotWidth: scan.width,
      shotHeight: scan.height,
      elementWidth: proof.width,
      elementHeight: proof.height,
      elementVisible: proof.visible,
      elementInViewport: proof.inViewport,
      frameId,
      elementFrameId: proof.id,
      readable: scan.readable,
    });
    return { frameId, generation, meaningful: paintIsMeaningful(scan), attributed, bytes };
  } catch {
    return null;
  }
}

async function collectLaunchFrames(
  page: import("playwright").Page,
  origin: string,
  notes: ReadonlyMap<string, { load: LaunchFrame["load"]; generation: number }>,
  identityOf: (frame: import("playwright").Frame) => string,
): Promise<LaunchFrame[]> {
  for (const frame of page.frames()) {
    if (!frame.parentFrame()) continue;
    const id = identityOf(frame);
    const element = await frame.frameElement().catch(() => null);
    if (!element) continue;
    await element.evaluate((node, value) => {
      (node as HTMLIFrameElement).setAttribute("data-autotest-frame-id", value);
    }, id).catch(() => undefined);
    await element.dispose().catch(() => undefined);
  }
  const dom = await page.evaluate(() => {
    return Array.from(document.querySelectorAll("iframe")).map((node) => {
      const frame = node as HTMLIFrameElement;
      const box = frame.getBoundingClientRect();
      const style = getComputedStyle(frame);
      return {
        frameId: frame.getAttribute("data-autotest-frame-id"),
        src: frame.getAttribute("src") || "",
        width: box.width,
        height: box.height,
        visible: style.display !== "none" && style.visibility !== "hidden" && box.width > 0 && box.height > 0,
      };
    });
  }).catch(() => []);
  if (!Array.isArray(dom)) return [];
  const snapshots = dom.map((item) => {
    const endpoint = frameEndpoint(publicFrameUrl(item.src || ""));
    let crossOrigin = false;
    try {
      crossOrigin = Boolean(item.src) && item.src !== "about:blank" && new URL(item.src, origin).origin !== origin;
    } catch {
      crossOrigin = Boolean(item.src);
    }
    return { frameId: item.frameId, host: endpoint.host, path: endpoint.path, width: item.width, height: item.height, visible: item.visible, crossOrigin };
  });
  return assignFrameLoad(snapshots, [...notes.entries()].map(([frameId, note]) => ({ frameId, load: note.load, generation: note.generation })));
}

async function findGameLoadFailure(page: import("playwright").Page) {
  if (page.isClosed()) return "";
  const read = (frame: import("playwright").Frame) => within(600, frame.evaluate((source) => {
    const text = (document.body?.innerText || "").replace(/\s+/g, " ");
    const match = text.match(new RegExp(source));
    return match ? match[0].slice(0, 80) : "";
  }, GAME_LOAD_FAILURE_SOURCE).catch(() => ""), "");
  const own = await read(page.mainFrame());
  if (own) return own;
  let seen = 0;
  for (const frame of page.frames()) {
    if (frame === page.mainFrame()) continue;
    if (seen >= 6) break;
    seen += 1;
    const found = await read(frame);
    if (found) return found;
  }
  return "";
}

async function readLaunchSurface(page: import("playwright").Page) {
  return within(1_500, page.evaluate(() => {
    const text = (document.body?.innerText || "").replace(/\s+/g, " ").trim().slice(0, 400);
    const title = document.title.slice(0, 120);
    const sized = (node: Element) => {
      const box = (node as HTMLElement).getBoundingClientRect();
      const style = getComputedStyle(node);
      return style.display !== "none" && style.visibility !== "hidden" && box.width >= 160 && box.height >= 120;
    };
    const iframeVisible = Array.from(document.querySelectorAll("iframe")).some(sized);
    const visibleSurface = iframeVisible || Array.from(document.querySelectorAll("canvas")).some(sized);
    const brokenMedia = Array.from(document.querySelectorAll("img")).some((node) => {
      const image = node as HTMLImageElement;
      const box = image.getBoundingClientRect();
      return image.complete && image.naturalWidth === 0 && box.width >= 16 && box.height >= 16 && Boolean(image.currentSrc || image.getAttribute("src"));
    });
    return { text, title, visibleSurface, iframeVisible, brokenMedia };
  }), { text: "", title: "", visibleSurface: false, iframeVisible: false, brokenMedia: false });
}

async function samplePaint(page: import("playwright").Page, taskId: string, key: string, timeout: number, allowPage = false) {
  if ((timeout < 200 && !allowPage) || page.isClosed()) return { meaningful: false, flat: false, path: "", note: "" };
  const shot = await captureViewport(page, taskId, key, !allowPage, Math.min(800, Math.max(200, timeout)));
  const scan = shot.bytes.length ? scanPng(shot.bytes) : null;
  const flat = Boolean(scan && ((scan.flatRatio ?? 0) >= 0.82 || scan.blankRatio >= 0.9 || scan.varied === false));
  return { meaningful: Boolean(scan && paintIsMeaningful(scan) && !flat), flat, path: shot.path, note: shot.note };
}

function frameNote(frame: GameFrameWatch, located: { href: string; matchedBy: string }) {
  return `定位 ${located.matchedBy} ${located.href}。iframe ${frame.src || "无"} ${frame.width}x${frame.height} 可见 ${frame.visible ? "是" : "否"} 加载 ${frame.loadMs ?? "无"}ms 嵌套 ${frame.nested ? "是" : "否"}。`;
}

async function finishFromFrame(
  input: { page: import("playwright").Page; origin: string; taskId: string; requireCanvas: boolean; requireTitle: boolean },
  card: GameCard,
  active: import("playwright").Page,
  frame: GameFrameWatch,
  located: { href: string; matchedBy: string },
  catalogPath: string,
  network: NetworkNote[],
  consoleErrors: string[],
  started: number,
) {
  const limits = gameCheckLimits();
  const first = await captureViewport(active, input.taskId, card.gameKey || card.name);
  await active.waitForTimeout(limits.stabilityMs).catch(() => undefined);
  const second = await captureViewport(active, input.taskId, card.gameKey || card.name);
  const after = await readPageSnapshot(active);
  const surface = await describeSurface(active, input.origin, card.name, catalogPath);
  const delta = first.bytes && second.bytes ? pngDifference(first.bytes, second.bytes) : { changed: true };
  const readable = second.bytes.length > 0 && !second.judgment.reason.includes("无法读取");
  const stillLoading = !first.judgment.blank && delta.changed;
  const bodyReady = readable && !second.judgment.blank && !stillLoading;
  const confirmed = judgeEntry({
    text: after.textSample,
    title: after.title,
    gameName: card.name,
    hasFrame: true,
    entryPath: after.path,
    catalogPath,
    requests: network,
    launch: { appeared: true, sized: frame.sized, loaded: frame.loaded, bodyReady },
  });
  const stage = bodyReady ? "" : second.judgment.blank ? "白屏" : stillLoading ? "主体加载" : frame.loaded ? "主体确认" : "iframe加载";
  const failedLaunch = !bodyReady && (second.judgment.blank || stillLoading || !frame.loaded || confirmed.verdict === "failed");
  const reason = bodyReady ? confirmed.basis : second.judgment.blank ? "截图被判定为空白，不能记为进入成功" : stillLoading ? "两次画面差异仍很大，仍在加载，不能记为进入成功" : !frame.loaded ? "iframe 在时限内没有完成加载，不能记为进入成功" : "游戏入口已打开：iframe 已出现，截图不能确认游戏主体。load 事件未当作启动成功。";
  const detail = evidenceDetail({ reason, network, consoleErrors, stage, note: `${frameNote(frame, located)}${surface.note}${second.note}` });
  const passed = confirmed.verdict === "passed" && bodyReady;
  const summary = passed ? "游戏画面已就绪，未执行投注" : confirmed.verdict === "failed" ? "打开失败" : second.judgment.blank ? "游戏主体白屏" : stillLoading ? "游戏主体一直加载" : !frame.loaded ? "iframe 加载超时" : "游戏入口已打开";
  return { ...baseItem(card), checkStatus: passed ? "PASSED" as const : failedLaunch || confirmed.verdict === "failed" ? "FAILED" as const : "NEEDS_HUMAN" as const, durationMs: Date.now() - started, summary, screenshotPath: second.path, entryPath: after.path, pageTitle: after.title, evidence: formatCheckEvidence(detail), evidenceDetail: detail, surface, network };
}

async function finishLegacy(
  input: { page: import("playwright").Page; origin: string; taskId: string; requireCanvas: boolean; requireTitle: boolean },
  card: GameCard,
  active: import("playwright").Page,
  catalogPath: string,
  network: NetworkNote[],
  consoleErrors: string[],
  started: number,
) {
  const limits = gameCheckLimits();
  const first = await captureViewport(active, input.taskId, card.gameKey || card.name);
  await active.waitForTimeout(limits.stabilityMs).catch(() => undefined);
  const second = await captureViewport(active, input.taskId, card.gameKey || card.name);
  const after = await readPageSnapshot(active);
  const surface = await describeSurface(active, input.origin, card.name, catalogPath);
  const delta = first.bytes && second.bytes ? pngDifference(first.bytes, second.bytes) : { changed: true };
  const readable = second.bytes.length > 0 && !second.judgment.reason.includes("无法读取");
  const confirmed = judgeEntry({ text: after.textSample, title: after.title, gameName: card.name, hasFrame: await visibleGameFrame(active), entryPath: after.path, catalogPath, requireCanvas: input.requireCanvas, requireTitle: input.requireTitle, vision: { blank: second.judgment.blank, readable }, requests: network });
  const stillBlank = second.judgment.blank || confirmed.verdict === "review";
  const stillLoading = !first.judgment.blank && delta.changed;
  const stage = stillBlank ? "白屏" : stillLoading ? "主体加载" : confirmed.verdict === "failed" ? (/启动请求失败/.test(confirmed.basis) ? "资源加载" : "启动错误") : "";
  const reason = stillBlank ? confirmed.basis || "截图仍为空白，不能记为进入成功" : stillLoading ? "两次画面差异仍很大，仍在加载，不能记为进入成功" : confirmed.basis;
  const detail = evidenceDetail({ reason, network, consoleErrors, stage, note: `${surface.note}${second.note}` });
  const passed = confirmed.verdict === "passed" && !stillBlank && !stillLoading;
  const summary = passed ? "界面已渲染，未执行投注" : confirmed.verdict === "failed" ? "打开失败" : stillBlank ? "游戏主体白屏" : stillLoading ? "游戏主体一直加载" : "待人工确认：画面仍为空白或仍在加载";
  return { ...baseItem(card), checkStatus: passed ? "PASSED" as const : stillBlank || stillLoading || confirmed.verdict === "failed" ? "FAILED" as const : "NEEDS_HUMAN" as const, durationMs: Date.now() - started, summary, screenshotPath: second.path, entryPath: after.path, pageTitle: after.title, evidence: formatCheckEvidence(detail), evidenceDetail: detail, surface, network };
}

async function describeSurface(page: import("playwright").Page, origin: string, gameName: string, catalogPath: string) {
  const pagePath = safePath(page.url());
  const controls = await page.locator("button, a, [role='button'], [data-testid]").evaluateAll((nodes) => nodes.slice(0, 20).map((node) => {
    const element = node as HTMLElement;
    return {
      role: element.getAttribute("role") || element.tagName.toLowerCase(),
      name: (element.innerText || element.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim().slice(0, 40),
      testId: element.getAttribute("data-testid") || "",
    };
  })).catch(() => []);
  const frames: Array<{ accessible: boolean; url: string }> = [];
  for (const frame of page.frames()) {
    if (frame === page.mainFrame()) continue;
    let accessible = false;
    try {
      accessible = await frame.evaluate(() => Boolean(document.body));
    } catch {
      accessible = false;
    }
    let url = "跨域不可访问";
    if (accessible) {
      try {
        url = new URL(frame.url()).origin === origin ? new URL(frame.url()).pathname : "跨域不可访问";
      } catch {
        url = "跨域不可访问";
      }
    }
    frames.push({ accessible: accessible && url !== "跨域不可访问", url });
    if (frames.length >= 6) break;
  }
  const hasFrame = await visibleGameFrame(page);
  return buildSurfaceReport({ pagePath, gameName, hasFrame, leftCatalog: pagePath !== catalogPath, frames, controls, observedAt: new Date().toISOString() });
}

async function captureViewport(page: import("playwright").Page, taskId: string, key: string, surfaceOnly = false, timeoutMs = 800) {
  const unread: VisionJudgement = { blank: true, entryOpened: false, uiRendered: false, betExecuted: false, needsHuman: true, reason: "截图像素无法读取，不能判断画面。", provider: "local-pixel" };
  try {
    const nodes = page.locator("canvas, iframe");
    const count = Math.min(await within(timeoutMs + 200, nodes.count().then((value) => value, () => 0), 0), 8);
    let target = nodes.first();
    let best = 0;
    let found = false;
    for (let index = 0; index < count; index += 1) {
      const box = await within(timeoutMs + 200, nodes.nth(index).boundingBox().then((value) => value, () => null), null);
      if (!box || box.width < 160 || box.height < 120) continue;
      const area = box.width * box.height;
      if (area <= best) continue;
      best = area;
      target = nodes.nth(index);
      found = true;
    }
    const options = { timeout: timeoutMs, animations: "disabled" as const };
    const empty = Buffer.alloc(0);
    const primary = found ? await within(timeoutMs + 400, target.screenshot(options).then((value) => value, () => empty), empty) : empty;
    const shot = primary.byteLength > 0 || surfaceOnly ? primary : await within(timeoutMs + 400, page.screenshot(options).then((value) => value, () => empty), empty);
    const judgment = await judgeGameScreenshot(shot);
    if (shot.byteLength > 500_000) return { path: "", note: "截图过大，未保存。", judgment, bytes: shot };
    const relative = path.join("game-checks", taskId, `${safeFile(key)}.png`);
    const root = path.resolve(artifactDir());
    const full = path.resolve(root, relative);
    if (!full.startsWith(root + path.sep)) return { path: "", note: judgment.reason, judgment, bytes: shot };
    await mkdir(path.dirname(full), { recursive: true });
    await writeFile(full, shot);
    return { path: relative, note: judgment.reason, judgment, bytes: shot };
  } catch {
    return { path: "", note: "没有保存截图。", judgment: unread, bytes: Buffer.alloc(0) };
  }
}

function evidenceDetail(input: { reason: string; network: NetworkNote[]; consoleErrors: string[]; note?: string; retried?: boolean; stage?: string }): CheckEvidence {
  const failedRequests = input.network.filter((item) => item.status >= 400 && item.purpose !== "static").slice(0, 4).map((item) => ({ method: item.method, path: item.path, status: item.status }));
  return {
    kind: "evidence",
    reason: input.reason,
    statusCode: failedRequests[0]?.status ?? null,
    failedRequests,
    consoleErrors: input.consoleErrors.slice(0, 5),
    retried: Boolean(input.retried),
    stage: input.stage || "",
    note: input.note || "",
  };
}

async function visibleGameFrame(page: import("playwright").Page) {
  const frames = page.locator("iframe, canvas");
  const count = Math.min(await frames.count().catch(() => 0), 8);
  for (let index = 0; index < count; index += 1) {
    const box = await frames.nth(index).boundingBox().catch(() => null);
    if (box && box.width >= 160 && box.height >= 120) return true;
  }
  return false;
}

function pack(
  status: GameCheckOutcome["status"],
  stopKind: GameCheckStopName,
  errorMessage: string,
  items: GameCheckDraft[],
  cards: GameCard[],
  notice: string,
  diagnostics: CatalogDiagnostics,
  catalogEmpty: boolean,
  observations: ObservedRequest[] = [],
): GameCheckOutcome {
  const counts = countCards(cards);
  const attempted = items.filter((item) => item.checkStatus === "PASSED" || item.checkStatus === "FAILED" || (item.checkStatus === "NEEDS_HUMAN" && item.durationMs != null)).length;
  return {
    status,
    stopKind,
    errorMessage: redactText(errorMessage).slice(0, 300),
    catalogEmpty,
    diagnostics,
    items,
    catalog: {
      ...counts,
      notice,
      discovered: cards.length,
      eligible: counts.open + counts.unknown,
      attempted,
      passed: items.filter((item) => item.checkStatus === "PASSED").length,
      failed: items.filter((item) => item.checkStatus === "FAILED").length,
      skipped: items.filter((item) => item.checkStatus === "SKIPPED").length,
      needsHuman: items.filter((item) => item.checkStatus === "NEEDS_HUMAN").length,
      observations,
    },
    resume: false,
    hold: "",
    checkedKeys: [],
    attemptedLaunches: 0,
    remaining: 0,
  };
}

function finishBatch(outcome: GameCheckOutcome, progress: Pick<GameCheckOutcome, "resume" | "checkedKeys" | "attemptedLaunches" | "remaining" | "attemptCounts">): GameCheckOutcome {
  return { ...outcome, ...progress };
}

function watchRequests(page: import("playwright").Page, origin: string, pagePath: string, bucket: ObservedRequest[], limit: number = gameCheckLimits().maxRecorded, phase: RequestPhase = "页面加载", onFailed?: (failed: { method: string; path: string; status: number; error: string }) => void) {
  const began = new Map<string, number>();
  const onRequest = (request: import("playwright").Request) => {
    began.set(request.url(), Date.now());
  };
  const onResponse = (response: import("playwright").Response) => {
    const contentType = response.headers()["content-type"] || "";
    let framePath = safePath(page.url()) || pagePath;
    try {
      const frame = response.frame();
      if (frame && frame !== page.mainFrame()) framePath = safePath(frame.url()) || framePath;
    } catch {
      framePath = safePath(page.url()) || pagePath;
    }
    const note = observationFromUrl({
      origin,
      rawUrl: response.url(),
      method: response.request().method(),
      status: response.status(),
      contentType,
      durationMs: Date.now() - (began.get(response.url()) || Date.now()),
      pagePath: framePath,
      resourceType: response.request().resourceType(),
      seenAt: new Date().toISOString(),
      phase,
    });
    if (note && bucket.length < limit) bucket.push(note);
    if (onFailed && note && note.status >= 400 && note.purpose !== "static") onFailed({ method: note.method, path: note.path, status: note.status, error: "" });
  };
  const onRequestFailed = (request: import("playwright").Request) => {
    if (!onFailed) return;
    const type = request.resourceType();
    if (type === "stylesheet" || type === "script" || type === "image" || type === "font" || type === "media") return;
    let path = "";
    try {
      path = new URL(request.url()).pathname;
    } catch {
      path = "";
    }
    onFailed({ method: request.method().slice(0, 12).toUpperCase(), path, status: 0, error: (request.failure()?.errorText || "无响应").slice(0, 120) });
  };
  page.on("request", onRequest);
  page.on("response", onResponse);
  page.on("requestfailed", onRequestFailed);
  return () => {
    page.off("request", onRequest);
    page.off("response", onResponse);
    page.off("requestfailed", onRequestFailed);
  };
}

function mergeObservations(seen: ObservedRequest[], hosts: string[], pagePath: string) {
  const merged = [...seen];
  for (const host of hosts) {
    if (merged.some((item) => item.crossOrigin && item.path === host)) continue;
    merged.push(pendingHostObservation(host, pagePath));
  }
  return merged.slice(0, gameCheckLimits().maxRecorded);
}

function skippedAll(cards: GameCard[], reason: string, stopKind: GameCheckStopName) {
  return cards.map((card) => skipped(card, reason, stopKind));
}

function skipped(card: GameCard, reason: string, stopKind: GameCheckStopName): GameCheckDraft {
  return { ...baseItem(card), checkStatus: "SKIPPED", skipReason: reason, summary: reason, stopKind };
}

function baseItem(card: GameCard): GameCheckDraft {
  return {
    name: card.name,
    gameKey: card.gameKey,
    vendor: card.vendor,
    catalogStatus: card.catalogStatus,
    statusText: card.statusText,
    checkStatus: "SKIPPED",
    durationMs: null,
    summary: "",
    skipReason: "",
    stopKind: "NONE",
    screenshotPath: "",
    entryPath: "",
    pageTitle: "",
    evidence: "",
    network: [],
  };
}

function emptyDiagnostics(startPath: string, selector: string, reason: string): CatalogDiagnostics {
  return { pagePath: startPath, selector, anchorCount: 0, matched: 0, samples: [], reason };
}

function safePath(raw: string, origin = "") {
  try {
    const url = origin ? new URL(raw, origin) : new URL(raw);
    return url.pathname.slice(0, 180) || "/";
  } catch {
    return (raw.split("?")[0] || "/").slice(0, 180);
  }
}

function safeFile(value: string) {
  return value.replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 40) || "game";
}

function waitGap(ms: number, shouldCancel: () => Promise<boolean>) {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, ms);
    void shouldCancel().then((cancelled) => {
      if (cancelled) {
        clearTimeout(timer);
        resolve();
      }
    }).catch(() => undefined);
  });
}
