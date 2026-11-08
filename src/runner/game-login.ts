import { Prisma } from "@/generated/prisma/client";
import { IDLE_GRANT_MESSAGE, interpretBrowserSession, sessionRecordFromStorage, type ClosedReason, type PageAuthState } from "@/lib/browser-session";
import { ApiError } from "@/lib/errors";
import { decideHref, GAME_CHECK_LIMITS, isAllowedGameHost } from "@/lib/game-catalog";
import { getRedis } from "@/lib/redis";
import { encryptLoginState, scopeStorage } from "@/lib/login-grant-crypto";
import { prisma, type AppUser } from "@/lib/prisma";
import { isLoopbackHost } from "@/lib/sandbox";
import { preferInstalledPlaywrightBrowsers } from "@/runner/playwright-browsers";
import { assertUrlShape } from "@/runner/ssrf";
import { requireProjectRole } from "@/server/access";
import { passiveTargetGate } from "@/server/execution-targets";
import { browserClosedPayload, observeGame } from "@/lib/observe-log";
import { writeAudit } from "@/server/shared";
import { releaseTeaching, teachingStatus } from "@/runner/game-check-runner";

type LiveLogin = {
  grantId: string;
  userId: string;
  origin: string;
  browser: import("playwright").Browser;
  browserServer: import("playwright").BrowserServer;
  context: import("playwright").BrowserContext;
  page: import("playwright").Page;
  timer: NodeJS.Timeout;
  heart: NodeJS.Timeout;
  boundTaskId: string;
  pageAuth: PageAuthState;
  closingReason: ClosedReason;
  phase: "pending" | "authorized";
  loginWaitUntil: number;
  loginWaitTimedOut: boolean;
  expiryNoted: boolean;
  browserNote: string;
};

const HEARTBEAT_MS = 5_000;
const HEARTBEAT_TTL_SEC = 30;

function sessionKey(grantId: string) {
  return `autotest:game-session:${grantId}`;
}

function legacyBrowserKey(grantId: string) {
  return `autotest:game-browser:${grantId}`;
}

function armLoginWait(live: LiveLogin) {
  clearTimeout(live.timer);
  live.loginWaitUntil = Date.now() + GAME_CHECK_LIMITS.loginHoldMs;
  live.timer = setTimeout(() => {
    void markLoginWaitTimeout(live.grantId);
  }, Math.max(0, live.loginWaitUntil - Date.now()));
  live.timer.unref?.();
}

async function markLoginWaitTimeout(grantId: string) {
  const live = liveLogins().get(grantId);
  if (!live || live.phase !== "pending" || !live.browser.isConnected()) return;
  live.loginWaitTimedOut = true;
  live.browserNote = "登录等待已超过 10 分钟，浏览器仍打开。登录完成后仍可点「登录完成，授权本次检查」。";
  await rememberSession(grantId, { beat: Date.now(), closed: "", pageAuth: live.pageAuth, boundTaskId: live.boundTaskId }, 600);
}

function liveLogins() {
  const holder = globalThis as typeof globalThis & { __autotestLiveLogins?: Map<string, LiveLogin> };
  if (!holder.__autotestLiveLogins) holder.__autotestLiveLogins = new Map();
  return holder.__autotestLiveLogins;
}

export function presentGrant(grant: {
  id: string;
  status: string;
  origin: string;
  expiresAt: Date | null;
  authorizedAt: Date | null;
  projectId: string;
  environmentId: string;
}) {
  let host = grant.origin;
  try {
    host = new URL(grant.origin).host;
  } catch {
    host = "";
  }
  return {
    id: grant.id,
    status: grant.status,
    host,
    expiresAt: grant.expiresAt,
    authorizedAt: grant.authorizedAt,
    projectId: grant.projectId,
    environmentId: grant.environmentId,
  };
}

