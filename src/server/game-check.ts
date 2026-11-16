import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { Prisma } from "@/generated/prisma/client";
import { artifactDir } from "@/lib/config";
import { ApiError } from "@/lib/errors";
import { appendLaunchMeta, BUILTIN_PARSER, clampGameCount, classifySurfaceCard, countCards, GAME_CHECK_LIMITS, gameCheckLimits, gameCheckStallLimitMs, listedCatalogStatus, oneVendorSamplePlan, parsePatrolOptions, patrolRecheckKeys, RECOGNITION_RULE, resolveStoredPatrolMode, selectedGamePlan, validateSelectedSamplePlan, vendorCatalogCount, vendorSamplePlan, visibleStoredRequests } from "@/lib/game-catalog";
import { checkCountSummary, checkResultScope, formatCheckProgress, historyReportPhase, interruptedCheckCanResume, mergeCandidateResults, parseDiscoveryCommand, presentCheckResults, presentDiscovery, publicStopReason, reportContinueAction, reportHeadings, reportNextAction, tallyStoredResults, type CatalogTotals } from "@/lib/game-discovery-view";
import { redactText } from "@/lib/logger";
import { observeGame } from "@/lib/observe-log";
import { prisma, type AppUser } from "@/lib/prisma";
import { isLoopbackHost } from "@/lib/sandbox";
import { assessLaunchTeaching, buildSampleCandidate, matchCandidate, publicLaunchRequests, type SampleCandidate } from "@/lib/game-criteria";
import { describeTeachingPhase, observedRuleReady, ruleGapMessage, teachingCollection, type TeachingPhase, type TeachingRecordView } from "@/lib/game-rule-state";
import { allocateSnapshotVersion, writeSnapshotMeta } from "@/lib/catalog-snapshot";
import { gameCategoryLabel } from "@/lib/game-category-label";
import { catalogIntegrity, catalogSnapshotFile, categoryTargetFromPath, loadGameCatalog, shelfScanRows, type ShelfScanRow } from "@/lib/game-list-sync";
import { isCasinoCatalogPath } from "@/runner/api-catalog";
import { beginTeaching, closeStrayGamePages, finishTeaching, observeSampleGame, readGameCatalog, readPageSnapshot, releaseTeaching, runGameCheck, teachingStatus, type CatalogDiagnostics, type GameCheckDraft } from "@/runner/game-check-runner";
import { captureTeachSnapshot } from "@/runner/teach-snapshot";
import { IDLE_GRANT_MESSAGE, interpretBrowserSession, taskStopForSession } from "@/lib/browser-session";
import { attachAuthorizedPage, bindLiveTask, describeGrantSession, grantHasOpenCheck, hasLiveLogin, liveSession, noteBrowserStillOpen, ownedGrantIds, presentGrant, renewGrantActivity } from "@/runner/game-login";
import { assertNoCoordinateRule } from "@/lib/game-surface";
import { activeObservedCriteria, saveObservedRule } from "@/server/game-parser";
import { assertUrlShape } from "@/runner/ssrf";
import { requireProjectRole } from "@/server/access";
import { normalizeBaseUrl, passiveTargetGate } from "@/server/execution-targets";
import { accessibleProjectWhere } from "@/server/scope";
import { writeAudit } from "@/server/shared";

const SOURCE = "页面目录";

export async function gameCheckCatalog(user: AppUser, projectId = "") {
  const environments = await prisma.environment.findMany({
    where: { project: accessibleProjectWhere(user), ...(projectId ? { projectId } : {}) },
    orderBy: { name: "asc" },
    select: { id: true, name: true, baseUrl: true, automationEnabled: true, project: { select: { id: true, name: true, key: true, isSeed: true } } },
  });
  const items = [];
  for (const environment of environments) {
    let normalized = "";
    try {
      normalized = normalizeBaseUrl(environment.baseUrl);
    } catch {
      continue;
    }
    const target = await prisma.allowedBaseUrl.findUnique({ where: { baseUrl: normalized } });
    if (!target || target.kind === "PRODUCTION") continue;
    const gate = await passiveTargetGate(environment.baseUrl, environment.automationEnabled);
    const host = new URL(normalized).host;
    items.push({
      id: environment.id,
      name: environment.name,
      host,
      project: environment.project,
      runnable: gate.ok,
      reason: gate.ok ? "" : gate.reason,
      kind: target.kind,
      demo: environment.project.isSeed || isLoopbackHost(host),
    });
  }
  const projects = new Map<string, { id: string; name: string; key: string; isSeed: boolean }>();
  for (const item of items) projects.set(item.project.id, item.project);
  if (projects.size === 0) {
    const accessible = await prisma.project.findMany({
      where: accessibleProjectWhere(user),
      select: { id: true, name: true, key: true, isSeed: true },
      orderBy: { name: "asc" },
      take: 50,
    });
    for (const project of accessible) projects.set(project.id, project);
  }
  const recent = await prisma.gameCheckTask.findMany({
    where: { project: accessibleProjectWhere(user), ...(projectId ? { projectId } : {}) },
    orderBy: { createdAt: "desc" },
    take: 8,
    select: { id: true, status: true, startPath: true, createdAt: true, finishedAt: true, catalog: true, environment: { select: { name: true } } },
  });
  return {
    projects: [...projects.values()],
    environments: items,
    recent: recent.map((task) => ({
      id: task.id,
      status: task.status,
      startPath: task.startPath,
      createdAt: task.createdAt,
      environment: task.environment,
      reportPhase: historyReportPhase({ status: task.status, finishedAt: task.finishedAt, remaining: plannedGamesRemain(task.catalog) }),
    })),
    source: SOURCE,
    limits: { maxGames: gameCheckLimits().maxGames, defaultGames: GAME_CHECK_LIMITS.defaultGames, batchSize: gameCheckLimits().batchSize, batchMs: gameCheckLimits().batchMs, concurrency: 1, maxDurationMs: gameCheckLimits().batchMs, gapMs: GAME_CHECK_LIMITS.sandboxGapMs },
  };
}

type OwnerLoop = { timer: ReturnType<typeof setInterval>; run: () => Promise<void> };

export function startGameOwnerLoop() {
  const holder = globalThis as typeof globalThis & { __autotestGameOwner?: boolean | OwnerLoop };
  const current = holder.__autotestGameOwner;
  const run = () => runOwnedQueuedChecks();
  if (current && typeof current === "object") {
    current.run = run;
    return;
  }
  if (current === true) return;
  const slot = { run } as OwnerLoop;
  const timer = setInterval(() => {
    void slot.run();
  }, 5_000);
  timer.unref?.();
  slot.timer = timer;
  holder.__autotestGameOwner = slot;
}

const STALLED_CHECK_MESSAGE = "某一款页面没有在期限内响应，检查已停下。已记下的结果保留，其余游戏未继续。";

function catalogRunId(catalog: unknown) {
  if (!catalog || typeof catalog !== "object" || Array.isArray(catalog) || !("runId" in catalog)) return "";
  return String((catalog as { runId?: unknown }).runId || "");
}

function catalogRecord(catalog: unknown) {
  return catalog && typeof catalog === "object" && !Array.isArray(catalog) ? { ...(catalog as Record<string, unknown>) } : {};
}

async function releaseStalledTask(taskId: string) {
  const task = await prisma.gameCheckTask.findFirst({
    where: { id: taskId, status: "RUNNING", finishedAt: null },
    select: { id: true, catalog: true, startedAt: true, updatedAt: true, grantId: true, startPath: true, environmentId: true },
  }).catch(() => null);
  if (!task) return false;
  const limit = gameCheckStallLimitMs(readStoredPatrol(task.catalog).launchTimeoutMs);
  const latest = await prisma.gameCheckItem.findFirst({
    where: { taskId: task.id },
    orderBy: { updatedAt: "desc" },
    select: { updatedAt: true },
  }).catch(() => null);
  const beat = (latest?.updatedAt ?? task.startedAt ?? task.updatedAt).getTime();
  if (Date.now() - beat < limit) return false;
  return continuePastUnresponsivePage(task);
}

async function continuePastUnresponsivePage(task: { id: string; catalog: unknown; grantId: string; startPath: string; environmentId: string }) {
  const catalog = catalogRecord(task.catalog);
  const checkpoint = checkpointFrom(catalog);
  const checked = new Set(checkpoint.checkedKeys);
  const patrol = readStoredPatrol(catalog);
  let source: Array<{ gameKey?: string; name?: string; vendor?: string; catalogStatus?: string; href?: string }> = patrol.samplePlan;
  if ((patrol.mode === "selected" || patrol.mode === "one-vendor") && source.length === 0) {
    const runId = randomUUID();
    const stopped = await prisma.gameCheckTask.updateMany({
      where: { id: task.id, status: "RUNNING", finishedAt: null },
      data: {
        status: "FAILED",
        stopKind: "NONE",
        finishedAt: new Date(),
        errorMessage: patrol.mode === "one-vendor" ? "指定厂商抽查没有可执行的计划，已停止，没有改查其他厂商" : "指定游戏抽查没有可执行的计划，已停止，没有改查其他游戏",
        catalog: { ...catalog, runId } as Prisma.InputJsonValue,
      },
    });
    return stopped.count > 0;
  }
  if (patrol.mode !== "selected" && patrol.mode !== "one-vendor" && source.length === 0) source = candidateSnapshot(catalog);
  if (patrol.mode !== "selected" && patrol.mode !== "one-vendor" && source.length === 0) {
    const snapshotId = snapshotIdFrom(catalog);
    if (snapshotId) {
      try {
        const file = await loadGameCatalog(catalogSnapshotFile(task.environmentId, snapshotId));
        source = (file?.games || []).map((game) => ({ gameKey: game.gameId, name: game.name, vendor: game.providerCode, catalogStatus: "OPEN", href: game.entryPath }));
      } catch {
        source = [];
      }
    }
  }
  const queue = source.flatMap((item) => {
    const status = String(item.catalogStatus || "UNKNOWN");
    if (status !== "OPEN" && status !== "UNKNOWN") return [];
    const gameKey = String(item.gameKey || "").slice(0, 80);
    const name = String(item.name || gameKey).slice(0, 80);
    if (!gameKey && !name) return [];
    return [{ gameKey, name, vendor: String(item.vendor || "").slice(0, 80), href: String("href" in item ? item.href || "" : "").slice(0, 180), catalogStatus: status as "OPEN" | "UNKNOWN" }];
  });
  const live = liveSession(task.grantId);
  let pageGameId = "";
  try {
    const url = live?.page && !live.page.isClosed() ? live.page.url() : "";
    pageGameId = url.match(/\/game\/(\d+)/)?.[1] || "";
  } catch {
    pageGameId = "";
  }
  const onPage = pageGameId ? queue.find((item) => item.gameKey === pageGameId) : undefined;
  const stuck = onPage || queue.find((item) => !checked.has(item.gameKey || item.name)) || (patrol.mode !== "selected" && patrol.mode !== "one-vendor" && pageGameId && !checked.has(pageGameId) ? { gameKey: pageGameId, name: pageGameId, vendor: "", href: "", catalogStatus: "UNKNOWN" as const } : undefined);
  const stuckKey = stuck ? stuck.gameKey || stuck.name : "";
  const remainingAfter = queue.filter((item) => {
    const id = item.gameKey || item.name;
    if (stuck && stuckKey && !checked.has(stuckKey) && id === stuckKey) return false;
    return !checked.has(id);
  }).length;
  const selectedStop = patrol.mode === "selected" && remainingAfter === 0;
  if (stuck && stuckKey && !checked.has(stuckKey)) {
    await persistGameItem(task.id, {
      name: stuck.name || stuckKey,
      gameKey: stuck.gameKey,
      vendor: stuck.vendor,
      catalogStatus: stuck.catalogStatus,
      statusText: "",
      checkStatus: "FAILED",
      durationMs: null,
      summary: "加载超时",
      skipReason: "",
      stopKind: "NONE",
      screenshotPath: "",
      entryPath: stuck.href,
      pageTitle: "",
      evidence: patrol.mode === "selected"
        ? (selectedStop ? "这一款页面没有在期限内响应，已记下。没有下一个指定游戏，抽查停止。" : "这一款页面没有在期限内响应，已记下。继续抽查下一个指定游戏。")
        : "这一款页面没有在期限内响应，已记下。继续检查后面的游戏。",
      network: [],
    });
    checked.add(stuckKey);
  }
  const remaining = queue.filter((item) => !checked.has(item.gameKey || item.name)).length;
  const runId = randomUUID();
  const nextCatalog = {
    ...catalog,
    runId,
    checkedKeys: [...checked],
    attemptedLaunches: checkpoint.attemptedLaunches + (stuck ? 1 : 0),
    notice: patrol.mode === "selected"
      ? (selectedStop
        ? `${String(catalog.notice || "")} 指定游戏没有在期限内响应，没有下一个指定游戏，抽查停止。`.trim()
        : `${String(catalog.notice || "")} 指定游戏里有一款没有在期限内响应，已记下，继续下一个指定游戏。`.trim())
      : `${String(catalog.notice || "")} 有一款页面没有在期限内响应，已记下并继续后面的游戏。`.trim(),
  } as Prisma.InputJsonValue;
  if (selectedStop || (queue.length > 0 && remaining === 0)) {
    const finished = await prisma.gameCheckTask.updateMany({
      where: { id: task.id, status: "RUNNING", finishedAt: null },
      data: {
        status: "FAILED",
        stopKind: "NONE",
        finishedAt: new Date(),
        errorMessage: selectedStop ? "指定游戏没有在期限内响应，没有下一个指定游戏，抽查已停止" : null,
        catalog: nextCatalog,
      },
    });
    return finished.count > 0;
  }
  const continued = await prisma.gameCheckTask.updateMany({
    where: {
      id: task.id,
      OR: [
        { status: "RUNNING", finishedAt: null },
        { status: "NEEDS_HUMAN", errorMessage: STALLED_CHECK_MESSAGE },
      ],
    },
    data: { status: "QUEUED", stopKind: "NONE", finishedAt: null, errorMessage: null, catalog: nextCatalog },
  });
  if (continued.count > 0 && live?.page && !live.page.isClosed()) {
    try {
      const target = new URL(task.startPath || "/casino", live.origin);
      await live.page.goto(target.toString(), { waitUntil: "domcontentloaded", timeout: 8000 });
    } catch {
      /* 卡住的页面留给下一轮重新打开目录。 */
    }
  }
  return continued.count > 0;
}

async function runOwnedQueuedChecks() {
  for (const grantId of ownedGrantIds()) {
    const running = await prisma.gameCheckTask.findFirst({
      where: { grantId, status: "RUNNING", finishedAt: null },
      select: { id: true },
    }).catch(() => null);
    if (running) await releaseStalledTask(running.id).catch(() => undefined);
    const stopped = await prisma.gameCheckTask.findFirst({
      where: { grantId, status: "NEEDS_HUMAN", errorMessage: STALLED_CHECK_MESSAGE },
      select: { id: true, catalog: true, grantId: true, startPath: true, environmentId: true },
    }).catch(() => null);
    if (stopped) await continuePastUnresponsivePage(stopped).catch(() => undefined);
    const task = await prisma.gameCheckTask.findFirst({
      where: { grantId, status: "QUEUED", finishedAt: null },
      select: { id: true },
    }).catch(() => null);
    if (task) await processGameCheck(task.id).catch(() => undefined);
  }
}

