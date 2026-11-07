import { randomUUID } from "node:crypto";
import { redactText } from "@/lib/logger";

export const OBSERVE_EVENTS = [
  "task.started",
  "task.completed",
  "task.paused",
  "game.click.started",
  "iframe.detected",
  "iframe.load",
  "surface.visible",
  "ready.confirmed",
  "game.loading.timeout",
  "game.console.error",
  "game.request.failed",
  "game.directory.restored",
  "browser.authorization.completed",
  "browser.authorization.expired",
  "browser.process.closed",
] as const;

export type ObserveEventName = (typeof OBSERVE_EVENTS)[number];

const CRITICAL = new Set<ObserveEventName>([
  "task.completed",
  "task.paused",
  "game.loading.timeout",
  "ready.confirmed",
  "browser.authorization.completed",
  "browser.authorization.expired",
  "browser.process.closed",
]);

const QUEUE_LIMIT = 200;
const MAX_ATTEMPTS = 3;
export const OBSERVE_MAX_ATTEMPTS = MAX_ATTEMPTS;
const SECRET_KEY = /password|passwd|secret|token|authorization|cookie|api[-_]?key|credential|session|storage|bearer|otp|balance|wallet|deposit|withdraw|bet|phone|mobile|email|user[-_]?id|member[-_]?id|account|order[-_]?id|transaction[-_]?id|payment[-_]?id|amount/i;
const SECRET_SEGMENT = /token|session|jwt|cookie|password|secret|auth|sid|bearer|credential|login|otp|balance|wallet|deposit|withdraw|bet/i;

type Queued = { critical: boolean; attempts: number; body: Record<string, unknown> };
type Diagnostic = { at: string; reason: string; batch: number };

let queue: Queued[] = [];
let tail: Promise<void> = Promise.resolve();
let timer: ReturnType<typeof setTimeout> | undefined;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let transport: ((batch: Record<string, unknown>[]) => Promise<void>) | null = null;
let draining = false;
let sentCount = 0;
let droppedCount = 0;
let insecureNoted = false;
const diagnostics: Diagnostic[] = [];
const attempts = new Map<string, string>();

export type FrameMarks = { detected: boolean; loaded: boolean; surface: boolean; ready: boolean };

export function nextFrameEvents(
  marks: FrameMarks,
  current: { iframePresent: boolean; iframeLoaded: boolean; surfaceVisible: boolean; bodyReady: boolean },
): Array<"iframe.detected" | "iframe.load" | "surface.visible" | "ready.confirmed"> {
  const events: Array<"iframe.detected" | "iframe.load" | "surface.visible" | "ready.confirmed"> = [];
  if (current.iframePresent && !marks.detected) {
    marks.detected = true;
    events.push("iframe.detected");
  }
  if (current.iframeLoaded && !marks.loaded) {
    marks.loaded = true;
    events.push("iframe.load");
  }
  if (current.surfaceVisible && !marks.surface) {
    marks.surface = true;
    events.push("surface.visible");
  }
  if (current.bodyReady && !marks.ready) {
    marks.ready = true;
    events.push("ready.confirmed");
  }
  return events;
}

export function browserClosedPayload(input: {
  reason: string;
  source: string;
  authorizationStatus: string;
  taskRunning: boolean;
  taskId?: string;
  loginWaitTimedOut?: boolean;
}) {
  return {
    close_reason: input.reason,
    close_source: input.source,
    authorization_status: input.authorizationStatus,
    task_running: input.taskRunning,
    task_id: input.taskId || "",
    login_wait_timed_out: Boolean(input.loginWaitTimedOut),
  };
}