export async function beginManualLogin(user: AppUser, input: unknown) {
  const body = input && typeof input === "object" ? input as { projectId?: string; environmentId?: string } : {};
  const projectId = body.projectId || "";
  const environmentId = body.environmentId || "";
  if (!projectId || !environmentId) throw new ApiError(400, "请选择项目和环境");
  await requireProjectRole(user, projectId, "MEMBER");
  const environment = await prisma.environment.findFirst({ where: { id: environmentId, projectId } });
  if (!environment) throw new ApiError(404, "测试环境不存在");
  const gate = await passiveTargetGate(environment.baseUrl, environment.automationEnabled);
  if (!gate.ok) throw new ApiError(400, gate.reason);
  const target = assertUrlShape(gate.baseUrl);
  const origin = target.origin;
  await closeUserLive(user.id);
  await prisma.loginGrant.updateMany({
    where: { userId: user.id, environmentId, status: "PENDING" },
    data: { status: "EXPIRED", storageEnc: null },
  });
  preferInstalledPlaywrightBrowsers();
  let playwright: typeof import("playwright");
  try {
    playwright = await import("playwright");
  } catch {
    throw new ApiError(400, "本机还没有安装 Playwright 浏览器。在项目目录执行 npx playwright install chromium 后再试。");
  }
  const headless = isLoopbackHost(target.hostname);
  let browserServer: import("playwright").BrowserServer | undefined;
  let browser: import("playwright").Browser | undefined;
  try {
    browserServer = await playwright.chromium.launchServer({ headless });
    browser = await playwright.chromium.connect(browserServer.wsEndpoint());
  } catch (error) {
    await browserServer?.close().catch(() => undefined);
    const message = error instanceof Error ? error.message : "";
    if (/Executable doesn't exist|browserType.launch/i.test(message)) {
      throw new ApiError(400, "本机还没有安装 Playwright 浏览器。在项目目录执行 npx playwright install chromium 后再试。");
    }
    throw new ApiError(400, "登录浏览器没有打开");
  }
  if (!browser || !browserServer) throw new ApiError(400, "登录浏览器没有打开");
  const context = await browser.newContext();
  await guardContext(context, origin);
  const page = await context.newPage();
  try {
    await page.goto(target.toString(), { waitUntil: "domcontentloaded", timeout: GAME_CHECK_LIMITS.catalogMs });
  } catch (error) {
    await browser.close().catch(() => undefined);
    await browserServer.close().catch(() => undefined);
    const message = error instanceof Error ? error.message : "";
    if (/Executable doesn't exist|browserType.launch/i.test(message)) {
      throw new ApiError(400, "本机还没有安装 Playwright 浏览器。在项目目录执行 npx playwright install chromium 后再试。");
    }
    throw new ApiError(400, "登录页没有打开，请确认环境地址可用后重试");
  }
  const grant = await prisma.loginGrant.create({
    data: { projectId, environmentId, userId: user.id, origin, status: "PENDING" },
  });
  const heart = setInterval(() => undefined, HEARTBEAT_MS);
  const live: LiveLogin = { grantId: grant.id, userId: user.id, origin, browser, browserServer, context, page, timer: setTimeout(() => undefined, 0), heart, boundTaskId: "", pageAuth: "unknown", closingReason: "", phase: "pending", loginWaitUntil: 0, loginWaitTimedOut: false, expiryNoted: false, browserNote: "" };
  clearTimeout(live.timer);
  liveLogins().set(grant.id, live);
  armLoginWait(live);
  watchBrowser(live);
  startHeartbeat(live);
  try {
    await getRedis().del(legacyBrowserKey(grant.id));
  } catch {
    /* 旧的本机调试地址不再使用，删不掉也不影响当前进程持有浏览器 */
  }
  const mode = headless ? "本地 Mock" : "沙箱";
  await writeAudit({
    userId: user.id,
    action: "game.login.open",
    resource: `project:${projectId}`,
    detail: `打开${mode}登录浏览器，等待本人完成登录`,
  });
  return {
    item: presentGrant(grant),
    headed: !headless,
    message: headless
      ? "已在后台打开本地 Mock 登录页。完成登录后，再点击“登录完成，授权本次检查”。"
      : "已在本机打开沙箱浏览器。请本人完成登录、验证码、OTP 或风控验证，然后回到本页点击“登录完成，授权本次检查”。",
  };
}