async function runningGameCheckId(projectId: string, environmentId: string) {
  const task = await prisma.gameCheckTask.findFirst({
    where: { projectId, environmentId, finishedAt: null, status: { in: ["QUEUED", "RUNNING"] } },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  return task?.id || "";
}

export async function currentGameLogin(user: AppUser, projectId: string, environmentId: string) {
  if (!projectId || !environmentId) throw new ApiError(400, "请选择项目和环境");
  await requireProjectRole(user, projectId, "MEMBER");
  const runningTaskId = await runningGameCheckId(projectId, environmentId);
  const grant = await prisma.loginGrant.findFirst({
    where: { userId: user.id, projectId, environmentId, status: { in: ["PENDING", "AUTHORIZED"] } },
    orderBy: { createdAt: "desc" },
  });
  if (!grant) {
    const historical = await prisma.loginGrant.findFirst({
      where: { userId: user.id, projectId, environmentId },
      orderBy: { createdAt: "desc" },
    });
    if (!historical?.preview) {
      return {
        item: null,
        preview: null,
        session: interpretBrowserSession({ now: Date.now(), grantStatus: "", expiresAt: null, localOwned: false, heartbeatAt: null, closedReason: "", pageAuth: "unknown", boundTaskId: "" }),
        runningTaskId,
      };
    }
    return { item: presentGrant(historical), session: await describeGrantSession(historical), preview: await publicStoredPreview(historical.preview), runningTaskId };
  }
  let current = grant;
  const clockPast = grant.status === "AUTHORIZED" && Boolean(grant.expiresAt && grant.expiresAt.getTime() <= Date.now());
  const teachingLive = teachingStatus(grant.id).status === "observing" && hasLiveLogin(grant.id);
  if (clockPast && (teachingLive || await grantHasOpenCheck(grant.id))) {
    await renewGrantActivity(grant.id);
    current = await prisma.loginGrant.findUniqueOrThrow({ where: { id: grant.id } });
  }
  const session = await describeGrantSession(current);
  if (!(session.grant === "AUTHORIZED" && session.connection === "owned")) releaseTeaching(grant.id);
  return { item: presentGrant(current), session, preview: await publicStoredPreview(current.preview), runningTaskId };
}

export function batchBlockedReason(input: { kind: string; host: string; confirmed: boolean; phase?: TeachingPhase; reason?: string }) {
  void input;
  return "";
}

export async function listGameChecks(user: AppUser) {
  await sweepOrphanGameChecks();
  const items = await prisma.gameCheckTask.findMany({
    where: { project: accessibleProjectWhere(user) },
    orderBy: { createdAt: "desc" },
    take: 30,
    include: taskInclude(),
  });
  return { items: items.map(presentTask) };
}

export async function previewGameCatalog(user: AppUser, input: unknown) {
  const grant = await usableGrant(user, grantIdFrom(input));
  await assertRunnable(grant.environment.baseUrl, grant.environment.automationEnabled, grant.origin);
  const startPath = cleanStartPath(input);
  const live = await requireLive(grant.id);
  const criteria = await activeObservedCriteria(grant.projectId, grant.environmentId);
  const previous = grant.preview && typeof grant.preview === "object" ? grant.preview as Record<string, unknown> : {};
  const previousId = typeof previous.snapshotId === "string" ? previous.snapshotId : "";
  const snapshotId = randomUUID();
  const version = await allocateSnapshotVersion(grant.environmentId);
  const startedAt = new Date().toISOString();
  const casino = isCasinoCatalogPath(startPath);
  const catalogPath = casino ? catalogSnapshotFile(grant.environmentId, snapshotId) : "";
  const baselinePath = casino && previousId ? catalogSnapshotFile(grant.environmentId, previousId) : "";
  await prisma.loginGrant.update({
    where: { id: grant.id },
    data: {
      preview: {
        ...previous,
        ...preservedTeaching(grant.preview),
        viewKind: "scanning",
        scanningSnapshotId: snapshotId,
        scanningVersion: version,
        scanningStartedAt: startedAt,
        startPath,
      } as Prisma.InputJsonValue,
    },
  });
  let read: Awaited<ReturnType<typeof readGameCatalog>>;
  try {
    read = await readGameCatalog({ page: live.page, origin: live.origin, startPath, cardSelector: BUILTIN_PARSER.cardSelector, catalogPath, baselinePath });
  } catch (error) {
    const finishedAt = new Date().toISOString();
    const message = error instanceof Error ? error.message : "扫描失败";
    const hadReady = Boolean(previousId) && previous.viewKind !== "failed";
    await writeSnapshotMeta({
      snapshotId,
      version,
      projectId: grant.projectId,
      environmentId: grant.environmentId,
      grantId: grant.id,
      startPath,
      source: "页面扫描",
      startedAt,
      finishedAt,
      status: "failed",
      gameCount: 0,
      integrityComplete: null,
    });
    await prisma.loginGrant.update({
      where: { id: grant.id },
      data: {
        preview: {
          ...(hadReady ? previous : { startPath, games: [], discovered: 0, counts: { open: 0, maintenance: 0, closed: 0, unknown: 0 }, notice: message }),
          ...preservedTeaching(grant.preview),
          viewKind: hadReady ? "failed-old" : "failed",
          failureNote: hadReady ? "本次预览失败，以下为旧快照" : "扫描失败",
          failureAt: finishedAt,
        } as Prisma.InputJsonValue,
      },
    });
    throw new ApiError(400, message);
  }
  const counts = countCards(read.cards);
  const catalog = "catalog" in read && read.catalog ? read.catalog : null;
  const integrity = catalog ? catalogIntegrity(catalog) : null;
  const finishedAt = new Date().toISOString();
  await writeSnapshotMeta({
    snapshotId,
    version,
    projectId: grant.projectId,
    environmentId: grant.environmentId,
    grantId: grant.id,
    startPath,
    source: "页面扫描",
    startedAt,
    finishedAt,
    status: "ready",
    gameCount: catalog ? catalog.games.length : read.cards.length,
    integrityComplete: integrity ? integrity.complete : null,
  });
  const preview = {
    source: SOURCE,
    snapshotId,
    version,
    startedAt,
    finishedAt,
    snapshotSource: "页面扫描",
    viewKind: "current",
    failureNote: "",
    failureAt: "",
    projectId: grant.projectId,
    environmentId: grant.environmentId,
    grantId: grant.id,
    startPath,
    needsHuman: read.needsHuman,
    notice: read.notice,
    discovered: read.cards.length,
    counts,
    diagnostics: read.diagnostics,
    ruleVersion: criteria?.version ?? 0,
    ruleLabel: criteria?.label ?? "未经验证",
    catalogSource: "页面渲染",
    observations: read.observations,
    scannedAt: new Date().toISOString(),
    ruleConfirmed: Boolean(criteria),
    games: read.cards.slice(0, GAME_CHECK_LIMITS.maxRecorded).map((card) => ({
      name: card.name,
      gameKey: card.gameKey,
      vendor: card.vendor,
      statusText: card.statusText,
      catalogStatus: card.catalogStatus,
      foundVia: card.foundVia || "页面卡片",
      recognition: card.recognition || "",
      source: SOURCE,
      discoveredAt: new Date().toISOString(),
    })),
    unclassified: read.unclassified.slice(0, GAME_CHECK_LIMITS.maxRecorded).map((card) => ({
      name: card.name,
      gameKey: card.gameKey,
      vendor: card.vendor,
      href: card.href,
      kind: card.kind,
      recognition: card.recognition || "",
      context: card.context || "",
    })),
    recognitionRule: RECOGNITION_RULE,
    pendingCorrections: correctionsFrom(grant.preview),
    grant: presentGrant(grant),
    integrity,
    shelves: catalog ? shelfScanRows(catalog.categories) : [],
  };
  const discovery = discoveryPages(preview.games, preview.observations, preview.unclassified, [], correctionsFrom(grant.preview), catalogTotalsFrom(preview));
  await prisma.loginGrant.update({ where: { id: grant.id }, data: { preview: { ...preview, ...preservedTeaching(grant.preview) } as unknown as Prisma.InputJsonValue } });
  return { ...preview, discovery };
}

export async function queryGameDiscovery(user: AppUser, input: unknown) {
  const body = input && typeof input === "object" ? input as { action?: string; grantId?: string; taskId?: string } : {};
  if (body.action === "confirm-unknown") return confirmUnknownGame(user, input);
  if (body.action === "correct-card") return correctCatalogCard(user, input);
  const parsed = parseDiscoveryCommand(input);
  if ("error" in parsed) throw new ApiError(400, parsed.error);
  if (parsed.command.section === "results") return queryCheckResults(user, body.taskId || "", parsed.command);
  const stored = body.taskId ? await taskDiscovery(user, body.taskId) : await grantDiscovery(user, body.grantId || "");
  const view = presentDiscovery({ games: stored.games, requests: stored.requests, unclassified: stored.unclassified, confirmedKeys: stored.confirmedKeys, catalogTotals: stored.catalogTotals, command: parsed.command });
  if (parsed.command.scope === "selected" && view.items.length === 0) throw new ApiError(400, "没有匹配的选中行");
  if (parsed.command.format) return { format: parsed.command.format, count: view.items.length, text: view.text, summary: view.summary };
  return { summary: view.summary, total: view.total, page: parsed.command.page, pageSize: parsed.command.pageSize, items: view.items, meta: stored.meta, ...("vendors" in view ? { vendors: view.vendors } : {}) };
}

export async function confirmUnknownGame(user: AppUser, input: unknown) {
  const grant = await usableGrant(user, grantIdFrom(input));
  const gameKey = input && typeof input === "object" && "gameKey" in input ? String((input as { gameKey?: string }).gameKey || "").slice(0, 80) : "";
  const game = previewGames(grant.preview).find((item) => item.gameKey === gameKey);
  if (!game) throw new ApiError(404, "游戏不在这次目录里");
  if (game.catalogStatus !== "UNKNOWN") throw new ApiError(400, "只有状态未知的游戏可以人工确认。已开启、维护中和关闭保持原状态。");
  const confirmedUnknownKeys = [...new Set([...confirmedKeysFrom(grant.preview), gameKey])].slice(0, 20);
  const previous = grant.preview && typeof grant.preview === "object" ? grant.preview : {};
  await prisma.loginGrant.update({
    where: { id: grant.id },
    data: { preview: { ...previous, confirmedUnknownKeys } as Prisma.InputJsonValue },
  });
  return { confirmedUnknownKeys };
}

export async function correctCatalogCard(user: AppUser, input: unknown) {
  const grant = await usableGrant(user, grantIdFrom(input));
  const body = input && typeof input === "object" ? input as { gameKey?: string; name?: string; action?: string } : {};
  const gameKey = String(body.gameKey || "").slice(0, 80);
  const name = String(body.name || "").slice(0, 80);
  const action = body.action === "payment" || body.action === "unclassified" ? body.action : "remove";
  const games = previewGames(grant.preview);
  const game = games.find((item) => item.gameKey === gameKey && (!name || item.name === name));
  if (!game) throw new ApiError(404, "这张卡片不在这次游戏表里");
  const key = `${game.gameKey}|${game.name}`;
  const previous = grant.preview && typeof grant.preview === "object" ? grant.preview as Record<string, unknown> : {};
  const pendingCorrections = [...correctionsFrom(previous).filter((item) => item.key !== key), { key, action, name: game.name, gameKey: game.gameKey }].slice(0, 40);
  await prisma.loginGrant.update({
    where: { id: grant.id },
    data: { preview: { ...previous, pendingCorrections } as Prisma.InputJsonValue },
  });
  return { pendingCorrections, notice: "已从游戏表移出。确认规则前，这条纠正不会写入规则。" };
}

export async function startGameTeaching(user: AppUser, input: unknown) {
  const grant = await usableGrant(user, grantIdFrom(input));
  const live = await requireLive(grant.id);
  const started = await beginTeaching({ grantId: grant.id, page: live.page, origin: live.origin });
  const previous = grant.preview && typeof grant.preview === "object" ? grant.preview as Record<string, unknown> : {};
  await prisma.loginGrant.update({
    where: { id: grant.id },
    data: { preview: { ...previous, teaching: { status: "observing", startedAt: started.startedAt } } as Prisma.InputJsonValue },
  });
  return { status: "observing" as const, startedAt: started.startedAt, notice: "正在观察。请在授权浏览器里手动点击一个已确认的游戏入口。支付方式、广告和未分类卡片不会自动点击。" };
}

export async function finishGameTeaching(user: AppUser, input: unknown) {
  const grant = await usableGrant(user, grantIdFrom(input));
  const live = await requireLive(grant.id);
  const read = await finishTeaching({ grantId: grant.id, page: live.page });
  if (read.status !== "finished") throw new ApiError(400, read.notice);
  const previous = grant.preview && typeof grant.preview === "object" ? grant.preview as Record<string, unknown> : {};
  const observations = mergeTeachingObservations(previous.observations, read.network);
  const startedAt = read.startedAt || new Date().toISOString();
  const launch = assessLaunchTeaching({
    before: read.before,
    after: read.after,
    clicks: read.clicks,
    hasContainer: read.after.nodes.some((node) => (node.tag === "canvas" || node.tag === "iframe") && node.width >= 160 && node.height >= 120),
    observedAt: new Date().toISOString(),
  });
  if (launch.kind === "draft" && launch.candidate) {
    const record = await storeTeachingRecord({ user, grant, startedAt, previous, observations, read, candidate: launch.candidate, reason: launch.notice, outcome: "draft" });
    return { status: "draft" as const, notice: launch.notice, candidate: launch.candidate, network: read.network, errors: read.errors, before: { path: read.before.path, title: read.before.title }, after: { path: read.after.path, title: read.after.title }, record };
  }
  if (launch.kind === "failed") {
    const record = await storeTeachingRecord({ user, grant, startedAt, previous, observations, read, candidate: null, reason: launch.notice, outcome: "no-draft" });
    return { status: "review" as const, notice: launch.notice, candidate: null, network: read.network, errors: read.errors, record };
  }
  if (!read.click) {
    const notice = `示教期间没有记录到手动点击，所以没有生成规则草稿。${launch.notice}`;
    const record = await storeTeachingRecord({ user, grant, startedAt, previous, observations, read, candidate: null, reason: notice, outcome: "no-draft" });
    return { status: "review" as const, notice, candidate: null, network: read.network, errors: read.errors, record };
  }
  const judged = classifySurfaceCard({ name: read.click.name, gameKey: read.click.gameKey, vendor: read.click.vendor, statusText: "", href: read.click.href, context: read.click.context });
  if (judged.kind !== "game") {
    const notice = `${launch.notice} 目录卡片识别：${judged.evidence}`;
    const record = await storeTeachingRecord({ user, grant, startedAt, previous, observations, read, candidate: null, reason: notice, outcome: "no-draft" });
    return { status: "needs-confirm" as const, notice, candidate: null, network: read.network, errors: read.errors, record };
  }
  const candidate = buildSampleCandidate({
    vendor: read.click.vendor,
    sampleName: read.click.name,
    sampleKey: read.click.gameKey,
    before: read.before,
    after: read.after,
    observedAt: new Date().toISOString(),
    locator: read.click.gameKey ? `[data-game-id="${read.click.gameKey.replace(/"/g, "")}"]` : "",
    matchCount: read.click.matchCount,
    clickEvidence: `已尝试。手动点击了「${read.click.name}」。${judged.evidence}`,
  });
  const reason = candidate.reliable ? "已生成规则草稿，确认并保存后才会生效。" : candidate.notice;
  const record = await storeTeachingRecord({ user, grant, startedAt, previous, observations, read, candidate, reason, outcome: candidate.reliable ? "draft" : "no-draft" });
  return { status: candidate.reliable ? "draft" as const : "review" as const, notice: reason, candidate, network: read.network, errors: read.errors, before: { path: read.before.path, title: read.before.title }, after: { path: read.after.path, title: read.after.title }, record };
}

export async function recordTeachingState(user: AppUser, input: unknown) {
  const grant = await usableGrant(user, grantIdFrom(input));
  if (teachingStatus(grant.id).status !== "observing") throw new ApiError(400, "请先开始示教，再记录当前状态。");
  const live = await requireLive(grant.id);
  const note = input && typeof input === "object" && "note" in input ? (input as { note?: unknown }).note : "";
  const saved = await captureTeachSnapshot({ grantId: grant.id, page: live.page, note });
  const balanceNote = saved.balance.length
    ? `非游戏页余额字段：${saved.balance.map((item) => `${item.method} ${item.path} ${item.balanceFields.join("、")}`).join("；")}。`
    : saved.headerShowsBalanceLabel
      ? "顶栏有余额字样，这次还没有对应到接口字段。"
      : "";
  const historyNote = saved.history || saved.columns.length ? `注单页请求 ${saved.history} 条，列 ${saved.columns.join("、") || "无"}。` : "";
  return {
    folder: saved.folder,
    notice: `已记录当前状态，保存在 data/teach-snapshots/${saved.folder}。${historyNote}${balanceNote}`,
  };
}

function catalogTotalsFrom(value: Record<string, unknown>): CatalogTotals | null {
  const nested = value.counts && typeof value.counts === "object" ? value.counts as Record<string, unknown> : null;
  const discovered = Number(value.discovered ?? nested?.total ?? 0);
  if (!Number.isFinite(discovered) || discovered <= 0) return null;
  return {
    discovered,
    open: Number(nested?.open ?? value.open ?? 0),
    maintenance: Number(nested?.maintenance ?? value.maintenance ?? 0),
    closed: Number(nested?.closed ?? value.closed ?? 0),
    unknown: Number(nested?.unknown ?? value.unknown ?? 0),
  };
}

const snapshotRowCache = new Map<string, Array<{ name: string; gameKey: string; vendor: string; statusText: string; catalogStatus: string; foundVia: string; recognition: string; discoveredAt: string }>>();
const snapshotShelfCache = new Map<string, ShelfScanRow[]>();

async function snapshotGameRows(preview: Record<string, unknown>) {
  const snapshotId = String(preview.snapshotId || "");
  const environmentId = String(preview.environmentId || "");
  if (!snapshotId || !environmentId) return null;
  const cacheKey = `${environmentId}/${snapshotId}`;
  const rowKey = `${cacheKey}/vendor-name`;
  const cached = snapshotRowCache.get(rowKey);
  if (cached) return cached;
  try {
    const file = await loadGameCatalog(catalogSnapshotFile(environmentId, snapshotId));
    if (!file) return null;
    snapshotShelfCache.set(cacheKey, shelfScanRows(file.categories || []));
    if (file.games.length === 0) return null;
    const providerNames = new Map((file.providers || []).map((item) => [item.providerCode, item.providerName]));
    const rows = file.games.map((game) => {
      const status = listedCatalogStatus(game);
      return {
        name: game.name,
        gameKey: game.gameId,
        vendor: game.providerCode,
        vendorName: providerNames.get(game.providerCode) || "",
        statusText: status.statusText,
        catalogStatus: status.catalogStatus,
        foundVia: "接口清单",
        recognition: "",
        discoveredAt: game.firstSeenAt || "",
      };
    });
    snapshotRowCache.set(rowKey, rows);
    return rows;
  } catch {
    return null;
  }
}

async function snapshotShelves(preview: Record<string, unknown>): Promise<ShelfScanRow[]> {
  const snapshotId = String(preview.snapshotId || "");
  const environmentId = String(preview.environmentId || "");
  if (!snapshotId || !environmentId) return [];
  const cacheKey = `${environmentId}/${snapshotId}`;
  const cached = snapshotShelfCache.get(cacheKey);
  if (cached) return cached;
  try {
    const file = await loadGameCatalog(catalogSnapshotFile(environmentId, snapshotId));
    const shelves = shelfScanRows(file?.categories || []);
    snapshotShelfCache.set(cacheKey, shelves);
    return shelves;
  } catch {
    return [];
  }
}

function discoveryPages(games: unknown, requests: unknown, unclassified: unknown, confirmedKeys: string[], corrections: PendingCorrection[] = [], catalogTotals: CatalogTotals | null = null) {
  const separated = applyCorrections(games, unclassified, corrections);
  const gamesCommand = parseDiscoveryCommand({ section: "games", page: 1, pageSize: 10 });
  const requestsCommand = parseDiscoveryCommand({ section: "requests", page: 1, pageSize: 10 });
  const otherCommand = parseDiscoveryCommand({ section: "unclassified", page: 1, pageSize: 10 });
  if ("error" in gamesCommand || "error" in requestsCommand || "error" in otherCommand) return null;
  const gameView = presentDiscovery({ games: separated.games, requests, unclassified: separated.unclassified, confirmedKeys, catalogTotals, command: gamesCommand.command });
  const requestView = presentDiscovery({ games: separated.games, requests, unclassified: separated.unclassified, confirmedKeys, catalogTotals, command: requestsCommand.command });
  const otherView = presentDiscovery({ games: separated.games, requests, unclassified: separated.unclassified, confirmedKeys, catalogTotals, command: otherCommand.command });
  const gameTotal = catalogTotals && gameView.total < catalogTotals.discovered ? catalogTotals.discovered : gameView.total;
  return { summary: { ...gameView.summary, unclassified: otherView.total }, games: { total: gameTotal, items: gameView.items }, requests: { total: requestView.total, items: requestView.items }, unclassified: { total: otherView.total, items: otherView.items }, vendors: "vendors" in gameView ? gameView.vendors : [] };
}

async function queryCheckResults(user: AppUser, taskId: string, command: Parameters<typeof presentCheckResults>[1]) {
  if (!taskId) throw new ApiError(400, "请指定检查任务");
  const task = await prisma.gameCheckTask.findFirst({
    where: { id: taskId, project: accessibleProjectWhere(user) },
    include: { items: { orderBy: { createdAt: "asc" } } },
  });
  if (!task) throw new ApiError(404, "游戏检查不存在");
  const scope = checkResultScope(task.catalog, await catalogCandidates(task));
  const categories = await categoryByGame(task);
  const merged = mergeCandidateResults(scope.rows, task.items.map((item) => ({ ...item, discoveredAt: item.discoveredAt.toISOString() }))).map((item) => {
    if (!item || typeof item !== "object") return item;
    const row = item as { gameKey?: unknown };
    return { ...row, category: categories.get(String(row.gameKey || "")) || "" };
  });
  const view = presentCheckResults(merged, command);
  if (command.scope === "selected" && view.items.length === 0) throw new ApiError(400, "没有匹配的选中行");
  if (command.format) return { format: command.format, count: view.items.length, text: view.text };
  return { total: view.total, page: command.page, pageSize: command.pageSize, items: view.items, gameKeys: view.gameKeys, vendors: view.vendors, ruleLabel: command && task.ruleVersion ? `判据 v${task.ruleVersion}` : "未经验证" };
}

async function grantDiscovery(user: AppUser, grantId: string) {
  const grant = await usableGrant(user, grantId);
  const preview = grant.preview && typeof grant.preview === "object" ? grant.preview as Record<string, unknown> : {};
  const corrections = correctionsFrom(preview);
  const saved = await snapshotGameRows(preview);
  const separated = applyCorrections(saved || preview.games, preview.unclassified, corrections);
  return {
    games: separated.games,
    requests: preview.observations,
    unclassified: separated.unclassified,
    confirmedKeys: confirmedKeysFrom(preview),
    catalogTotals: saved?.length ? totalsFromRows(separated.games as Array<{ catalogStatus?: string }>) : catalogTotalsFrom(preview),
    meta: {
      catalogSource: String(preview.catalogSource || "页面渲染"),
      ruleLabel: String(preview.ruleLabel || "未经验证"),
      ruleConfirmed: Boolean(preview.ruleConfirmed),
      recognitionLabel: RECOGNITION_RULE.label,
      recognitionConfirmed: RECOGNITION_RULE.confirmed,
      scannedAt: String(preview.scannedAt || ""),
      startPath: String(preview.startPath || ""),
      notice: String(preview.notice || ""),
    },
  };
}

async function taskDiscovery(user: AppUser, taskId: string) {
  const task = await prisma.gameCheckTask.findFirst({
    where: { id: taskId, project: accessibleProjectWhere(user) },
    include: { items: true, environment: { select: { name: true } }, grant: { select: { id: true } } },
  });
  if (!task) throw new ApiError(404, "游戏检查不存在");
  const catalog = task.catalog && typeof task.catalog === "object" ? task.catalog as Record<string, unknown> : {};
  const itemRows = task.items.map((item) => ({
    name: item.name,
    gameKey: item.gameKey,
    vendor: item.vendor,
    statusText: item.statusText,
    catalogStatus: item.catalogStatus,
    source: item.source,
    checkStatus: item.checkStatus,
    skipReason: item.skipReason,
    checkedAt: item.updatedAt.toISOString(),
    discoveredAt: item.discoveredAt.toISOString(),
  }));
  return {
    games: mergeCandidateResults(await catalogCandidates(task), itemRows),
    requests: catalog.observations,
    unclassified: catalog.unclassified,
    confirmedKeys: confirmedKeysFrom(catalog),
    catalogTotals: catalogTotalsFrom(catalog),
    meta: {
      catalogSource: String(catalog.source || "页面渲染"),
      ruleLabel: String(catalog.ruleLabel || (task.ruleVersion ? `已确认判据 v${task.ruleVersion}` : "未经验证")),
      ruleConfirmed: catalog.ruleConfirmed === true || task.ruleVersion > 0,
      scannedAt: task.startedAt?.toISOString() || task.createdAt.toISOString(),
      startPath: task.startPath,
      notice: String(catalog.notice || ""),
      environmentName: task.environment.name,
    },
  };
}

function candidateSnapshot(value: unknown) {
  if (!value || typeof value !== "object") return [];
  const record = value as { candidates?: unknown; games?: unknown };
  const source = Array.isArray(record.candidates) && record.candidates.length > 0 ? record.candidates : Array.isArray(record.games) ? record.games : [];
  return source.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as { name?: string; gameKey?: string; vendor?: string; catalogStatus?: string; statusText?: string };
    const name = String(row.name || "").slice(0, 80);
    const gameKey = String(row.gameKey || "").slice(0, 80);
    if (!name && !gameKey) return [];
    return [{ name, gameKey, vendor: String(row.vendor || "").slice(0, 80), catalogStatus: String(row.catalogStatus || "UNKNOWN").slice(0, 20), statusText: String(row.statusText || "").slice(0, 40) }];
  }).slice(0, 100);
}