export function redactObserveUrl(value: string) {
  const raw = value.trim();
  if (!raw) return "";
  try {
    const url = new URL(raw, "http://local.invalid");
    if (url.protocol === "http:" || url.protocol === "https:") {
      const path = redactPath(url.pathname);
      return url.origin === "http://local.invalid" ? path : `${url.origin}${path}`;
    }
  } catch {
    // 无法解析时仍去掉查询串并检查路径。
  }
  return redactPath(raw.split(/[?#]/)[0] || "/");
}

function redactPath(pathname: string) {
  const parts = pathname.split("/");
  const output: string[] = [];
  let hideNext = false;
  for (const part of parts) {
    if (!part) {
      output.push(part);
      continue;
    }
    if (hideNext || SECRET_SEGMENT.test(part) || looksSecret(part)) {
      output.push("[已隐藏]");
      hideNext = SECRET_SEGMENT.test(part);
      continue;
    }
    hideNext = false;
    output.push(part.slice(0, 80));
  }
  return output.join("/") || "/";
}

function looksSecret(segment: string) {
  const decoded = safeDecode(segment);
  if (decoded.split(".").length === 3 && decoded.length > 20) return true;
  if (/^[A-Za-z0-9_-]{24,}$/.test(decoded)) return true;
  return false;
}

function safeDecode(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

export function sanitizeObserve(value: unknown, key = ""): unknown {
  if (typeof value === "string") {
    if (SECRET_KEY.test(key)) return "[已隐藏]";
    if (/^https?:\/\//i.test(value) || value.startsWith("/")) return redactObserveUrl(value);
    return redactObserveMessage(value).slice(0, 500);
  }
  if (typeof value === "number" || typeof value === "boolean" || value == null) {
    return SECRET_KEY.test(key) ? "[已隐藏]" : value;
  }
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => sanitizeObserve(item));
  if (typeof value === "object") {
    const output: Record<string, unknown> = {};
    for (const [childKey, child] of Object.entries(value as Record<string, unknown>)) {
      output[childKey] = /cookie|authorization|set-cookie|storage|headers/i.test(childKey) ? "[已隐藏]" : sanitizeObserve(child, childKey);
    }
    return output;
  }
  return null;
}

function redactObserveMessage(value: string) {
  return redactText(value)
    .replace(/https?:\/\/[^\s"'<>]+/gi, (url) => redactObserveUrl(url.replace(/[),.;]+$/, "")))
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[已隐藏邮箱]")
    .replace(/\b1[3-9]\d{9}\b/g, "[已隐藏手机号]")
    .replace(/((?:phone|mobile|email|user[-_]?id|member[-_]?id|account|order[-_]?id|transaction[-_]?id|payment[-_]?id|amount|balance)\s*[:=]\s*)[^\s,;]+/gi, "$1[已隐藏]")
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g, "[已隐藏令牌]");
}

function enabled() {
  return /^(1|true|yes)$/i.test(process.env.OPENOBSERVE_ENABLED || "");
}

function bounded(raw: string | undefined, fallback: number, min: number, max: number) {
  const value = Number(raw);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function batchSize() {
  return bounded(process.env.OPENOBSERVE_BATCH_SIZE, 20, 1, 50);
}

function flushInterval() {
  return bounded(process.env.OPENOBSERVE_FLUSH_INTERVAL_MS, 1000, 200, 60_000);
}

function timeoutMs() {
  return bounded(process.env.OPENOBSERVE_TIMEOUT_MS, 3000, 200, 15_000);
}

function realTarget() {
  if (transport || !enabled()) return null;
  const url = (process.env.OPENOBSERVE_URL || "").replace(/\/$/, "");
  const org = process.env.OPENOBSERVE_ORG || "";
  const user = process.env.OPENOBSERVE_USER || "";
  const password = process.env.OPENOBSERVE_PASSWORD || "";
  if (!url || !org || !user || !password) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  const loopback = parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost";
  if (parsed.protocol !== "https:" && !(parsed.protocol === "http:" && loopback)) {
    if (!insecureNoted) {
      insecureNoted = true;
      noteDiagnostic("insecure-url", 0);
    }
    return null;
  }
  return {
    url: parsed.origin,
    org,
    stream: process.env.OPENOBSERVE_STREAM || "game_check",
    user,
    password,
    timeout: timeoutMs(),
  };
}

function canSend() {
  return Boolean(transport || realTarget());
}

function attemptFor(taskId: string) {
  if (!taskId) return "";
  const existing = attempts.get(taskId);
  if (existing) return existing;
  const created = randomUUID();
  attempts.set(taskId, created);
  return created;
}

function safeReason(error: unknown) {
  if (!(error instanceof Error)) return "send-failed";
  if (error.name === "TimeoutError" || error.name === "AbortError") return "timeout";
  const message = error.message || "";
  if (/^(http-\d+|code-\d+|bad-json|partial-failure|missing-status|ingest-error|network|timeout)$/.test(message)) return message;
  if (/ECONNREFUSED|ENOTFOUND|ECONNRESET|fetch failed|network/i.test(message)) return "network";
  return "send-failed";
}

function noteDiagnostic(reason: string, batch: number) {
  const password = process.env.OPENOBSERVE_PASSWORD || "";
  const user = process.env.OPENOBSERVE_USER || "";
  let safe = reason.replace(/https?:\/\/\S+/gi, "[地址已隐藏]").replace(/Basic\s+\S+/gi, "Basic [已隐藏]");
  if (password) safe = safe.split(password).join("[已隐藏]");
  if (user) safe = safe.split(user).join("[已隐藏]");
  safe = safe.replace(/[\r\n]/g, " ").slice(0, 80) || "send-failed";
  diagnostics.push({ at: new Date().toISOString(), reason: safe, batch });
  if (diagnostics.length > 20) diagnostics.shift();
  try {
    console.warn(JSON.stringify({ level: "warn", message: "巡检日志发送失败", reason: safe, batch }));
  } catch {
    // 诊断输出失败时不再记录，避免围绕发送错误循环。
  }
}

export function observeGame(event: ObserveEventName, fields: Record<string, unknown> = {}) {
  try {
    if (!canSend()) return;
    const critical = CRITICAL.has(event);
    const taskId = typeof fields.task_id === "string" ? fields.task_id : "";
    const givenAttempt = typeof fields.attempt_id === "string" ? fields.attempt_id : "";
    const body = sanitizeObserve({
      ...fields,
      event,
      event_id: randomUUID(),
      task_id: taskId,
      attempt_id: givenAttempt || attemptFor(taskId),
      time: new Date().toISOString(),
    }) as Record<string, unknown>;
    if (queue.length >= QUEUE_LIMIT) {
      const ordinary = queue.findIndex((item) => !item.critical);
      if (ordinary >= 0) queue.splice(ordinary, 1);
      else if (!critical) {
        droppedCount += 1;
        return;
      } else queue.shift();
      droppedCount += 1;
    }
    queue.push({ critical, attempts: 0, body });
    if (critical) void scheduleFlush(true);
    else if (queue.filter((item) => !item.critical).length >= batchSize()) void scheduleFlush(false);
    else armTimer();
  } catch {
    // 发送或入队失败不能影响巡检。
  }
}

function armTimer() {
  if (timer) return;
  timer = setTimeout(() => {
    timer = undefined;
    void scheduleFlush(false);
  }, flushInterval());
  timer.unref?.();
}

function scheduleRetry() {
  if (draining || retryTimer) return;
  if (!queue.some((item) => item.attempts > 0 && item.attempts < MAX_ATTEMPTS)) return;
  retryTimer = setTimeout(() => {
    retryTimer = undefined;
    void scheduleFlush(true);
  }, flushInterval());
  retryTimer.unref?.();
}

function scheduleFlush(priority: boolean) {
  tail = tail.then(() => sendOnce(priority)).catch(() => undefined);
  return tail;
}

async function sendOnce(priority: boolean) {
  const batch = pick(priority);
  if (batch.length === 0) return;
  try {
    await postBatch(batch.map((item) => item.body));
    removeAll(batch);
    sentCount += batch.length;
  } catch (error) {
    let droppedNow = 0;
    for (const item of batch) {
      item.attempts += 1;
      if (item.attempts >= MAX_ATTEMPTS) droppedNow += 1;
    }
    if (droppedNow > 0) {
      removeAll(batch.filter((item) => item.attempts >= MAX_ATTEMPTS));
      droppedCount += droppedNow;
    }
    noteDiagnostic(safeReason(error), batch.length);
    scheduleRetry();
  }
}

function pick(priority: boolean) {
  const size = batchSize();
  const chosen: Queued[] = [];
  const criticalWaiting = queue.some((item) => item.critical);
  for (const item of queue) {
    if (chosen.length >= size) break;
    if ((priority || criticalWaiting) && !item.critical) continue;
    chosen.push(item);
  }
  return chosen;
}

function removeAll(items: Queued[]) {
  const drop = new Set(items);
  queue = queue.filter((item) => !drop.has(item));
}

async function postBatch(batch: Record<string, unknown>[]) {
  if (transport) {
    await transport(batch);
    return;
  }
  const target = realTarget();
  if (!target) throw new Error("send-failed");
  const endpoint = `${target.url}/api/${encodeURIComponent(target.org)}/${encodeURIComponent(target.stream)}/_json`;
  let response: Response;
  try {
    response = await fetch(endpoint, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Basic ${Buffer.from(`${target.user}:${target.password}`).toString("base64")}`,
      },
      body: JSON.stringify(batch),
      signal: AbortSignal.timeout(target.timeout),
    });
  } catch (error) {
    throw new Error(safeReason(error));
  }
  const text = await response.text();
  if (!response.ok) throw new Error(`http-${response.status}`);
  assertIngested(text, batch.length);
}

function assertIngested(text: string, expected: number) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("bad-json");
  }
  if (!parsed || typeof parsed !== "object") throw new Error("missing-status");
  const body = parsed as { code?: unknown; error?: unknown; status?: unknown };
  if (typeof body.code === "number" && body.code !== 200) throw new Error(`code-${body.code}`);
  if (typeof body.error === "string" && body.error) throw new Error("ingest-error");
  if (!Array.isArray(body.status) || body.status.length === 0) throw new Error("missing-status");
  let successful = 0;
  let failed = 0;
  for (const row of body.status) {
    if (!row || typeof row !== "object") throw new Error("missing-status");
    const item = row as { successful?: unknown; failed?: unknown };
    successful += typeof item.successful === "number" ? item.successful : 0;
    failed += typeof item.failed === "number" ? item.failed : 0;
  }
  if (failed > 0 || successful < expected) throw new Error("partial-failure");
}

export async function queryObserveForTest(input: { sql: string; startMs: number; endMs: number }) {
  const target = realTarget();
  if (!target) throw new Error("observe-not-configured");
  const endpoint = `${target.url}/api/${encodeURIComponent(target.org)}/_search`;
  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      authorization: `Basic ${Buffer.from(`${target.user}:${target.password}`).toString("base64")}`,
    },
    body: JSON.stringify({
      query: {
        sql: input.sql,
        start_time: input.startMs * 1000,
        end_time: input.endMs * 1000,
        from: 0,
        size: 50,
      },
    }),
    signal: AbortSignal.timeout(target.timeout),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`search-http-${response.status}`);
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error("search-bad-json");
  }
  const body = parsed as { hits?: unknown; total?: unknown };
  return {
    hits: Array.isArray(body.hits) ? body.hits : [],
    total: typeof body.total === "number" ? body.total : 0,
  };
}

export function observeQueueSize() {
  return queue.length;
}

export function observeSentCount() {
  return sentCount;
}

export function observeDroppedCount() {
  return droppedCount;
}

export function observeDiagnostics() {
  return { sent: sentCount, dropped: droppedCount, queued: queue.length, recent: diagnostics.map((item) => ({ ...item })) };
}

export function setObserveTransportForTest(next: ((batch: Record<string, unknown>[]) => Promise<void>) | null) {
  transport = next;
}

export async function drainObserve() {
  if (timer) clearTimeout(timer);
  timer = undefined;
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = undefined;
  draining = true;
  try {
    for (let round = 0; round < MAX_ATTEMPTS * 2; round += 1) {
      if (queue.length === 0) break;
      await scheduleFlush(true);
      await scheduleFlush(false);
      await tail;
    }
  } finally {
    draining = false;
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = undefined;
  }
}

export function resetObserveForTest() {
  queue = [];
  tail = Promise.resolve();
  transport = null;
  draining = false;
  sentCount = 0;
  droppedCount = 0;
  insecureNoted = false;
  diagnostics.length = 0;
  attempts.clear();
  if (timer) clearTimeout(timer);
  timer = undefined;
  if (retryTimer) clearTimeout(retryTimer);
  retryTimer = undefined;
}