export async function authorizeManualLogin(user: AppUser, grantId: string) {
  const grant = await ownedGrant(user, grantId);
  const live = liveLogins().get(grant.id);
  if (!live || live.userId !== user.id || !live.browser.isConnected()) {
    const session = await describeGrantSession(grant);
    throw new ApiError(400, session.message);
  }
  let current: URL;
  try {
    current = new URL(live.page.url());
  } catch {
    throw new ApiError(400, "登录页状态无法确认，请重新打开");
  }
  if (current.origin !== grant.origin) throw new ApiError(400, "浏览器已离开授权站点，请回到该站点后再授权");
  const state = scopeStorage(await live.context.storageState(), grant.origin);
  const storageEnc = encryptLoginState(state);
  const expiresAt = new Date(Date.now() + GAME_CHECK_LIMITS.grantTtlMs);
  const updated = await prisma.loginGrant.update({
    where: { id: grant.id },
    data: { status: "AUTHORIZED", storageEnc, expiresAt, authorizedAt: new Date() },
  });
  clearTimeout(live.timer);
  live.phase = "authorized";
  live.loginWaitTimedOut = false;
  live.browserNote = "";
  await writeAudit({
    userId: user.id,
    action: "game.login.authorize",
    resource: `project:${grant.projectId}`,
    detail: `授权本次游戏检查并保留登录浏览器，${isLoopbackHost(current.hostname) ? "本地 Mock" : "沙箱"}。检查、预览或示教进行时授权顺延；一轮结束后闲置 20 分钟再开新任务需要重新连接。到时不自动关闭窗口`,
  });
  observeGame("browser.authorization.completed", {
    grant_id: grant.id,
    authorization_status: "AUTHORIZED",
    task_running: Boolean(live.boundTaskId),
    task_id: live.boundTaskId,
  });
  return {
    item: presentGrant(updated),
    warning: state.cookies.length === 0 ? "浏览器里没有该站点的登录态，检查可能会停在登录页" : "",
  };
}

export async function revokeManualLogin(user: AppUser, grantId: string) {
  const grant = await prisma.loginGrant.findUnique({ where: { id: grantId } });
  if (!grant) throw new ApiError(404, "登录授权不存在");
  const access = await requireProjectRole(user, grant.projectId, "MEMBER");
  if (grant.userId !== user.id && access.role !== "PROJECT_ADMIN") throw new ApiError(403, "只能撤销自己的登录授权");
  await dropLive(grant.id, false, "revoked", "revoke");
  await prisma.loginGrant.update({
    where: { id: grant.id },
    data: { status: "REVOKED", storageEnc: null, revokedAt: new Date() },
  });
  await writeAudit({
    userId: user.id,
    action: "game.login.revoke",
    resource: `project:${grant.projectId}`,
    detail: `撤销游戏检查登录态，${isLoopbackHost(new URL(grant.origin).hostname) ? "本地 Mock" : "沙箱"}`,
  });
  return { ok: true };
}

export async function completeLoopbackLoginForTest(grantId: string) {
  const live = liveLogins().get(grantId);
  if (!live) throw new ApiError(400, "登录浏览器已关闭");
  const host = new URL(live.origin).hostname;
  if (!isLoopbackHost(host)) throw new ApiError(400, "只允许在本地 Mock 浏览器里完成测试登录");
  await live.page.click("#done-login");
  await live.page.waitForSelector("[data-game-board]", { timeout: GAME_CHECK_LIMITS.catalogMs });
}

export function liveSession(grantId: string) {
  return liveLogins().get(grantId) || null;
}