function totalsFromRows(rows: Array<{ catalogStatus?: string }>): CatalogTotals {
  const totals = { discovered: rows.length, open: 0, maintenance: 0, closed: 0, unknown: 0 };
  for (const row of rows) {
    if (row.catalogStatus === "OPEN") totals.open += 1;
    else if (row.catalogStatus === "MAINTENANCE") totals.maintenance += 1;
    else if (row.catalogStatus === "CLOSED") totals.closed += 1;
    else totals.unknown += 1;
  }
  return totals;
}

async function publicStoredPreview(value: unknown) {
  if (!value || typeof value !== "object") return null;
  const preview = value as Record<string, unknown>;
  if (!preview.startPath && preview.viewKind !== "scanning") return null;
  const scanning = preview.viewKind === "scanning";
  const rows = scanning ? null : await snapshotGameRows(preview);
  const shelves = scanning ? [] : await snapshotShelves(preview);
  const totals = rows?.length ? totalsFromRows(rows) : catalogTotalsFrom(preview);
  const discovery = scanning ? null : discoveryPages(rows || preview.games, preview.observations, preview.unclassified, confirmedKeysFrom(preview), correctionsFrom(preview), totals);
  return {
    startPath: String(preview.startPath || ""),
    needsHuman: scanning ? false : Boolean(preview.needsHuman),
    notice: scanning ? "" : String(preview.notice || ""),
    discovered: scanning ? 0 : totals?.discovered || Number(preview.discovered || 0),
    counts: scanning ? { open: 0, maintenance: 0, closed: 0, unknown: 0, total: 0 } : totals ? { open: totals.open, maintenance: totals.maintenance, closed: totals.closed, unknown: totals.unknown, total: totals.discovered } : preview.counts,
    diagnostics: scanning ? null : preview.diagnostics,
    ruleLabel: String(preview.ruleLabel || "未经验证"),
    ruleConfirmed: Boolean(preview.ruleConfirmed),
    scannedAt: scanning ? String(preview.scanningStartedAt || "") : String(preview.scannedAt || preview.finishedAt || ""),
    catalogSource: String(preview.catalogSource || "页面渲染"),
    games: scanning || !Array.isArray(preview.games) ? [] : preview.games,
    integrity: !scanning && preview.integrity && typeof preview.integrity === "object" ? preview.integrity : null,
    shelves,
    discovery,
    snapshotId: String(scanning ? preview.scanningSnapshotId || "" : preview.snapshotId || ""),
    version: Number(scanning ? preview.scanningVersion || 0 : preview.version || 0),
    startedAt: String(scanning ? preview.scanningStartedAt || "" : preview.startedAt || ""),
    finishedAt: scanning ? "" : String(preview.finishedAt || preview.scannedAt || ""),
    snapshotSource: String(preview.snapshotSource || ""),
    viewKind: String(preview.viewKind || ""),
    failureNote: String(preview.failureNote || ""),
    failureAt: String(preview.failureAt || ""),
    grantId: String(preview.grantId || ""),
  };
}

async function catalogCandidates(task: { catalog: unknown; grantId: string }) {
  const catalog = task.catalog && typeof task.catalog === "object" ? task.catalog as { candidates?: unknown } : {};
  if (Array.isArray(catalog.candidates) && catalog.candidates.length > 0) return catalog.candidates;
  const grant = await prisma.loginGrant.findUnique({ where: { id: task.grantId }, select: { preview: true } });
  const preview = grant?.preview && typeof grant.preview === "object" ? grant.preview as { games?: unknown } : {};
  return Array.isArray(preview.games) ? preview.games : [];
}

async function categoryByGame(task: { environmentId: string; catalog: unknown; grantId: string }) {
  const labels = new Map<string, string>();
  let snapshotId = snapshotIdFrom(task.catalog);
  if (!snapshotId) {
    const grant = await prisma.loginGrant.findUnique({ where: { id: task.grantId }, select: { preview: true } });
    snapshotId = snapshotIdFrom(grant?.preview);
  }
  if (!snapshotId) return labels;
  let file = null;
  try {
    file = await loadGameCatalog(catalogSnapshotFile(task.environmentId, snapshotId));
  } catch {
    return labels;
  }
  if (!file) return labels;
  const menu = new Map<string, string>();
  for (const item of file.menu || []) {
    const target = categoryTargetFromPath(item.path);
    if (target?.kind === "category" && item.name) menu.set(target.slug, item.name);
  }
  for (const game of file.games) labels.set(game.gameId, gameCategoryLabel(game.foundInCategories || [], menu));
  return labels;
}

function confirmedKeysFrom(value: unknown) {
  if (!value || typeof value !== "object" || !("confirmedUnknownKeys" in value)) return [];
  const list = (value as { confirmedUnknownKeys?: unknown }).confirmedUnknownKeys;
  if (!Array.isArray(list)) return [];
  return list.map((item) => String(item).slice(0, 80)).filter(Boolean).slice(0, 20);
}

type PendingCorrection = { key: string; action: string; name: string; gameKey: string };

function correctionsFrom(value: unknown): PendingCorrection[] {
  if (!value || typeof value !== "object" || !("pendingCorrections" in value)) return [];
  const list = (value as { pendingCorrections?: unknown }).pendingCorrections;
  if (!Array.isArray(list)) return [];
  return list.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as { key?: string; action?: string; name?: string; gameKey?: string };
    const key = String(row.key || "").slice(0, 160);
    if (!key) return [];
    return [{ key, action: String(row.action || "remove").slice(0, 40), name: String(row.name || "").slice(0, 80), gameKey: String(row.gameKey || "").slice(0, 80) }];
  }).slice(0, 40);
}

function applyCorrections(games: unknown, unclassified: unknown, corrections: PendingCorrection[]) {
  const removed = new Set(corrections.map((item) => item.key));
  const gameList = Array.isArray(games) ? games : [];
  const kept = gameList.filter((item) => {
    if (!item || typeof item !== "object") return false;
    const row = item as { gameKey?: string; name?: string };
    return !removed.has(`${row.gameKey || ""}|${row.name || ""}`);
  });
  const moved = gameList.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as { gameKey?: string; name?: string };
    if (!removed.has(`${row.gameKey || ""}|${row.name || ""}`)) return [];
    return [{ ...row, kind: "unclassified", recognition: "人工移出游戏表。确认规则前不会写入规则。" }];
  });
  return { games: kept, unclassified: [...(Array.isArray(unclassified) ? unclassified : []), ...moved] };
}

async function storeTeachingRecord(input: {
  user: AppUser;
  grant: { id: string; projectId: string; environmentId: string; preview: unknown };
  startedAt: string;
  previous: Record<string, unknown>;
  observations: unknown;
  read: { before: { path: string; title: string; textSample: string; nodes: Array<{ tag: string; text: string; width: number; height: number; marker: string }> }; after: { path: string; title: string; textSample: string; nodes: Array<{ tag: string; text: string; width: number; height: number; marker: string }> }; clicks: Array<{ name: string; gameKey: string; vendor: string; href: string }>; network: Array<{ method?: string; path?: string; status?: number }>; errors: string[] };
  candidate: SampleCandidate | null;
  reason: string;
  outcome: string;
}) {
  const collected = teachingCollection({ before: input.read.before, after: input.read.after, clicks: input.read.clicks, requests: input.read.network, errors: input.read.errors, candidate: input.candidate });
  const match = input.candidate ? { ...matchCandidate({ candidate: input.candidate, current: input.read.after, games: previewGames(input.previous) }), locator: input.candidate.locator, matchCount: input.candidate.matchCount } : null;
  const created = await prisma.gameTeachingRecord.create({
    data: {
      projectId: input.grant.projectId,
      environmentId: input.grant.environmentId,
      grantId: input.grant.id,
      userId: input.user.id,
      startedAt: new Date(input.startedAt),
      finishedAt: new Date(),
      outcome: input.outcome,
      reason: input.reason.slice(0, 400),
      clickCount: collected.clickCount,
      pageChangeCount: collected.pageChangeCount,
      requestCount: collected.requestCount,
      hasContainer: collected.hasContainer,
      hasLoadSignal: collected.hasLoadSignal,
      hasSuccess: collected.hasSuccess,
      hasFailure: collected.hasFailure,
      summary: collected.summary as Prisma.InputJsonValue,
      candidate: input.candidate ? input.candidate as unknown as Prisma.InputJsonValue : undefined,
      match: match ? match as unknown as Prisma.InputJsonValue : undefined,
    },
    include: { user: { select: { name: true } } },
  });
  await prisma.loginGrant.update({
    where: { id: input.grant.id },
    data: { preview: { ...input.previous, observations: input.observations, teaching: { status: "finished", startedAt: input.startedAt }, candidate: input.candidate, matchReady: false, match } as Prisma.InputJsonValue },
  });
  return presentTeachingRecord(created);
}

export async function listTeachingState(user: AppUser, projectId: string, environmentId: string) {
  if (!projectId || !environmentId) throw new ApiError(400, "请选择项目和环境");
  await requireProjectRole(user, projectId, "MEMBER");
  const [records, rule, grants] = await Promise.all([
    prisma.gameTeachingRecord.findMany({
      where: { projectId, environmentId },
      orderBy: { finishedAt: "desc" },
      take: 30,
      include: { user: { select: { name: true } } },
    }),
    prisma.gameParserRule.findFirst({
      where: { projectId, environmentId, status: "ACTIVE", basis: "OBSERVED" },
      orderBy: { version: "desc" },
      include: { createdBy: { select: { name: true } } },
    }),
    prisma.loginGrant.findMany({ where: { projectId, environmentId, status: "AUTHORIZED" }, select: { id: true, status: true, expiresAt: true }, take: 10 }),
  ]);
  const criteria = rule?.criteria && typeof rule.criteria === "object" ? rule.criteria as { requireCanvas?: boolean; requireTitle?: boolean; requireRoute?: boolean; requireContainer?: boolean; sampleName?: string } : null;
  const views = records.map(presentTeachingRecord);
  const described = describeTeachingPhase({
    observing: (await Promise.all(grants.map((item) => liveTeaching(item)))).some(Boolean),
    records: views.map((item) => ({ reason: item.reason, discardedAt: item.discardedAt, reliable: item.reliable })),
    rule: rule ? { requireCanvas: Boolean(criteria?.requireCanvas), requireTitle: Boolean(criteria?.requireTitle), requireRoute: Boolean(criteria?.requireRoute), requireContainer: Boolean(criteria?.requireContainer || criteria?.requireCanvas) } : null,
  });
  return {
    ...described,
    blocker: ruleGapMessage(described),
    records: views,
    rule: rule ? {
      id: rule.id,
      version: rule.version,
      label: `已加载规则 v${rule.version}`,
      vendor: rule.vendorScope,
      gameType: rule.gameType,
      sampleName: String(criteria?.sampleName || ""),
      successText: String((rule.criteria as { successText?: string } | null)?.successText || ""),
      failureText: String((rule.criteria as { failureText?: string } | null)?.failureText || ""),
      humanText: String((rule.criteria as { humanText?: string } | null)?.humanText || ""),
      startPath: String((rule.criteria as { startPath?: string } | null)?.startPath || ""),
      targetText: String((rule.criteria as { targetText?: string } | null)?.targetText || ""),
      timeoutMs: String((rule.criteria as { timeoutMs?: string } | null)?.timeoutMs || ""),
      locator: String((rule.criteria as { locator?: string } | null)?.locator || ""),
      locatorSource: String((rule.criteria as { locatorSource?: string } | null)?.locatorSource || ""),
      requireCanvas: Boolean(criteria?.requireCanvas),
      requireTitle: Boolean(criteria?.requireTitle),
      requireRoute: Boolean(criteria?.requireRoute),
      requireContainer: Boolean(criteria?.requireContainer || criteria?.requireCanvas),
      confirmedAt: rule.createdAt.toISOString(),
      confirmedBy: rule.createdBy.name,
    } : null,
  };
}

export async function discardTeachingRecord(user: AppUser, input: unknown) {
  const record = await teachingRecordFor(user, recordIdFrom(input));
  if (record.discardedAt) return { record: presentTeachingRecord(record), notice: "这份草稿已经放弃，示教记录仍保留。" };
  const saved = await prisma.gameTeachingRecord.update({ where: { id: record.id }, data: { discardedAt: new Date(), outcome: record.outcome === "draft" ? "discarded" : record.outcome }, include: { user: { select: { name: true } } } });
  return { record: presentTeachingRecord(saved), notice: "已放弃这份草稿。示教记录仍可查看，规则没有自动确认。" };
}

export async function deleteTeachingRecord(user: AppUser, input: unknown) {
  const record = await teachingRecordFor(user, recordIdFrom(input));
  await prisma.gameTeachingRecord.delete({ where: { id: record.id } });
  return { notice: "已删除这条示教记录。已确认的规则仍保留。" };
}

export async function editTeachingRecord(user: AppUser, input: unknown) {
  const record = await teachingRecordFor(user, recordIdFrom(input));
  if (record.discardedAt) throw new ApiError(400, "已放弃的草稿不能再编辑。可以改用另一次示教。");
  const body = input && typeof input === "object" ? input as Record<string, unknown> : {};
  const vendor = clipLine(body.vendor, 80);
  const gameType = clipLine(body.gameType, 40);
  const locator = clipLine(body.locator, 180);
  const note = clipBlock(body.note, 2000);
  const successText = clipBlock(body.successText, 4000);
  const failureText = clipBlock(body.failureText, 2000);
  const humanText = clipBlock(body.humanText, 2000);
  const startPath = clipLine(body.startPath, 180);
  const targetText = clipBlock(body.targetText, 1000);
  const timeoutMs = clipLine(body.timeoutMs, 12);
  const candidate = recordCandidate(record.candidate);
  const summary = record.summary && typeof record.summary === "object" ? { ...(record.summary as Record<string, unknown>) } : {};
  Object.assign(summary, { note, vendor, gameType, locator, successText, failureText, humanText, startPath, targetText, timeoutMs, locatorSource: locator ? "手工" : "" });
  const nextCandidate = candidate ? { ...candidate, vendor: vendor || candidate.vendor, gameType: gameType || candidate.gameType, locator, successText, failureText, humanText, beforePath: startPath || candidate.beforePath } : null;
  const saved = await prisma.gameTeachingRecord.update({
    where: { id: record.id },
    data: {
      summary: summary as Prisma.InputJsonValue,
      candidate: nextCandidate ? nextCandidate as unknown as Prisma.InputJsonValue : undefined,
    },
    include: { user: { select: { name: true } } },
  });
  return { record: presentTeachingRecord(saved), notice: "草稿已更新。还没有确认保存，不会用于批量检查。" };
}

export async function createManualDraft(user: AppUser, input: unknown) {
  const body = input && typeof input === "object" ? input as { projectId?: string; environmentId?: string } : {};
  const projectId = String(body.projectId || "");
  const environmentId = String(body.environmentId || "");
  if (!projectId || !environmentId) throw new ApiError(400, "请选择项目和环境");
  await requireProjectRole(user, projectId, "MEMBER");
  const environment = await prisma.environment.findFirst({ where: { id: environmentId, projectId } });
  if (!environment) throw new ApiError(404, "环境不存在");
  const existing = await prisma.gameTeachingRecord.findFirst({
    where: { projectId, environmentId, outcome: "manual", discardedAt: null },
    orderBy: { finishedAt: "desc" },
    include: { user: { select: { name: true } } },
  });
  if (existing) return { record: presentTeachingRecord(existing), notice: "已有一份手动草稿。没有示教观察到的游戏画面和标题时，不能确认保存。" };
  const grant = await prisma.loginGrant.findFirst({ where: { projectId, environmentId, userId: user.id }, orderBy: { createdAt: "desc" }, select: { id: true } });
  const reason = "手动草稿还没有示教观察到的游戏画面和标题，不能保存为通过规则。";
  const created = await prisma.gameTeachingRecord.create({
    data: {
      projectId,
      environmentId,
      grantId: grant?.id,
      userId: user.id,
      startedAt: new Date(),
      finishedAt: new Date(),
      outcome: "manual",
      reason,
      summary: { note: "", manual: true } as Prisma.InputJsonValue,
    },
    include: { user: { select: { name: true } } },
  });
  return { record: presentTeachingRecord(created), notice: reason };
}

async function teachingRecordFor(user: AppUser, recordId: string) {
  if (!recordId) throw new ApiError(400, "请选择一次示教记录");
  const record = await prisma.gameTeachingRecord.findUnique({ where: { id: recordId }, include: { user: { select: { name: true } } } });
  if (!record) throw new ApiError(404, "示教记录不存在");
  await requireProjectRole(user, record.projectId, "MEMBER");
  return record;
}

export async function generateTeachingDraft(user: AppUser, input: unknown) {
  const record = await teachingRecordFor(user, recordIdFrom(input));
  if (record.discardedAt) throw new ApiError(400, "这份示教记录已放弃，不能生成草稿。");
  const existing = recordCandidate(record.candidate);
  if (existing?.reliable) return { record: presentTeachingRecord(record), notice: existing.notice };
  const launch = launchFromRecord(record);
  if (launch.kind !== "draft" || !launch.candidate) throw new ApiError(400, launch.notice);
  const summary = record.summary && typeof record.summary === "object" ? { ...(record.summary as Record<string, unknown>) } : {};
  if (!summary.originalReason) summary.originalReason = record.reason;
  summary.requests = publicLaunchRequests(Array.isArray(summary.requests) ? summary.requests as Array<{ method?: string; path?: string; status?: number }> : []);
  const saved = await prisma.gameTeachingRecord.update({
    where: { id: record.id },
    data: {
      outcome: "draft",
      reason: launch.notice.slice(0, 400),
      candidate: launch.candidate as unknown as Prisma.InputJsonValue,
      summary: summary as Prisma.InputJsonValue,
    },
    include: { user: { select: { name: true } } },
  });
  return { record: presentTeachingRecord(saved), notice: launch.notice };
}

async function confirmStoredRecord(user: AppUser, recordId: string) {
  const record = await teachingRecordFor(user, recordId);
  if (record.discardedAt) throw new ApiError(400, "这份草稿已放弃，不能保存。");
  let candidate = recordCandidate(record.candidate);
  if (!candidate?.reliable) {
    const launch = launchFromRecord(record);
    if (launch.kind !== "draft" || !launch.candidate) throw new ApiError(400, launch.notice);
    candidate = launch.candidate;
  }
  const summary = record.summary && typeof record.summary === "object" ? record.summary as { successText?: string; failureText?: string; humanText?: string; timeoutMs?: string; startPath?: string; originalReason?: string; requests?: unknown } : {};
  candidate = {
    ...candidate,
    successText: summary.successText || candidate.successText || "",
    failureText: summary.failureText || candidate.failureText || "",
    humanText: summary.humanText || candidate.humanText || "",
    timeoutMs: summary.timeoutMs || candidate.timeoutMs || "",
    beforePath: summary.startPath || candidate.beforePath,
  };
  const saved = await saveObservedRule(user, { projectId: record.projectId, environmentId: record.environmentId, candidate, corrections: [] });
  return { ...saved, recordId: record.id, phase: "confirmed" as const, notice: "规则已确认" };
}

function launchFromRecord(record: { reason: string; hasContainer: boolean; hasLoadSignal: boolean; summary: unknown }) {
  const summary = record.summary && typeof record.summary === "object" ? record.summary as { before?: { path?: string; title?: string }; after?: { path?: string; title?: string }; clicks?: Array<{ name?: string; gameKey?: string; vendor?: string; path?: string }> } : {};
  const failed = record.reason.includes("游戏打开失败");
  return assessLaunchTeaching({
    before: { path: summary.before?.path || "", title: summary.before?.title },
    after: { path: summary.after?.path || "", title: summary.after?.title, textSample: failed ? "游戏打开失败" : "" },
    clicks: summary.clicks,
    hasContainer: record.hasContainer,
    hasLoadSignal: failed ? false : record.hasLoadSignal,
  });
}

function mergeTeachingObservations(existing: unknown, extra: unknown) {
  const base = Array.isArray(existing) ? existing : [];
  const next = Array.isArray(extra) ? extra : [];
  return [...base, ...next].slice(0, GAME_CHECK_LIMITS.maxRecorded);
}

export async function observeGameSample(user: AppUser, input: unknown) {
  const grant = await usableGrant(user, grantIdFrom(input));
  const startPath = cleanStartPath(input);
  const gameKey = input && typeof input === "object" && "gameKey" in input ? String((input as { gameKey?: string }).gameKey || "") : "";
  const game = previewGames(grant.preview).find((item) => item.gameKey === gameKey && item.catalogStatus === "OPEN");
  if (!game) throw new ApiError(400, "请选择目录中状态为已开启的游戏作为样本");
  const live = await requireLive(grant.id);
  let read: Awaited<ReturnType<typeof observeSampleGame>>;
  try {
    read = await observeSampleGame({
      page: live.page,
      origin: live.origin,
      startPath,
      cardSelector: BUILTIN_PARSER.cardSelector,
      card: { ...game, href: "", statusText: "已开启", catalogStatus: "OPEN" },
    });
  } catch (error) {
    throw new ApiError(400, error instanceof Error ? error.message : "样本游戏没有打开");
  }
  const candidate = buildSampleCandidate({
    vendor: game.vendor,
    sampleName: game.name,
    sampleKey: game.gameKey,
    before: read.before,
    after: read.after,
    observedAt: new Date().toISOString(),
  });
  const previous = grant.preview && typeof grant.preview === "object" ? grant.preview : {};
  await prisma.loginGrant.update({
    where: { id: grant.id },
    data: { preview: { ...previous, candidate, matchReady: false } as Prisma.InputJsonValue },
  });
  return {
    candidate,
    network: read.network,
    note: "默认的 [data-game-card] 和 [data-game-ready='ok'] 未经验证，不会用来判定通过。",
  };
}

export async function previewCriterionMatch(user: AppUser, input: unknown) {
  const grant = await usableGrant(user, grantIdFrom(input));
  const candidate = previewCandidate(grant.preview);
  if (!candidate) throw new ApiError(400, "请先观察一个已开启游戏");
  const live = await requireLive(grant.id);
  const current = await readPageSnapshot(live.page);
  const match = matchCandidate({ candidate, current, games: previewGames(grant.preview) });
  const previous = grant.preview && typeof grant.preview === "object" ? grant.preview : {};
  await prisma.loginGrant.update({
    where: { id: grant.id },
    data: { preview: { ...previous, candidate, matchReady: match.signalsFound, match } as Prisma.InputJsonValue },
  });
  return match;
}