export async function attachAuthorizedPage(grantId: string, origin: string) {
  const local = liveLogins().get(grantId);
  if (local?.page && local.origin === origin && local.browser.isConnected()) {
    return { page: local.page, release: async () => undefined, reason: "owned" as const, message: "" };
  }
  const view = await describeGrantSession({ id: grantId, status: "AUTHORIZED", expiresAt: null });
  const reason = view.browserClosed ? "closed" as const : view.connection === "reconnecting" ? "unknown" as const : "not-owner" as const;
  return { page: null, release: async () => undefined, reason, message: view.message };
}

export function hasLiveLogin(grantId: string) {
  return liveLogins().has(grantId);
}

export async function finishLiveSession(grantId: string, reason: ClosedReason = "expired") {
  if (reason === "expired") {
    await touchGrantClock(grantId);
    return;
  }
  const live = liveLogins().get(grantId);
  if (!live) return;
  await dropLive(grantId, true, reason, "finish-session");
}

export async function applyLoginWaitIfDue(grantId: string, now = Date.now()) {
  const live = liveLogins().get(grantId);
  if (!live) return { connected: false, timedOut: false };
  if (live.phase !== "pending" || now < live.loginWaitUntil) return { connected: live.browser.isConnected(), timedOut: live.loginWaitTimedOut };
  await markLoginWaitTimeout(grantId);
  const current = liveLogins().get(grantId);
  return { connected: Boolean(current?.browser.isConnected()), timedOut: Boolean(current?.loginWaitTimedOut) };
}

export async function grantHasOpenCheck(grantId: string) {
  const count = await prisma.gameCheckTask.count({ where: { grantId, finishedAt: null, status: { in: ["QUEUED", "RUNNING"] } } });
  return count > 0;
}

export async function renewGrantActivity(grantId: string, now = Date.now()) {
  const expiresAt = new Date(now + GAME_CHECK_LIMITS.grantTtlMs);
  const updated = await prisma.loginGrant.updateMany({
    where: { id: grantId, status: "AUTHORIZED" },
    data: { expiresAt },
  });
  const live = liveLogins().get(grantId);
  if (updated.count > 0 && live) {
    live.browserNote = "";
    live.expiryNoted = false;
  }
  return updated.count > 0;
}

export async function touchGrantClock(grantId: string, now = Date.now()) {
  const live = liveLogins().get(grantId);
  if (!live) return { connected: false, note: "" };
  const grant = await prisma.loginGrant.findUnique({ where: { id: grantId }, select: { expiresAt: true, status: true } });
  const expiresAt = grant?.expiresAt?.getTime() || 0;
  const due = grant?.status === "AUTHORIZED" && expiresAt > 0 && expiresAt <= now;
  const busy = Boolean(live.boundTaskId) || teachingStatus(grantId).status === "observing" || await grantHasOpenCheck(grantId);
  if (grant?.status === "AUTHORIZED" && busy && (due || expiresAt - now < 3 * 60 * 1000)) {
    await renewGrantActivity(grantId, now);
    await rememberSession(grantId, { beat: Date.now(), closed: "", pageAuth: live.pageAuth, boundTaskId: live.boundTaskId }, HEARTBEAT_TTL_SEC);
    return { connected: live.browser.isConnected(), note: "" };
  }
  if (due) {
    live.browserNote = IDLE_GRANT_MESSAGE;
    if (!live.expiryNoted) {
      live.expiryNoted = true;
      observeGame("browser.authorization.expired", {
        grant_id: grantId,
        authorization_status: grant?.status || "AUTHORIZED",
        task_running: busy,
        task_id: live.boundTaskId,
        browser_open: live.browser.isConnected(),
        close_reason: "",
        close_source: "",
      });
    }
  }
  await rememberSession(grantId, { beat: Date.now(), closed: "", pageAuth: live.pageAuth, boundTaskId: live.boundTaskId }, HEARTBEAT_TTL_SEC);
  return { connected: live.browser.isConnected(), note: live.browserNote };
}