export async function confirmGameCriterion(user: AppUser, input: unknown) {
  const confirmed = input && typeof input === "object" && (input as { confirm?: boolean }).confirm === true;
  if (!confirmed) throw new ApiError(400, "需要明确确认后才能保存判据");
  const recordId = recordIdFrom(input);
  if (recordId) return confirmStoredRecord(user, recordId);
  const grant = await usableGrant(user, grantIdFrom(input));
  const candidate = previewCandidate(grant.preview);
  if (!candidate) throw new ApiError(400, "没有可确认的规则草稿");
  if (!candidate.reliable) throw new ApiError(400, candidate.notice || "证据不足，不能保存为通过规则");
  const saved = await saveObservedRule(user, { projectId: grant.projectId, environmentId: grant.environmentId, candidate, corrections: correctionsFrom(grant.preview) });
  return { ...saved, phase: "confirmed" as const, notice: "规则已确认" };
}

async function previouslyCheckedGameKeys(environmentId: string) {
  const rows = await prisma.gameCheckItem.findMany({
    where: {
      gameKey: { not: "" },
      checkStatus: { in: ["PASSED", "FAILED", "NEEDS_HUMAN"] },
      task: { environmentId },
    },
    select: { gameKey: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  });
  const checkedAt = new Map<string, number>();
  for (const row of rows) checkedAt.set(row.gameKey, row.createdAt.getTime());
  return checkedAt;
}

export async function createGameCheck(user: AppUser, input: unknown) {
  const body = input && typeof input === "object" ? input as { grantId?: string; maxGames?: number; startPath?: string; launchTimeoutSec?: number; recheckFailed?: boolean; skipPassed?: boolean; snapshotId?: string; mode?: string; gameIds?: unknown; provider?: string } : {};
  const patrol = parsePatrolOptions(body);
  if (patrol.mode === "invalid") throw new ApiError(400, "抽查模式无法识别");
  if (patrol.mode === "selected" && patrol.gameIds.length === 0) throw new ApiError(400, "请至少选择一款游戏");
  if (patrol.mode === "one-vendor" && !patrol.provider) throw new ApiError(400, "请选择厂商");
  if (patrol.mode === "one-vendor" && !patrol.perVendor) throw new ApiError(400, "请填写这个厂商的抽查数量");
  const grant = await usableGrant(user, body.grantId || "");
  const gate = await assertRunnable(grant.environment.baseUrl, grant.environment.automationEnabled, grant.origin);
  const active = await prisma.gameCheckTask.count({ where: { environmentId: grant.environmentId, status: { in: ["QUEUED", "RUNNING"] } } });
  if (active > 0) throw new ApiError(409, "这个环境已有进行中的游戏检查");
  const requestedCount = body.maxGames;
  const maxGames = patrol.mode === "selected" ? Math.max(1, patrol.gameIds.length) : patrol.mode === "one-vendor" ? Math.max(1, patrol.perVendor || 1) : patrol.perVendor ? gameCheckLimits().maxGames : requestedCount == null ? gameCheckLimits().maxGames : clampGameCount(requestedCount);
  const policy = await gameCheckPolicyReason({ baseUrl: grant.environment.baseUrl, automationEnabled: grant.environment.automationEnabled, origin: grant.origin, maxGames, runningOthers: 0 });
  if (policy) throw new ApiError(400, policy);
  const startPath = cleanStartPath(input);
  if (grant.preview && typeof grant.preview === "object" && (grant.preview as { viewKind?: string }).viewKind === "scanning") {
    throw new ApiError(400, "目录还在扫描，请等这次预览完成");
  }
  const preview = storedPreview(grant.preview);
  if (!preview || preview.startPath !== startPath) throw new ApiError(400, "请先预览当前目录页面，确认游戏清单后再开始");
  if (preview.viewKind === "failed" || preview.viewKind === "failed-old") throw new ApiError(400, "这次预览失败，请重新预览目录后再开始");
  const snapshotId = String(preview.snapshotId || "");
  let selectedPlan: Array<{ gameKey: string; name: string; vendor: string; href: string; statusText: string; catalogStatus: string; catalogPath: string; gameCode?: string }> | null = null;
  let vendorPlan: ReturnType<typeof vendorSamplePlan> | null = null;
  let vendorCatalogTotal = 0;
  let providerName = "";
  if (patrol.mode === "selected") {
    if (!snapshotId) throw new ApiError(400, "当前目录快照不存在，不能按指定游戏抽查");
    const file = await loadGameCatalog(catalogSnapshotFile(grant.environmentId, snapshotId));
    const built = selectedGamePlan(file?.games || [], patrol.gameIds, startPath);
    if ("error" in built) throw new ApiError(400, built.error);
    selectedPlan = built.plan;
  } else if (patrol.mode === "one-vendor" && patrol.perVendor) {
    if (!snapshotId) throw new ApiError(400, "当前目录快照不存在，不能按指定厂商抽查");
    const file = await loadGameCatalog(catalogSnapshotFile(grant.environmentId, snapshotId));
    vendorCatalogTotal = vendorCatalogCount(file?.games || [], patrol.provider);
    providerName = (file?.providers || []).find((item) => item.providerCode === patrol.provider)?.providerName || patrol.provider;
    const seen = await previouslyCheckedGameKeys(grant.environmentId);
    const built = oneVendorSamplePlan(file?.games || [], startPath, patrol.provider, patrol.perVendor, new Set(seen.keys()), Math.random, (gameKey) => seen.get(gameKey) ?? 0);
    if ("error" in built) throw new ApiError(400, built.error);
    vendorPlan = built.plan;
  } else if (patrol.perVendor && snapshotId) {
    const file = await loadGameCatalog(catalogSnapshotFile(grant.environmentId, snapshotId));
    const seen = await previouslyCheckedGameKeys(grant.environmentId);
    vendorPlan = vendorSamplePlan(file?.games || [], startPath, patrol.perVendor, new Set(seen.keys()), Math.random, (gameKey) => seen.get(gameKey) ?? 0);
  }
  if (preview.needsHuman) throw new ApiError(400, preview.notice || "目录页需要人工处理，不能开始检查");
  const integrity = previewIntegrity(grant.preview);
  if (patrol.mode === "vendor" && integrity && integrity.complete === false) throw new ApiError(400, integrity.label || "目录不完整，不能开始全量检查。");
  if (preview.discovered === 0) {
    throw new ApiError(400, `目录解析失败，未发现入口。${preview.diagnostics?.reason || preview.notice || "请确认页面和解析规则。"}`);
  }
  const criteria = await activeObservedCriteria(grant.projectId, grant.environmentId);
  const described = await storedTeachingPhase(grant.projectId, grant.environmentId, grant.id);
  const blocked = batchBlockedReason({ kind: gate.kind, host: new URL(gate.baseUrl).hostname, confirmed: observedRuleReady(criteria), phase: described.phase, reason: described.reason });
  if (blocked) throw new ApiError(400, blocked);
  const candidates = preview.counts.open + preview.counts.unknown;
  if (patrol.mode === "selected") {
    if (!selectedPlan?.length) throw new ApiError(400, "指定游戏抽查没有可执行的计划，已停止，没有改查其他游戏");
  } else if (patrol.mode === "one-vendor") {
    if (!vendorPlan?.length) throw new ApiError(400, "指定厂商没有可抽查的游戏");
  } else if (candidates < 1) throw new ApiError(400, "没有待验证候选。维护中和关闭的游戏不会打开。");
  const total = selectedPlan ? selectedPlan.length : vendorPlan?.length ? vendorPlan.length : patrol.perVendor ? maxGames : requestedCount == null ? Math.min(maxGames, Math.max(1, candidates)) : maxGames;
  const task = await prisma.gameCheckTask.create({
    data: {
      projectId: grant.projectId,
      environmentId: grant.environmentId,
      startedById: user.id,
      grantId: grant.id,
      startPath,
      maxGames: total,
      ruleVersion: criteria?.version ?? 0,
      status: "QUEUED",
      executionMode: executionMode(gate.baseUrl, gate.kind),
      catalog: {
        source: SOURCE,
        limit: total,
        discovered: preview.discovered,
        eligible: candidates,
        open: preview.counts.open,
        maintenance: preview.counts.maintenance,
        closed: preview.counts.closed,
        unknown: preview.counts.unknown,
        observations: preview.observations,
        confirmedUnknownKeys: confirmedKeysFrom(grant.preview),
        candidates: candidateSnapshot(grant.preview),
        notice: preview.notice,
        snapshotId,
        version: preview.version,
        projectId: grant.projectId,
        environmentId: grant.environmentId,
        grantId: grant.id,
        startPath,
        ruleVersion: criteria?.version ?? 0,
        ruleLabel: criteria?.label ?? "未经验证",
        ruleConfirmed: Boolean(criteria),
        diagnostics: preview.diagnostics,
        integrity,
        ...(selectedPlan ? { samplePlan: selectedPlan } : vendorPlan?.length ? { samplePlan: vendorPlan } : {}),
        patrol: {
          mode: patrol.mode,
          ...(patrol.launchTimeoutMs ? { launchTimeoutMs: patrol.launchTimeoutMs } : {}),
          recheckFailed: patrol.recheckFailed,
          skipPassed: patrol.skipPassed,
          ...(patrol.mode === "vendor" && patrol.perVendor ? { perVendor: patrol.perVendor } : {}),
          ...(patrol.mode === "one-vendor" && patrol.perVendor ? { perVendor: patrol.perVendor, provider: patrol.provider, providerName, vendorCatalogTotal } : {}),
          ...(patrol.mode === "selected" ? { gameIds: patrol.gameIds } : {}),
        },
      } as Prisma.InputJsonValue,
    },
  });
  await writeAudit({
    userId: user.id,
    action: "game.check.start",
    resource: `project:${grant.projectId}`,
    detail: `发起游戏接入检查，${task.executionMode === "SANDBOX" ? "沙箱运行" : "本地 Mock"}，目录 ${startPath}，上限 ${total} 个`,
  });
  return { item: { id: task.id, status: task.status } };
}

function aggregateBatchStatus(batchStatus: "PASSED" | "FAILED" | "CANCELLED" | "TIMEOUT" | "NEEDS_HUMAN", stopKind: string, statuses: string[]) {
  if (stopKind !== "NONE") return batchStatus;
  if (statuses.some((item) => item === "FAILED")) return "FAILED";
  if (statuses.some((item) => item === "NEEDS_HUMAN")) return "NEEDS_HUMAN";
  if (statuses.length > 0 && batchStatus === "PASSED") return "PASSED";
  return batchStatus;
}

function plannedGamesRemain(catalog: unknown) {
  const patrol = readStoredPatrol(catalog);
  const checked = new Set(checkpointFrom(catalog).checkedKeys);
  return patrol.samplePlan.some((item) => {
    const id = item.gameKey || item.name;
    if (!id || checked.has(id)) return false;
    return item.catalogStatus === "OPEN" || item.catalogStatus === "UNKNOWN";
  });
}

function checkpointFrom(catalog: unknown) {
  const record = catalog && typeof catalog === "object" && !Array.isArray(catalog) ? catalog as { checkedKeys?: unknown; attemptedLaunches?: unknown; attemptCounts?: unknown } : {};
  const checkedKeys = Array.isArray(record.checkedKeys) ? record.checkedKeys.map((item) => String(item || "").trim()).filter(Boolean).slice(0, gameCheckLimits().maxRecorded) : [];
  const attempted = Number(record.attemptedLaunches);
  const attemptCounts: Record<string, number> = {};
  if (record.attemptCounts && typeof record.attemptCounts === "object" && !Array.isArray(record.attemptCounts)) {
    for (const [key, value] of Object.entries(record.attemptCounts)) {
      const id = key.trim();
      const count = Number(value);
      if (!id || !Number.isFinite(count) || count <= 0) continue;
      attemptCounts[id] = Math.min(100, Math.floor(count));
    }
  }
  return { checkedKeys, attemptedLaunches: Number.isFinite(attempted) && attempted > 0 ? Math.floor(attempted) : 0, attemptCounts };
}

async function vendorTotalForTask(catalog: unknown, provider: string, stored: number) {
  if (stored > 0) return stored;
  const root = catalog && typeof catalog === "object" && !Array.isArray(catalog) ? catalog as { snapshotId?: unknown; environmentId?: unknown } : {};
  const snapshotId = String(root.snapshotId || "");
  const environmentId = String(root.environmentId || "");
  if (!snapshotId || !environmentId || !provider) return 0;
  const file = await loadGameCatalog(catalogSnapshotFile(environmentId, snapshotId)).catch(() => null);
  return vendorCatalogCount(file?.games || [], provider);
}

function readStoredPatrol(catalog: unknown) {
  const root = catalog && typeof catalog === "object" && !Array.isArray(catalog) ? catalog as { patrol?: { launchTimeoutMs?: unknown; recheckFailed?: unknown; skipPassed?: unknown; perVendor?: unknown; mode?: unknown; gameIds?: unknown; provider?: unknown; providerName?: unknown; vendorCatalogTotal?: unknown }; samplePlan?: unknown; snapshotId?: unknown; environmentId?: unknown } : {};
  const timeout = Number(root.patrol?.launchTimeoutMs);
  const perVendor = Number(root.patrol?.perVendor);
  const providerText = String(root.patrol?.provider || "").trim();
  const resolved = resolveStoredPatrolMode(root.patrol, root.samplePlan);
  const selected = resolved.mode === "selected" ? validateSelectedSamplePlan(root.samplePlan) : null;
  const blocked = resolved.mode === "invalid" ? resolved.error : selected && !selected.ok ? selected.error : "";
  const mode = resolved.mode === "selected" ? "selected" as const : resolved.mode === "one-vendor" ? "one-vendor" as const : "vendor" as const;
  return {
    launchTimeoutMs: Number.isFinite(timeout) && timeout >= 5_000 ? Math.min(120_000, Math.floor(timeout)) : undefined,
    recheckFailed: root.patrol?.recheckFailed === true,
    skipPassed: root.patrol?.skipPassed !== false,
    mode,
    blocked,
    provider: mode === "one-vendor" && /^[\w.-]{1,40}$/.test(providerText) ? providerText : "",
    providerName: mode === "one-vendor" ? String(root.patrol?.providerName || providerText || "").slice(0, 80) : "",
    vendorCatalogTotal: mode === "one-vendor" && Number.isFinite(Number(root.patrol?.vendorCatalogTotal)) ? Math.max(0, Math.floor(Number(root.patrol?.vendorCatalogTotal))) : 0,
    perVendor: mode === "selected" || !Number.isFinite(perVendor) || perVendor <= 0 ? undefined : Math.min(100, Math.floor(perVendor)),
    samplePlan: selected?.ok ? keepSelectedPlan(root.samplePlan as unknown[]) : resolved.mode === "vendor" || resolved.mode === "one-vendor" ? readSamplePlan(root.samplePlan) : [],
  };
}

function keepSelectedPlan(value: unknown[]) {
  return value.map((item) => {
    const row = item as { gameKey?: unknown; name?: unknown; vendor?: unknown; href?: unknown; statusText?: unknown; catalogStatus?: unknown; catalogPath?: unknown; gameCode?: unknown };
    const gameKey = String(row.gameKey ?? "").trim().slice(0, 80);
    const name = String(row.name || gameKey).slice(0, 80);
    const status = String(row.catalogStatus || "UNKNOWN");
    const catalogStatus: "OPEN" | "MAINTENANCE" | "CLOSED" | "UNKNOWN" = status === "OPEN" || status === "MAINTENANCE" || status === "CLOSED" ? status : "UNKNOWN";
    const gameCode = String(row.gameCode || "").slice(0, 80);
    return { gameKey, name, vendor: String(row.vendor || "").slice(0, 80), href: String(row.href || "").slice(0, 180), statusText: String(row.statusText || "").slice(0, 40), catalogStatus, catalogPath: String(row.catalogPath || "").slice(0, 180), ...(gameCode ? { gameCode } : {}) };
  });
}

function readSamplePlan(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as { gameKey?: unknown; name?: unknown; vendor?: unknown; href?: unknown; statusText?: unknown; catalogStatus?: unknown; catalogPath?: unknown; gameCode?: unknown };
    const gameKey = String(row.gameKey || "").slice(0, 80);
    const name = String(row.name || "").slice(0, 80);
    if (!gameKey && !name) return [];
    const status = String(row.catalogStatus || "UNKNOWN");
    const catalogStatus: "OPEN" | "MAINTENANCE" | "CLOSED" | "UNKNOWN" = status === "OPEN" || status === "MAINTENANCE" || status === "CLOSED" ? status : "UNKNOWN";
    const gameCode = String(row.gameCode || "").slice(0, 80);
    return [{ gameKey, name, vendor: String(row.vendor || "").slice(0, 80), href: String(row.href || "").slice(0, 180), statusText: String(row.statusText || "").slice(0, 40), catalogStatus, catalogPath: String(row.catalogPath || "").slice(0, 180), ...(gameCode ? { gameCode } : {}) }];
  }).slice(0, GAME_CHECK_LIMITS.maxRecorded);
}

function itemWrite(taskId: string, item: GameCheckDraft) {
  return {
    taskId,
    name: item.name,
    gameKey: item.gameKey,
    vendor: item.vendor,
    catalogStatus: item.catalogStatus,
    statusText: item.statusText,
    source: SOURCE,
    checkStatus: item.checkStatus,
    durationMs: item.durationMs,
    summary: redactText(item.summary).slice(0, 300),
    skipReason: redactText(item.skipReason).slice(0, 300),
    stopKind: item.stopKind,
    screenshotPath: item.screenshotPath,
    entryPath: item.entryPath.slice(0, 180),
    pageTitle: redactText(item.pageTitle).slice(0, 120),
    evidence: redactText(item.evidence).slice(0, 500),
    network: appendLaunchMeta([...item.network, ...(item.surface ? [item.surface] : []), ...(item.evidenceDetail ? [item.evidenceDetail] : [])], item.launchMeta ?? null) as unknown as Prisma.InputJsonValue,
  };
}

export async function processGameCheck(taskId: string) {
  const task = await prisma.gameCheckTask.findUnique({
    where: { id: taskId },
    include: { environment: true, grant: true, project: { select: { isSeed: true } } },
  });
  if (!task || task.finishedAt) return;
  if (!hasLiveLogin(task.grantId)) return;
  if (task.cancelRequested) {
    await prisma.gameCheckTask.updateMany({
      where: { id: taskId, finishedAt: null, status: { in: ["QUEUED", "RUNNING"] } },
      data: { status: "CANCELLED", stopKind: "CANCEL", finishedAt: new Date(), errorMessage: "用户停止了游戏检查" },
    });
    return;
  }
  const runId = randomUUID();
  const claimedCatalog = { ...catalogRecord(task.catalog), runId };
  const claimed = await prisma.gameCheckTask.updateMany({
    where: { id: taskId, status: "QUEUED", finishedAt: null, cancelRequested: false },
    data: { status: "RUNNING", catalog: claimedCatalog as Prisma.InputJsonValue, ...(task.startedAt ? {} : { startedAt: new Date() }) },
  });
  if (claimed.count === 0) return;
  await renewGrantActivity(task.grantId).catch(() => undefined);
  const gate = await passiveTargetGate(task.environment.baseUrl, task.environment.automationEnabled);
  if (!gate.ok) {
    await finishOwnedTask(taskId, "FAILED", "NONE", /生产/.test(gate.reason) ? "生产环境禁止游戏检查" : gate.reason);
    return;
  }
  const originGate = await gameCheckOriginReason(gate.baseUrl, task.grant.origin);
  if (originGate) {
    await finishOwnedTask(taskId, "FAILED", "NONE", originGate);
    return;
  }
  if (task.grant.status !== "AUTHORIZED") {
    await finishOwnedTask(taskId, "NEEDS_HUMAN", "AUTH", "登录授权已失效，请重新授权。不会另开浏览器。");
    return;
  }
  const confirmedRule = await activeObservedCriteria(task.projectId, task.environmentId);
  const described = await storedTeachingPhase(task.projectId, task.environmentId, task.grantId);
  const blocked = batchBlockedReason({ kind: gate.kind, host: new URL(gate.baseUrl).hostname, confirmed: observedRuleReady(confirmedRule), phase: described.phase, reason: described.reason });
  if (blocked) {
    await finishOwnedTask(taskId, "NEEDS_HUMAN", "NONE", blocked);
    return;
  }
  const patrol = readStoredPatrol(task.catalog);
  if (patrol.blocked) {
    await finishOwnedTask(taskId, "FAILED", "NONE", patrol.blocked);
    return;
  }
  const attached = await attachAuthorizedPage(task.grantId, task.grant.origin);
  if (!attached.page) {
    const view = await describeGrantSession(task.grant);
    const stop = taskStopForSession(view);
    if (stop.finish) await finishOwnedTask(taskId, "NEEDS_HUMAN", "AUTH", stop.message);
    else await prisma.gameCheckTask.updateMany({ where: { id: taskId, status: "RUNNING", finishedAt: null }, data: { status: "QUEUED" } });
    return;
  }
  bindLiveTask(task.grantId, taskId);
  observeGame("task.started", { task_id: taskId, grant_id: task.grantId });
  const rule = await activeObservedCriteria(task.projectId, task.environmentId);
  const target = await prisma.allowedBaseUrl.findUnique({ where: { baseUrl: gate.baseUrl } });
  const gapMs = gate.kind === "SANDBOX" ? Math.max(GAME_CHECK_LIMITS.sandboxGapMs, target?.minIntervalMs || 0) : Math.max(0, target?.minIntervalMs || 0);
  const catalogPath = await resolveCheckCatalogPath(task);
  const checkpoint = checkpointFrom(task.catalog);
  const priorItems = await prisma.gameCheckItem.findMany({ where: { taskId }, select: { gameKey: true, name: true, checkStatus: true } });
  const recheck = new Set(patrolRecheckKeys(priorItems, patrol));
  const checkedKeys = checkpoint.checkedKeys.filter((key) => !recheck.has(key));
  try {
    const outcome = await runGameCheck({
      page: attached.page,
      origin: task.grant.origin,
      startPath: task.startPath,
      cardSelector: BUILTIN_PARSER.cardSelector,
      requireCanvas: true,
      requireTitle: true,
      vendor: "",
      vendorScope: rule?.vendor || "",
      ruleConfirmed: Boolean(rule),
      confirmedUnknownKeys: [],
      maxGames: task.maxGames,
      perVendor: patrol.perVendor,
      selectionMode: patrol.mode,
      samplePlan: patrol.samplePlan,
      launchTimeoutMs: patrol.launchTimeoutMs,
      checkedKeys,
      recheckKeys: [...recheck],
      attemptCounts: checkpoint.attemptCounts,
      priorAttempts: checkpoint.attemptedLaunches,
      gapMs,
      taskId,
      catalogPath,
      shouldCancel: async () => Boolean((await prisma.gameCheckTask.findUnique({ where: { id: taskId }, select: { cancelRequested: true } }))?.cancelRequested),
      stillOwner: async () => {
        const current = await prisma.gameCheckTask.findUnique({ where: { id: taskId }, select: { status: true, catalog: true } });
        return current?.status === "RUNNING" && catalogRunId(current.catalog) === runId;
      },
      onItem: (item) => persistGameItem(taskId, item),
      grantExpired: async () => {
        const current = await prisma.loginGrant.findUnique({ where: { id: task.grantId }, select: { status: true, expiresAt: true, projectId: true, environmentId: true } });
        if (!current || current.status !== "AUTHORIZED") return "登录授权已失效，请重新授权。这次不会记成游戏打开失败。";
        if (current.projectId !== task.projectId || current.environmentId !== task.environmentId) return "授权会话不属于当前项目或环境，请重新授权。";
        const live = liveSession(task.grantId);
        if (!live?.page || live.page.isClosed() || !live.browser.isConnected()) return "授权浏览器不可达，请重新授权。这次不会记成游戏打开失败，也不会记成浏览器已关闭。";
        return "";
      },
    });
    const existing = await prisma.gameCheckItem.findMany({ where: { taskId }, select: { id: true, gameKey: true, name: true, checkStatus: true } });
    const seenItems = new Map(existing.map((item) => [item.gameKey || item.name, item]));
    const freshItems = outcome.items.filter((item) => !seenItems.has(item.gameKey || item.name));
    for (const item of outcome.items) {
      const previous = seenItems.get(item.gameKey || item.name);
      if (!previous) continue;
      if (previous.checkStatus !== "FAILED" && previous.checkStatus !== "PASSED") continue;
      if (previous.checkStatus === "FAILED" && !patrol.recheckFailed) continue;
      if (previous.checkStatus === "PASSED" && patrol.skipPassed) continue;
      await prisma.gameCheckItem.update({
        where: { id: previous.id },
        data: itemWrite(taskId, item),
      });
    }
    if (freshItems.length > 0) {
      await prisma.gameCheckItem.createMany({
        data: freshItems.map((item) => ({
          taskId,
          name: item.name,
          gameKey: item.gameKey,
          vendor: item.vendor,
          catalogStatus: item.catalogStatus,
          statusText: item.statusText,
          source: SOURCE,
          checkStatus: item.checkStatus,
          durationMs: item.durationMs,
          summary: redactText(item.summary).slice(0, 300),
          skipReason: redactText(item.skipReason).slice(0, 300),
          stopKind: item.stopKind,
          screenshotPath: item.screenshotPath,
          entryPath: item.entryPath.slice(0, 180),
          pageTitle: redactText(item.pageTitle).slice(0, 120),
          evidence: redactText(item.evidence).slice(0, 500),
          network: itemWrite(taskId, item).network,
        })),
      });
    }
    const resultKind = outcome.catalogEmpty ? "CATALOG_EMPTY" : "";
    const held = outcome.hold === "auth" || outcome.hold === "catalog" || outcome.hold === "challenge";
    const progressed = outcome.attemptedLaunches > checkpoint.attemptedLaunches || outcome.checkedKeys.length > checkpoint.checkedKeys.length;
    const resume = !held && outcome.resume && progressed;
    const stalled = !held && outcome.resume && !progressed;
    const resumeNote = held ? `巡检已暂停：${outcome.errorMessage}` : resume ? `本批已检查，剩余 ${outcome.remaining} 个，将从断点继续。` : "";
    const savedItems = resume ? [] : await prisma.gameCheckItem.findMany({ where: { taskId }, select: { checkStatus: true } });
    const status = held ? "NEEDS_HUMAN" : resume ? "QUEUED" : aggregateBatchStatus(outcome.status, outcome.stopKind, savedItems.map((item) => item.checkStatus));
    const storedPatrol = task.catalog && typeof task.catalog === "object" && !Array.isArray(task.catalog) && "patrol" in task.catalog ? (task.catalog as { patrol?: unknown }).patrol : undefined;
    const stillOwned = await prisma.gameCheckTask.findUnique({ where: { id: taskId }, select: { cancelRequested: true, status: true, catalog: true } });
    if (!stillOwned || stillOwned.status !== "RUNNING" || catalogRunId(stillOwned.catalog) !== runId) return;
    if (stillOwned.cancelRequested) {
      await prisma.gameCheckTask.updateMany({
        where: { id: taskId, status: "RUNNING" },
        data: { status: "CANCELLED", stopKind: "CANCEL", finishedAt: new Date(), errorMessage: "用户停止了游戏检查" },
      });
      return;
    }
    const settled = await prisma.gameCheckTask.updateMany({
      where: { id: taskId, status: "RUNNING", cancelRequested: false },
      data: {
        status,
        resultKind,
        ruleVersion: rule?.version ?? 0,
        stopKind: held ? outcome.stopKind : resume ? "NONE" : outcome.stopKind,
        finishedAt: held || resume ? null : new Date(),
        errorMessage: held ? (redactText(outcome.errorMessage).slice(0, 300) || "巡检已暂停") : resume ? null : stalled ? "本批没有新的检查进度，已停止" : outcome.catalogEmpty ? "目录解析失败，未发现游戏入口" : (redactText(outcome.errorMessage).slice(0, 300) || null),
        catalog: {
          ...outcome.catalog,
          ...keptCatalogIdentity(task),
          notice: `${outcome.catalog.notice}${resumeNote}`,
          source: SOURCE,
          limit: task.maxGames,
          ruleVersion: rule?.version ?? 0,
          ruleLabel: rule?.label ?? "未经验证",
          ruleConfirmed: Boolean(rule),
          candidates: candidateSnapshot(task.catalog),
          confirmedUnknownKeys: confirmedKeysFrom(task.catalog),
          diagnostics: outcome.diagnostics,
          demo: task.project.isSeed || gate.baseUrl.includes("127.0.0.1"),
          checkedKeys: outcome.checkedKeys,
          attemptedLaunches: outcome.attemptedLaunches,
          ...(outcome.attemptCounts ? { attemptCounts: outcome.attemptCounts } : {}),
          remaining: outcome.remaining,
          patrol: storedPatrol,
          samplePlan: outcome.samplePlan || patrol.samplePlan,
        } as unknown as Prisma.InputJsonValue,
        executionMode: executionMode(gate.baseUrl, gate.kind),
      },
    });
    if (settled.count === 0) return;
    await renewGrantActivity(task.grantId).catch(() => undefined);
    if (!held && !resume && status !== "NEEDS_HUMAN") await noteBrowserStillOpen(task.grantId, "任务已完成，浏览器仍打开");
    if (held || resume) {
      observeGame("task.paused", {
        task_id: taskId,
        status,
        stop_kind: held ? outcome.stopKind : "NONE",
        remaining: outcome.remaining,
        checked_count: outcome.checkedKeys.length,
        hold: outcome.hold,
      });
    } else {
      observeGame("task.completed", {
        task_id: taskId,
        status,
        stop_kind: outcome.stopKind,
        error_message: outcome.errorMessage || "",
      });
    }
  } catch (error) {
    const current = await prisma.gameCheckTask.findUnique({ where: { id: taskId }, select: { status: true, catalog: true } });
    if (current?.status !== "RUNNING" || catalogRunId(current.catalog) !== runId) return;
    await finishOwnedTask(taskId, "FAILED", "NONE", redactText(error instanceof Error ? error.message : "游戏检查失败").slice(0, 300));
    await noteBrowserStillOpen(task.grantId, "检查已停止，浏览器仍打开");
  } finally {
    if (attached.page) await closeStrayGamePages(attached.page).catch(() => undefined);
    await attached.release();
  }
}

async function persistGameItem(taskId: string, item: GameCheckDraft) {
  const previous = await prisma.gameCheckItem.findFirst({
    where: { taskId, ...(item.gameKey ? { gameKey: item.gameKey } : { name: item.name }) },
  });
  if (previous) {
    await prisma.gameCheckItem.update({ where: { id: previous.id }, data: itemWrite(taskId, item) });
    return;
  }
  await prisma.gameCheckItem.create({ data: itemWrite(taskId, item) });
}

export async function reviewGameCheckJob(taskId: string) {
  const task = await prisma.gameCheckTask.findUnique({
    where: { id: taskId },
    include: { environment: true, grant: true },
  });
  if (!task || task.finishedAt || task.status === "RUNNING") return;
  const gate = await passiveTargetGate(task.environment.baseUrl, task.environment.automationEnabled);
  if (!gate.ok) {
    await finishOwnedTask(taskId, "FAILED", "NONE", /生产/.test(gate.reason) ? "生产环境禁止游戏检查" : gate.reason, ["QUEUED", "RUNNING"]);
    return;
  }
  const originGate = await gameCheckOriginReason(gate.baseUrl, task.grant.origin);
  if (originGate) await finishOwnedTask(taskId, "FAILED", "NONE", originGate, ["QUEUED", "RUNNING"]);
}