export async function noteBrowserStillOpen(grantId: string, note: string) {
  const live = liveLogins().get(grantId);
  if (!live || !live.browser.isConnected()) return;
  live.browserNote = note.slice(0, 120);
  await rememberSession(grantId, { beat: Date.now(), closed: "", pageAuth: live.pageAuth, boundTaskId: live.boundTaskId }, HEARTBEAT_TTL_SEC);
}

export async function closeOwnedBrowser(user: AppUser, grantId: string) {
  const grant = await prisma.loginGrant.findUnique({ where: { id: grantId } });
  if (!grant || grant.userId !== user.id) throw new ApiError(404, "登录授权不存在");
  await requireProjectRole(user, grant.projectId, "MEMBER");
  const live = liveLogins().get(grant.id);
  if (!live?.browser.isConnected()) throw new ApiError(400, "浏览器已经不在。没有新建窗口。");
  await dropLive(grant.id, true, "user-close", "user");
  await writeAudit({ userId: user.id, action: "game.login.close", resource: `project:${grant.projectId}`, detail: "本人关闭登录浏览器" });
  return { ok: true, message: "浏览器已关闭。" };
}

export async function closeLiveLogins() {
  const ids = [...liveLogins().keys()];
  for (const id of ids) await dropLive(id, false, "user-close", "shutdown");
}

export function ownedGrantIds() {
  return [...liveLogins().keys()];
}

export function bindLiveTask(grantId: string, taskId: string) {
  const live = liveLogins().get(grantId);
  if (!live) return;
  live.boundTaskId = taskId;
  void rememberSession(grantId, { beat: Date.now(), closed: "", pageAuth: live.pageAuth, boundTaskId: taskId }, HEARTBEAT_TTL_SEC);
}

export function parkLiveForTest(grantId: string) {
  const live = liveLogins().get(grantId) || null;
  if (live) liveLogins().delete(grantId);
  return live;
}

export function restoreLiveForTest(live: LiveLogin | null) {
  if (!live) return;
  liveLogins().set(live.grantId, live);
}

export async function describeGrantSession(grant: { id: string; status: string; expiresAt: Date | null }) {
  const record = await readSessionRecord(grant.id);
  const live = liveLogins().get(grant.id);
  const localOwned = Boolean(live?.browser.isConnected());
  return interpretBrowserSession({
    now: Date.now(),
    grantStatus: grant.status,
    expiresAt: grant.expiresAt ? grant.expiresAt.getTime() : null,
    localOwned,
    heartbeatAt: localOwned ? Date.now() : record?.beat || null,
    closedReason: live?.closingReason || record?.closed || "",
    pageAuth: live?.pageAuth || record?.pageAuth || "unknown",
    boundTaskId: live?.boundTaskId || record?.boundTaskId || "",
    loginWaitTimedOut: Boolean(live?.loginWaitTimedOut || record?.loginWaitTimedOut),
    browserNote: live?.browserNote || record?.browserNote || "",
  });
}