export async function confirmGameSurface(user: AppUser, taskId: string, input: unknown) {
  try {
    assertNoCoordinateRule(input);
  } catch (error) {
    throw new ApiError(400, error instanceof Error ? error.message : "不能保存坐标规则");
  }
  const body = input && typeof input === "object" ? input as { itemId?: string; seen?: boolean } : {};
  if (body.seen !== true) throw new ApiError(400, "请明确确认看见游戏画面。这不会执行投注。");
  const item = await prisma.gameCheckItem.findFirst({
    where: { id: String(body.itemId || ""), taskId, task: { project: accessibleProjectWhere(user) } },
  });
  if (!item) throw new ApiError(404, "检查记录不存在");
  const line = `人工于 ${new Date().toISOString()} 确认看见游戏画面。不是投注成功，也没有代点。`;
  const saved = await prisma.gameCheckItem.update({
    where: { id: item.id },
    data: { evidence: `${item.evidence} ${line}`.replace(/\s+/g, " ").trim().slice(0, 800) },
  });
  return { itemId: saved.id, evidence: saved.evidence, betExecuted: false as const };
}

async function sessionForTask(user: AppUser, task: { projectId: string; environmentId: string; grant: { id: string; status: string; expiresAt: Date | null; origin: string } }) {
  const own = await describeGrantSession(task.grant);
  if (own.grant === "AUTHORIZED" && own.connection === "owned") return own;
  const current = await prisma.loginGrant.findFirst({
    where: { userId: user.id, projectId: task.projectId, environmentId: task.environmentId, origin: task.grant.origin, status: "AUTHORIZED" },
    orderBy: { createdAt: "desc" },
  });
  if (!current || current.id === task.grant.id) return own;
  const live = await describeGrantSession(current);
  return live.grant === "AUTHORIZED" && live.connection === "owned" ? live : own;
}

async function grantForResume(user: AppUser, task: { projectId: string; environmentId: string; grant: { id: string; status: string; origin: string } }) {
  if (task.grant.status === "AUTHORIZED" && hasLiveLogin(task.grant.id)) return task.grant;
  const current = await prisma.loginGrant.findFirst({
    where: { userId: user.id, projectId: task.projectId, environmentId: task.environmentId, origin: task.grant.origin, status: "AUTHORIZED" },
    orderBy: { createdAt: "desc" },
  });
  if (current && (hasLiveLogin(current.id) || current.id !== task.grant.id)) return current;
  return task.grant.status === "AUTHORIZED" ? task.grant : null;
}

async function laterGameCheck(task: { id: string; projectId: string; environmentId: string; createdAt: Date }) {
  const newer = await prisma.gameCheckTask.findFirst({
    where: {
      projectId: task.projectId,
      environmentId: task.environmentId,
      id: { not: task.id },
      createdAt: { gt: task.createdAt },
    },
    select: { id: true },
  });
  return Boolean(newer);
}

export async function getGameCheck(user: AppUser, taskId: string) {
  await releaseStalledTask(taskId).catch(() => undefined);
  const task = await prisma.gameCheckTask.findFirst({
    where: { id: taskId, project: accessibleProjectWhere(user) },
    include: { ...taskInclude(), items: { orderBy: { createdAt: "asc" } } },
  });
  if (!task) throw new ApiError(404, "游戏检查不存在");
  const catalog = task.catalog && typeof task.catalog === "object" ? task.catalog as { discovered?: number; eligible?: number; skipped?: number; integrity?: { complete?: boolean; missingPages?: number[]; unique?: number } | null } : {};
  const patrol = readStoredPatrol(task.catalog);
  const scope = checkResultScope(task.catalog, await catalogCandidates(task));
  const merged = mergeCandidateResults(scope.rows, task.items.map((item) => ({ ...item, discoveredAt: item.discoveredAt.toISOString() })));
  const tally = tallyStoredResults(merged);
  const discovered = Math.max(Number(catalog.discovered || 0), Number(catalog.integrity?.unique || 0), tally.total);
  const planTotal = patrol.samplePlan.length > 0 ? patrol.samplePlan.length : tally.total;
  const vendorTotal = patrol.mode === "one-vendor" ? await vendorTotalForTask(task.catalog, patrol.provider, patrol.vendorCatalogTotal) : 0;
  const counts = checkCountSummary({ catalogTotal: vendorTotal > 0 ? vendorTotal : Math.max(discovered, planTotal), planTotal, checked: tally.checked });
  const headings = reportHeadings({ status: task.status, discovered, attempted: tally.checked, skipped: tally.skipped, resultKind: task.resultKind, errorMessage: task.errorMessage || "", catalogComplete: catalog.integrity ? catalog.integrity.complete !== false : null });
  const session = await sessionForTask(user, task);
  const remaining = plannedGamesRemain(task.catalog);
  const phase = historyReportPhase({ status: task.status, finishedAt: task.finishedAt, remaining });
  const later = await laterGameCheck(task);
  const canContinue = interruptedCheckCanResume({ phase, remaining, hasNewerTask: later });
  const authReady = session.grant === "AUTHORIZED" && session.connection === "owned";
  const nextAction = reportContinueAction({
    canContinue,
    unchecked: counts.unchecked,
    authReady,
    nextAction: reportNextAction({ check: headings.check, catalog: headings.catalog, errorMessage: task.errorMessage || "", missingPages: catalog.integrity?.missingPages, ruleVersion: task.ruleVersion, grant: session.grant, connection: session.connection, unchecked: counts.unchecked }),
  });
  return {
    item: {
      ...presentTask(task),
      errorMessage: publicStopReason(task.errorMessage || ""),
      items: task.items.map(presentItem),
      counts,
      progressText: formatCheckProgress({ discovered: counts.catalogTotal, attempted: counts.checked, status: task.status, errorMessage: task.errorMessage || "", planned: counts.planTotal, catalogTotal: counts.catalogTotal }),
      catalogState: headings.catalog,
      checkState: headings.check,
      tally,
      tallyBasis: scope.basis,
      perVendor: patrol.perVendor ?? null,
      providerCode: patrol.provider || "",
      providerName: patrol.providerName || patrol.provider || "",
      selectionMode: patrol.mode,
      nextAction,
      session,
      reportPhase: phase,
      canContinue,
      paused: canContinue,
      patrol: { total: tally.total, checked: tally.checked, passed: tally.passed, failed: tally.failed + tally.left + tally.timeout + tally.loading, needsHuman: tally.needsHuman, unchecked: tally.unchecked },
    },
  };
}

export async function resumeGameCheck(user: AppUser, taskId: string) {
  const task = await prisma.gameCheckTask.findFirst({
    where: { id: taskId, project: accessibleProjectWhere(user) },
    include: { grant: true },
  });
  if (!task) throw new ApiError(404, "游戏检查不存在");
  await requireProjectRole(user, task.projectId, "MEMBER");
  const later = await laterGameCheck(task);
  if (later) throw new ApiError(400, "已经开始了新的抽查，这次中断不能继续");
  const remaining = plannedGamesRemain(task.catalog);
  const phase = historyReportPhase({ status: task.status, finishedAt: task.finishedAt, remaining });
  const openPause = !task.finishedAt && (task.status === "NEEDS_HUMAN" || task.status === "QUEUED");
  if (!interruptedCheckCanResume({ phase, remaining, hasNewerTask: false }) && !openPause) throw new ApiError(400, "这次抽查不能继续");
  const grant = await grantForResume(user, task);
  if (!grant) throw new ApiError(400, "请先重新授权，再继续巡检。不会新建浏览器。");
  const attached = await attachAuthorizedPage(grant.id, grant.origin);
  if (!attached.page) {
    throw new ApiError(400, "授权浏览器不在线，巡检保持暂停，没有新建浏览器。");
  }
  await attached.release();
  await prisma.gameCheckTask.update({
    where: { id: task.id },
    data: { status: "QUEUED", stopKind: "NONE", errorMessage: null, finishedAt: null, grantId: grant.id },
  });
  return { item: { id: task.id, status: "QUEUED" as const } };
}

export async function cancelGameCheck(user: AppUser, taskId: string) {
  const task = await prisma.gameCheckTask.findFirst({ where: { id: taskId, project: accessibleProjectWhere(user) } });
  if (!task) throw new ApiError(404, "游戏检查不存在");
  await requireProjectRole(user, task.projectId, "MEMBER");
  if (task.finishedAt) return { item: { id: task.id, status: task.status } };
  if (task.status === "QUEUED" || !hasLiveLogin(task.grantId)) {
    await prisma.gameCheckTask.update({ where: { id: task.id }, data: { status: "CANCELLED", cancelRequested: true, stopKind: "CANCEL", finishedAt: new Date(), errorMessage: "用户停止了游戏检查" } });
    if (hasLiveLogin(task.grantId)) await noteBrowserStillOpen(task.grantId, "任务已取消，浏览器仍打开");
  } else {
    await prisma.gameCheckTask.update({ where: { id: task.id }, data: { cancelRequested: true } });
  }
  await writeAudit({ userId: user.id, action: "game.check.cancel", resource: `project:${task.projectId}`, detail: "停止游戏接入检查" });
  return { ok: true };
}

export async function readGameScreenshot(user: AppUser, taskId: string, itemId: string) {
  const item = await prisma.gameCheckItem.findFirst({
    where: { id: itemId, taskId, task: { project: accessibleProjectWhere(user) } },
    select: { screenshotPath: true },
  });
  if (!item?.screenshotPath || item.screenshotPath.includes("..")) throw new ApiError(404, "没有诊断截图");
  const root = path.resolve(artifactDir());
  const full = path.resolve(root, item.screenshotPath);
  if (!full.startsWith(root + path.sep)) throw new ApiError(404, "没有诊断截图");
  try {
    const data = await readFile(full);
    return new Response(new Uint8Array(data), { headers: { "Content-Type": "image/png", "Cache-Control": "private, no-store" } });
  } catch {
    throw new ApiError(404, "没有诊断截图");
  }
}

async function sweepOrphanGameChecks() {
  const open = await prisma.gameCheckTask.findMany({
    where: { status: { in: ["QUEUED", "RUNNING"] }, finishedAt: null },
    select: { id: true, grantId: true, status: true },
  });
  for (const task of open) {
    if (task.status === "RUNNING" && hasLiveLogin(task.grantId)) continue;
    const grant = await prisma.loginGrant.findUnique({ where: { id: task.grantId }, select: { id: true, status: true, expiresAt: true } });
    if (!grant) continue;
    const stop = taskStopForSession(await describeGrantSession(grant));
    if (!stop.finish) continue;
    await prisma.gameCheckTask.updateMany({
      where: { id: task.id, finishedAt: null },
      data: { status: "NEEDS_HUMAN", stopKind: "AUTH", resultKind: "SESSION", finishedAt: new Date(), errorMessage: stop.message },
    });
  }
}

async function gameCheckOriginReason(baseUrl: string, origin: string) {
  try {
    const url = assertUrlShape(baseUrl);
    if (url.origin !== origin) return "授权与环境地址不一致";
  } catch (error) {
    return error instanceof Error ? error.message : "目标地址不合法";
  }
  return "";
}

async function gameCheckPolicyReason(input: { baseUrl: string; automationEnabled: boolean; origin: string; maxGames: number; runningOthers: number }) {
  if (input.runningOthers > 0) return "同时只允许一个游戏检查";
  if (input.maxGames < 1 || input.maxGames > gameCheckLimits().maxGames) return "检查数量超出上限";
  const gate = await passiveTargetGate(input.baseUrl, input.automationEnabled);
  if (!gate.ok) return /生产/.test(gate.reason) ? "生产环境禁止游戏检查" : gate.reason;
  return gameCheckOriginReason(gate.baseUrl, input.origin);
}

async function finishOwnedTask(taskId: string, status: "FAILED" | "CANCELLED" | "NEEDS_HUMAN", stopKind: "NONE" | "AUTH" | "CANCEL", errorMessage: string, statuses: Array<"QUEUED" | "RUNNING"> = ["RUNNING"]) {
  await prisma.gameCheckTask.updateMany({
    where: { id: taskId, finishedAt: null, status: { in: statuses } },
    data: { status, stopKind, finishedAt: new Date(), errorMessage: redactText(errorMessage).slice(0, 300) },
  });
}

async function usableGrant(user: AppUser, grantId: string) {
  if (!grantId) throw new ApiError(400, "请先完成登录授权");
  const grant = await prisma.loginGrant.findUnique({ where: { id: grantId }, include: { environment: true } });
  if (!grant || grant.userId !== user.id) throw new ApiError(404, "登录授权不存在");
  await requireProjectRole(user, grant.projectId, "MEMBER");
  if (grant.environment.projectId !== grant.projectId) throw new ApiError(400, "授权与项目不一致");
  const session = await describeGrantSession(grant);
  if (session.grant === "EXPIRED") {
    const teachingLive = teachingStatus(grant.id).status === "observing" && hasLiveLogin(grant.id);
    if (session.process === "open" && (teachingLive || await grantHasOpenCheck(grant.id))) {
      await renewGrantActivity(grant.id);
    } else if (session.process === "open") {
      releaseTeaching(grant.id);
      const live = liveSession(grant.id);
      if (live && !live.expiryNoted) {
        live.expiryNoted = true;
        live.browserNote = IDLE_GRANT_MESSAGE;
        observeGame("browser.authorization.expired", {
          grant_id: grant.id,
          authorization_status: grant.status,
          task_running: Boolean(live.boundTaskId),
          task_id: live.boundTaskId,
          browser_open: true,
          close_reason: "",
          close_source: "",
        });
      }
      throw new ApiError(400, IDLE_GRANT_MESSAGE);
    } else {
      if (grant.status === "AUTHORIZED") await expireGrant(grant.id);
      releaseTeaching(grant.id);
      throw new ApiError(400, session.message);
    }
  }
  if (session.grant === "REVOKED") {
    releaseTeaching(grant.id);
    throw new ApiError(400, session.message);
  }
  if (grant.status !== "AUTHORIZED") throw new ApiError(400, "登录还没授权完成");
  if (session.connection !== "owned") throw new ApiError(400, session.message);
  await renewGrantActivity(grant.id);
  return grant;
}

async function assertRunnable(baseUrl: string, automationEnabled: boolean, origin: string) {
  const gate = await passiveTargetGate(baseUrl, automationEnabled);
  if (!gate.ok) throw new ApiError(400, gate.reason);
  const url = assertUrlShape(gate.baseUrl);
  if (url.origin !== origin) throw new ApiError(400, "授权与环境地址不一致");
  return gate;
}

async function expireGrant(id: string) {
  await prisma.loginGrant.updateMany({
    where: { id, status: "AUTHORIZED" },
    data: { status: "EXPIRED", storageEnc: null },
  });
}

async function finishTask(taskId: string, status: "FAILED" | "CANCELLED" | "NEEDS_HUMAN", stopKind: "NONE" | "AUTH" | "CANCEL", errorMessage: string) {
  await prisma.gameCheckTask.update({
    where: { id: taskId },
    data: { status, stopKind, finishedAt: new Date(), errorMessage },
  });
  observeGame("task.completed", { task_id: taskId, status, stop_kind: stopKind, error_message: errorMessage });
}

function executionMode(baseUrl: string, kind: string) {
  if (kind === "SANDBOX" && !isLoopbackHost(new URL(baseUrl).hostname)) return "SANDBOX";
  return "MOCK";
}

function cleanStartPath(input: unknown) {
  const raw = input && typeof input === "object" && "startPath" in input ? String((input as { startPath?: string }).startPath || "") : "";
  const startPath = (raw.trim() || "/");
  if (!startPath.startsWith("/") || startPath.startsWith("//") || startPath.includes("://") || startPath.includes("..")) {
    throw new ApiError(400, "目录页面必须是站内相对路径，例如 /casino");
  }
  return startPath.slice(0, 200);
}

async function requireLive(grantId: string) {
  const live = liveSession(grantId);
  if (live?.browser.isConnected()) return live;
  const grant = await prisma.loginGrant.findUnique({ where: { id: grantId }, select: { id: true, status: true, expiresAt: true } });
  const session = grant ? await describeGrantSession(grant) : null;
  throw new ApiError(400, session?.message || "连接状态未知，正在重连。不能据此判断浏览器已关闭。");
}

function snapshotIdFrom(value: unknown) {
  if (!value || typeof value !== "object" || !("snapshotId" in value)) return "";
  return String((value as { snapshotId?: string }).snapshotId || "");
}

function previewIntegrity(value: unknown): { complete?: boolean; label?: string } | null {
  if (!value || typeof value !== "object" || !("integrity" in value)) return null;
  const integrity = (value as { integrity?: unknown }).integrity;
  if (!integrity || typeof integrity !== "object") return null;
  return integrity as { complete?: boolean; label?: string };
}

async function resolveCheckCatalogPath(task: { environmentId: string; catalog: unknown; grant: { preview: unknown } }) {
  const preview = task.grant.preview && typeof task.grant.preview === "object" ? task.grant.preview as Record<string, unknown> : {};
  const snapshotId = snapshotIdFrom(task.catalog) || snapshotIdFrom(preview);
  if (!snapshotId) return "";
  try {
    const file = catalogSnapshotFile(task.environmentId, snapshotId);
    return await loadGameCatalog(file) ? file : "";
  } catch {
    return "";
  }
}

function keptCatalogIdentity(task: { projectId: string; environmentId: string; grantId: string; startPath: string; catalog: unknown; grant: { preview: unknown } }) {
  const catalog = task.catalog && typeof task.catalog === "object" ? task.catalog as Record<string, unknown> : {};
  const preview = task.grant.preview && typeof task.grant.preview === "object" ? task.grant.preview as Record<string, unknown> : {};
  return {
    snapshotId: snapshotIdFrom(catalog) || snapshotIdFrom(preview),
    version: catalog.version ?? preview.version ?? 0,
    projectId: task.projectId,
    environmentId: task.environmentId,
    grantId: task.grantId,
    startPath: task.startPath,
    integrity: catalog.integrity ?? preview.integrity ?? null,
  };
}

function storedPreview(value: unknown) {
  if (!value || typeof value !== "object") return null;
  const preview = value as {
    startPath?: string;
    needsHuman?: boolean;
    notice?: string;
    discovered?: number;
    ruleVersion?: number;
    ruleLabel?: string;
    counts?: { open?: number; maintenance?: number; closed?: number; unknown?: number };
    diagnostics?: CatalogDiagnostics;
    observations?: ObservedPreview[];
    snapshotId?: string;
    viewKind?: string;
    version?: number;
    grantId?: string;
  };
  if (!preview.startPath || preview.viewKind === "scanning") return null;
  return {
    startPath: preview.startPath,
    snapshotId: String(preview.snapshotId || ""),
    viewKind: String(preview.viewKind || ""),
    version: Number(preview.version || 0),
    grantId: String(preview.grantId || ""),
    needsHuman: Boolean(preview.needsHuman),
    notice: preview.notice || "",
    discovered: Number(preview.discovered || 0),
    ruleVersion: Number(preview.ruleVersion || 0),
    ruleLabel: preview.ruleLabel || "内置观察（未保存）",
    counts: {
      open: Number(preview.counts?.open || 0),
      maintenance: Number(preview.counts?.maintenance || 0),
      closed: Number(preview.counts?.closed || 0),
      unknown: Number(preview.counts?.unknown || 0),
    },
    diagnostics: preview.diagnostics,
    observations: Array.isArray(preview.observations) ? preview.observations.slice(0, GAME_CHECK_LIMITS.maxRecorded).map((item) => ({
      method: String(item.method || "").slice(0, 12),
      path: String(item.path || "").split("?")[0].slice(0, 180),
      queryNames: Array.isArray(item.queryNames) ? item.queryNames.map((name) => String(name).slice(0, 40)).filter((name) => !/token|cookie|password|otp|authorization|bearer|secret/i.test(name)).slice(0, 8) : [],
      status: Number(item.status || 0),
      contentType: String(item.contentType || "").slice(0, 80),
      durationMs: Number(item.durationMs || 0),
      pagePath: String(item.pagePath || "").split("?")[0].slice(0, 180),
      crossOrigin: Boolean(item.crossOrigin),
      review: item.review === "待管理员确认" ? "待管理员确认" : "",
      resourceType: String(item.resourceType || "").slice(0, 24),
      purpose: String(item.purpose || "").slice(0, 16),
      originClass: item.originClass === "INFERRED" || item.originClass === "APPROVED" ? item.originClass : "OBSERVED",
      host: String(item.host || "").slice(0, 180),
      seenAt: String(item.seenAt || "").slice(0, 40),
    })) : [],
  };
}

type ObservedPreview = {
  method?: string;
  path?: string;
  queryNames?: string[];
  status?: number;
  contentType?: string;
  durationMs?: number;
  pagePath?: string;
  crossOrigin?: boolean;
  review?: string;
  resourceType?: string;
  purpose?: string;
  originClass?: string;
  host?: string;
  seenAt?: string;
};

function previewGames(value: unknown) {
  if (!value || typeof value !== "object" || !("games" in value) || !Array.isArray((value as { games?: unknown }).games)) return [];
  return ((value as { games: Array<Record<string, unknown>> }).games).flatMap((game) => {
    const name = String(game.name || "");
    const gameKey = String(game.gameKey || "");
    if (!name && !gameKey) return [];
    return [{ name, gameKey, vendor: String(game.vendor || ""), catalogStatus: String(game.catalogStatus || "UNKNOWN") }];
  });
}

function preservedTeaching(value: unknown) {
  if (!value || typeof value !== "object") return {};
  const source = value as Record<string, unknown>;
  const kept: Record<string, unknown> = {};
  for (const key of ["candidate", "teaching", "match", "matchReady"] as const) {
    if (key in source) kept[key] = source[key];
  }
  return kept;
}

function clipLine(value: unknown, max: number) {
  return String(value || "").replace(/\s+/g, " ").trim().slice(0, max);
}

function clipBlock(value: unknown, max: number) {
  return String(value || "").replace(/\r/g, "").trim().slice(0, max);
}

function recordIdFrom(input: unknown) {
  return input && typeof input === "object" && "recordId" in input ? String((input as { recordId?: string }).recordId || "") : "";
}

async function liveTeaching(grant: string | { id: string; status: string; expiresAt: Date | null }) {
  const grantId = typeof grant === "string" ? grant : grant.id;
  if (teachingStatus(grantId).status !== "observing") return false;
  const record = typeof grant === "string"
    ? await prisma.loginGrant.findUnique({ where: { id: grantId }, select: { id: true, status: true, expiresAt: true } })
    : grant;
  if (!record) {
    releaseTeaching(grantId);
    return false;
  }
  const session = await describeGrantSession(record);
  if (session.grant === "AUTHORIZED" && session.connection === "owned") return true;
  releaseTeaching(grantId);
  return false;
}

async function storedTeachingPhase(projectId: string, environmentId: string, grantId: string) {
  const records = await prisma.gameTeachingRecord.findMany({
    where: { projectId, environmentId },
    orderBy: { finishedAt: "desc" },
    take: 30,
    select: { reason: true, discardedAt: true, outcome: true, candidate: true },
  });
  const rule = await activeObservedCriteria(projectId, environmentId);
  return describeTeachingPhase({
    observing: await liveTeaching(grantId),
    records: records.map((item) => ({ reason: item.reason, discardedAt: item.discardedAt?.toISOString() || null, reliable: item.outcome === "draft" && recordReliable(item.candidate) })),
    rule: rule ? { requireCanvas: rule.requireCanvas, requireTitle: rule.requireTitle, requireRoute: rule.requireRoute, requireContainer: rule.requireContainer } : null,
  });
}

function recordReliable(value: unknown) {
  return Boolean(value && typeof value === "object" && (value as { reliable?: boolean }).reliable);
}

function recordCandidate(value: unknown): SampleCandidate | null {
  if (!value || typeof value !== "object" || !("sampleName" in value)) return null;
  return value as SampleCandidate;
}

function presentTeachingRecord(record: {
  id: string;
  user: { name: string };
  startedAt: Date;
  finishedAt: Date;
  outcome: string;
  reason: string;
  clickCount: number;
  pageChangeCount: number;
  requestCount: number;
  hasContainer: boolean;
  hasLoadSignal: boolean;
  hasSuccess: boolean;
  hasFailure: boolean;
  discardedAt: Date | null;
  summary: unknown;
  candidate: unknown;
  match: unknown;
}): TeachingRecordView {
  const candidate = record.candidate && typeof record.candidate === "object" ? record.candidate as Partial<SampleCandidate> : null;
  const summary = record.summary && typeof record.summary === "object" ? record.summary as { note?: string; vendor?: string; locator?: string; gameType?: string; successText?: string; failureText?: string; humanText?: string; startPath?: string; targetText?: string; timeoutMs?: string; locatorSource?: string; before?: { path?: string; title?: string }; after?: { path?: string; title?: string }; clicks?: Array<{ name?: string; gameKey?: string; vendor?: string; path?: string }>; requests?: Array<{ method?: string; path?: string; status?: number }> } : {};
  const launch = launchFromRecord(record);
  const launchCandidate = launch.kind === "draft" ? launch.candidate : null;
  const shown = candidate?.reliable ? candidate : launchCandidate;
  const match = record.match && typeof record.match === "object" ? record.match as { notice?: string; missing?: string[]; matchedCards?: Array<{ name?: string; gameKey?: string }> } : {};
  const signals = (value: unknown) => Array.isArray(value) ? value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const signal = item as { id?: string; label?: string; status?: string; evidence?: string };
    return [{ id: String(signal.id || ""), label: String(signal.label || ""), status: String(signal.status || ""), evidence: String(signal.evidence || "").slice(0, 240) }];
  }).slice(0, 8) : [];
  return {
    id: record.id,
    author: record.user.name,
    startedAt: record.startedAt.toISOString(),
    finishedAt: record.finishedAt.toISOString(),
    outcome: record.outcome,
    reason: shown?.reliable ? (shown.notice || launch.notice) : launch.kind === "failed" ? launch.notice : launch.kind === "insufficient" ? `${launch.notice}${record.reason.includes("目录卡片识别") ? ` ${record.reason.slice(record.reason.indexOf("目录卡片识别"))}` : ""}` : record.reason,
    clickCount: record.clickCount,
    pageChangeCount: record.pageChangeCount,
    requestCount: record.requestCount,
    hasContainer: record.hasContainer,
    hasLoadSignal: record.hasLoadSignal,
    hasSuccess: record.hasSuccess,
    hasFailure: record.hasFailure,
    discardedAt: record.discardedAt?.toISOString() || null,
    reliable: !record.discardedAt && Boolean(shown?.reliable),
    launchDraft: !record.discardedAt && Boolean(launchCandidate?.reliable),
    sampleName: String(shown?.sampleName || ""),
    vendor: String(shown?.vendor || summary.vendor || ""),
    locator: String(shown?.locator || summary.locator || ""),
    matchCount: Number(shown?.matchCount || 0),
    clickEvidence: String(shown?.clickEvidence || ""),
    note: String(summary.note || ""),
    successText: String(summary.successText || (candidate as { successText?: string } | null)?.successText || ""),
    failureText: String(summary.failureText || ""),
    humanText: String(summary.humanText || ""),
    gameType: String(summary.gameType || shown?.gameType || ""),
    startPath: String(summary.startPath || summary.before?.path || ""),
    targetText: String(summary.targetText || ""),
    timeoutMs: String(summary.timeoutMs || ""),
    locatorSource: String(summary.locatorSource || ""),
    locatorEvidence: String(shown?.clickEvidence || ""),
    success: signals(shown?.success),
    failure: signals(shown?.failure),
    unverified: signals(shown?.unverified),
    matchNotice: String(match.notice || ""),
    missing: launch.missing.length > 0 ? launch.missing : Array.isArray(match.missing) ? match.missing.map((item) => String(item)).slice(0, 6) : [],
    matchedCards: Array.isArray(match.matchedCards) ? match.matchedCards.flatMap((item) => item?.name || item?.gameKey ? [{ name: String(item.name || ""), gameKey: String(item.gameKey || "") }] : []).slice(0, 20) : [],
    beforePath: String(summary.before?.path || candidate?.beforePath || ""),
    afterPath: String(summary.after?.path || candidate?.afterPath || ""),
    requests: publicLaunchRequests(Array.isArray(summary.requests) ? summary.requests : []),
  };
}

function previewCandidate(value: unknown): SampleCandidate | null {
  if (!value || typeof value !== "object" || !("candidate" in value)) return null;
  const candidate = (value as { candidate?: SampleCandidate }).candidate;
  if (!candidate || typeof candidate !== "object" || !candidate.sampleKey) return null;
  return candidate;
}

function grantIdFrom(input: unknown) {
  return input && typeof input === "object" && "grantId" in input ? String((input as { grantId?: string }).grantId || "") : "";
}

function taskInclude() {
  return {
    project: { select: { id: true, name: true, key: true, isSeed: true } },
    environment: { select: { id: true, name: true, baseUrl: true } },
    startedBy: { select: { name: true } },
    grant: { select: { id: true, status: true, expiresAt: true, origin: true } },
  } as const;
}

function presentTask(task: {
  id: string;
  status: string;
  executionMode: string;
  startPath: string;
  maxGames: number;
  resultKind: string;
  ruleVersion: number;
  catalog: unknown;
  stopKind: string;
  errorMessage: string | null;
  startedAt: Date | null;
  finishedAt: Date | null;
  createdAt: Date;
  project: { id: string; name: string; key: string; isSeed: boolean };
  environment: { id: string; name: string; baseUrl: string };
  startedBy: { name: string };
  grant: { id: string; status: string; expiresAt: Date | null; origin: string };
}) {
  let host = "";
  try {
    host = new URL(task.environment.baseUrl).host;
  } catch {
    host = "";
  }
  return {
    id: task.id,
    status: task.status,
    executionMode: task.executionMode,
    startPath: task.startPath,
    maxGames: task.maxGames,
    resultKind: task.resultKind,
    ruleVersion: task.ruleVersion,
    catalog: task.catalog,
    stopKind: task.stopKind,
    errorMessage: task.errorMessage || "",
    startedAt: task.startedAt,
    finishedAt: task.finishedAt,
    createdAt: task.createdAt,
    source: SOURCE,
    project: task.project,
    environment: { id: task.environment.id, name: task.environment.name, host },
    startedBy: task.startedBy,
    grant: { id: task.grant.id, status: task.grant.status, expiresAt: task.grant.expiresAt },
  };
}

function evidenceDetailFrom(network: unknown) {
  if (!Array.isArray(network)) return null;
  const found = network.find((note) => note && typeof note === "object" && (note as { kind?: string }).kind === "evidence");
  if (!found || typeof found !== "object") return null;
  const row = found as { reason?: string; statusCode?: number | null; failedRequests?: unknown; consoleErrors?: unknown; retried?: boolean };
  const failedRequests = Array.isArray(row.failedRequests) ? row.failedRequests.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const request = item as { method?: string; path?: string; status?: number };
    return [{ method: String(request.method || ""), path: String(request.path || "").slice(0, 180), status: Number(request.status || 0) }];
  }) : [];
  return {
    reason: String(row.reason || ""),
    statusCode: row.statusCode == null ? null : Number(row.statusCode),
    failedRequests,
    consoleErrors: Array.isArray(row.consoleErrors) ? row.consoleErrors.map((item) => String(item).slice(0, 120)).slice(0, 5) : [],
    retried: Boolean(row.retried),
  };
}

function presentItem(item: {
  id: string;
  name: string;
  gameKey: string;
  vendor: string;
  catalogStatus: string;
  statusText: string;
  source: string;
  checkStatus: string;
  durationMs: number | null;
  summary: string;
  skipReason: string;
  stopKind: string;
  screenshotPath: string;
  entryPath: string;
  pageTitle: string;
  evidence: string;
  network: unknown;
  discoveredAt: Date;
}) {
  return {
    id: item.id,
    name: item.name,
    gameKey: item.gameKey,
    vendor: item.vendor,
    catalogStatus: item.catalogStatus,
    statusText: item.statusText,
    source: item.source,
    checkStatus: item.checkStatus,
    durationMs: item.durationMs,
    summary: item.summary,
    skipReason: item.skipReason,
    stopKind: item.stopKind,
    hasScreenshot: Boolean(item.screenshotPath),
    entryPath: item.entryPath,
    pageTitle: item.pageTitle,
    evidence: item.evidence,
    evidenceDetail: evidenceDetailFrom(item.network),
    network: visibleStoredRequests(item.network),
    discoveredAt: item.discoveredAt,
  };
}