export async function reconnectOwnedLogin(user: AppUser, grantId: string) {
  const grant = await prisma.loginGrant.findUnique({ where: { id: grantId } });
  if (!grant || grant.userId !== user.id) throw new ApiError(404, "登录授权不存在");
  await requireProjectRole(user, grant.projectId, "MEMBER");
  const live = liveLogins().get(grant.id);
  if (live?.browser.isConnected()) {
    await probePage(live);
    let onSite = false;
    try {
      onSite = new URL(live.page.url()).origin === grant.origin;
    } catch {
      onSite = false;
    }
    const blockedPage = live.pageAuth === "logged-out" || live.pageAuth === "challenge";
    if (onSite && !blockedPage && (grant.status === "AUTHORIZED" || grant.status === "EXPIRED")) {
      const expiresAt = new Date(Date.now() + GAME_CHECK_LIMITS.grantTtlMs);
      const updated = await prisma.loginGrant.update({
        where: { id: grant.id },
        data: { status: "AUTHORIZED", expiresAt },
      });
      live.browserNote = "";
      live.phase = "authorized";
      live.loginWaitTimedOut = false;
      await rememberSession(grant.id, { beat: Date.now(), closed: "", pageAuth: live.pageAuth, boundTaskId: live.boundTaskId }, HEARTBEAT_TTL_SEC);
      const session = await describeGrantSession(updated);
      return { item: presentGrant(updated), session, message: "已重新连接当前浏览器，授权时间已重新计算。没有新开窗口，也不需要重新登录。" };
    }
    await rememberSession(grant.id, { beat: Date.now(), closed: "", pageAuth: live.pageAuth, boundTaskId: live.boundTaskId }, HEARTBEAT_TTL_SEC);
    const session = await describeGrantSession(grant);
    const message = !onSite
      ? "浏览器还在，但已经离开授权站点。请回到该站点后再点重新连接。"
      : live.pageAuth === "challenge"
        ? "浏览器还在。页面上有验证码或风控，请本人处理后再点重新连接。"
        : "浏览器还在，但页面未登录。请在原窗口登录后，点「登录完成，授权本次检查」。";
    return { item: presentGrant(grant), session, message };
  }
  const session = await describeGrantSession(grant);
  if (session.browserClosed) throw new ApiError(400, session.message);
  return { item: presentGrant(grant), session, message: session.message };
}

function watchBrowser(live: LiveLogin) {
  live.browser.on("disconnected", () => {
    if (live.closingReason) return;
    live.closingReason = "process-exit";
    observeGame("browser.process.closed", browserClosedPayload({
      reason: "process-exit",
      source: "browser.disconnected",
      authorizationStatus: live.phase === "authorized" ? "AUTHORIZED" : "PENDING",
      taskRunning: Boolean(live.boundTaskId),
      taskId: live.boundTaskId,
      loginWaitTimedOut: live.loginWaitTimedOut,
    }));
    clearInterval(live.heart);
    releaseTeaching(live.grantId);
    liveLogins().delete(live.grantId);
    void rememberSession(live.grantId, { beat: Date.now(), closed: "process-exit", pageAuth: live.pageAuth, boundTaskId: "" }, 600);
    void finishTasksForClosedBrowser(live.grantId, "process-exit");
  });
}

function startHeartbeat(live: LiveLogin) {
  clearInterval(live.heart);
  live.heart = setInterval(() => {
    void probePage(live).then(() => touchGrantClock(live.grantId));
  }, HEARTBEAT_MS);
  live.heart.unref?.();
  void probePage(live).then(() => touchGrantClock(live.grantId));
}

async function probePage(live: LiveLogin) {
  try {
    const text = await live.page.locator("body").innerText({ timeout: 800 }).catch(() => "");
    if (/验证码|captcha|一次性|otp|风控/i.test(text)) live.pageAuth = "challenge";
    else if (/请登录|登录已过期|登录失效/.test(text)) live.pageAuth = "logged-out";
    else live.pageAuth = "present";
  } catch {
    live.pageAuth = live.browser.isConnected() ? live.pageAuth : "unknown";
  }
}

async function readSessionRecord(grantId: string) {
  try {
    const raw = await Promise.race([
      getRedis().get(sessionKey(grantId)),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 800)),
    ]);
    return sessionRecordFromStorage(raw);
  } catch {
    return null;
  }
}

async function rememberSession(grantId: string, record: { beat: number; closed: ClosedReason; pageAuth: PageAuthState; boundTaskId: string }, ttlSec: number) {
  const live = liveLogins().get(grantId);
  const payload = JSON.stringify({ beat: record.beat, closed: record.closed, pageAuth: record.pageAuth, boundTaskId: record.boundTaskId, loginWaitTimedOut: Boolean(live?.loginWaitTimedOut), browserNote: (live?.browserNote || "").slice(0, 120) });
  if (/wss?:\/\//i.test(payload)) return;
  try {
    await getRedis().set(sessionKey(grantId), payload, "EX", ttlSec);
    await getRedis().del(legacyBrowserKey(grantId));
  } catch {
    /* 心跳写不进 Redis 时，仍以本进程里的浏览器为准 */
  }
}

async function finishTasksForClosedBrowser(grantId: string, reason: ClosedReason) {
  const message = reason === "revoked"
    ? "授权已撤销。"
    : reason === "expired"
      ? "登录授权已失效，请重新授权。不会另开浏览器。"
      : reason === "user-close"
        ? "登录窗口已关闭。"
        : "浏览器进程已退出。请重新打开登录窗口。不会另开浏览器。";
  await prisma.gameCheckTask.updateMany({
    where: { grantId, finishedAt: null, status: { in: ["QUEUED", "RUNNING"] } },
    data: { status: "NEEDS_HUMAN", stopKind: "AUTH", resultKind: "SESSION", finishedAt: new Date(), errorMessage: message },
  }).catch(() => undefined);
}

async function ownedGrant(user: AppUser, grantId: string) {
  const grant = await prisma.loginGrant.findUnique({ where: { id: grantId } });
  if (!grant || grant.userId !== user.id) throw new ApiError(404, "登录授权不存在");
  await requireProjectRole(user, grant.projectId, "MEMBER");
  if (grant.status !== "PENDING") throw new ApiError(400, "这次登录授权已经结束");
  return grant;
}

async function closeUserLive(userId: string) {
  for (const live of liveLogins().values()) {
    if (live.userId === userId) await dropLive(live.grantId, false, "user-close", "replaced-login");
  }
}

async function guardContext(context: import("playwright").BrowserContext, origin: string) {
  await context.route("**/*", async (route) => {
    let url: URL;
    try {
      url = new URL(route.request().url());
    } catch {
      await route.abort();
      return;
    }
    if (url.origin === origin && decideHref(origin, `${url.pathname}${url.search}`).kind === "unsafe") {
      await route.abort();
      return;
    }
    if (url.origin !== origin && !isAllowedGameHost(url.host)) {
      const frame = route.request().frame();
      const mainDocument = route.request().resourceType() === "document" && !frame?.parentFrame();
      if (mainDocument) {
        await route.abort();
        return;
      }
    }
    await route.continue();
  });
}

async function dropLive(grantId: string, keepRecord: boolean, reason: ClosedReason, source: string) {
  const live = liveLogins().get(grantId);
  if (!live) return;
  live.closingReason = reason;
  observeGame("browser.process.closed", browserClosedPayload({
    reason,
    source,
    authorizationStatus: live.phase === "authorized" ? "AUTHORIZED" : "PENDING",
    taskRunning: Boolean(live.boundTaskId),
    taskId: live.boundTaskId,
    loginWaitTimedOut: live.loginWaitTimedOut,
  }));
  clearTimeout(live.timer);
  clearInterval(live.heart);
  releaseTeaching(grantId);
  liveLogins().delete(grantId);
  await rememberSession(grantId, { beat: Date.now(), closed: reason, pageAuth: live.pageAuth, boundTaskId: "" }, reason === "process-exit" || reason === "user-close" ? 600 : 120);
  await finishTasksForClosedBrowser(grantId, reason);
  await live.context.close().catch(() => undefined);
  await live.browser.close().catch(() => undefined);
  await live.browserServer.close().catch(() => undefined);
  try {
    await getRedis().del(legacyBrowserKey(grantId));
  } catch {
    /* 不再保留调试地址 */
  }
  if (!keepRecord && (reason === "user-close" || reason === "expired")) {
    await prisma.loginGrant.updateMany({
      where: { id: grantId, status: "PENDING" },
      data: { status: "EXPIRED", storageEnc: null },
    }).catch(() => undefined);
  }
}
