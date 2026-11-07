import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { ApiError } from "@/lib/errors";
import { intEnv } from "@/lib/config";
import type { ApiSpec } from "@/lib/validators";
import { readJsonPath, valuesEqual } from "@/runner/json-path";
import { redactText } from "@/lib/logger";
import { prepareStoredResponse, type ResponseMeta } from "@/lib/response-view";
import { challengeMessage, isLoopbackHost } from "@/lib/sandbox";
import { acquireSandboxSlot } from "@/runner/sandbox-limit";
import { assertUrlShape, isBlockedAddress } from "@/runner/ssrf";

const SENSITIVE_HEADER = /authorization|cookie|token|secret|password|api-key|x-api-key/i;
const HOP_HEADERS = new Set(["connection", "content-length", "transfer-encoding", "keep-alive"]);

export type AssertionRecord = {
  type: string;
  ok: boolean;
  message: string;
};

export type RunnerOutcome = {
  status: "PASSED" | "FAILED" | "CANCELLED" | "TIMEOUT";
  durationMs: number;
  statusCode?: number;
  assertions?: AssertionRecord[];
  errorMessage?: string;
  outputSummary: string;
  log: string;
  responseBody?: string;
  responseMeta?: ResponseMeta;
};

type EnvironmentContext = {
  baseUrl: string;
  variables: Record<string, string>;
};

export async function runApiCase(
  spec: ApiSpec,
  environment: EnvironmentContext,
  options: {
    runId: string;
    timeoutMs: number;
    shouldCancel: () => Promise<boolean>;
    clearance?: { kind: "LOCAL" | "SANDBOX" | "PRODUCTION"; maxConcurrency?: number; minIntervalMs?: number };
  },
): Promise<RunnerOutcome> {
  const started = Date.now();
  const lines: string[] = [];
  try {
    const prepared = applyVariables(spec, environment.variables);
    lines.push(`请求摘要 ${prepared.method} ${prepared.path || "/"}`);
    lines.push(`查询 ${Object.keys(prepared.query || {}).join("、") || "无"}`);
    lines.push(`请求头 ${Object.keys(prepared.headers || {}).filter((key) => !SENSITIVE_HEADER.test(key)).join("、") || "无"}`);
    if (prepared.authRef) {
      const secret = environment.variables[prepared.authRef];
      if (!secret) throw new ApiError(400, `环境未配置认证变量 ${prepared.authRef}`);
      prepared.headers = { ...(prepared.headers || {}), authorization: secret.startsWith("Bearer ") ? secret : `Bearer ${secret}` };
      lines.push(`认证引用 ${prepared.authRef}`);
    }
    const target = buildUrl(prepared, environment.baseUrl);
    if (!isLoopbackHost(target.hostname) && options.clearance?.kind !== "SANDBOX") {
      lines.push("未获得沙箱执行许可");
      return {
        status: "FAILED",
        durationMs: Date.now() - started,
        errorMessage: "该地址必须由管理员启用为沙箱，并完成接口契约和测试账号配置后才能执行",
        outputSummary: "",
        log: lines.join("\n"),
      };
    }
    let release: () => void = () => undefined;
    if (options.clearance?.kind === "SANDBOX") {
      release = await acquireSandboxSlot(target.origin, options.clearance.maxConcurrency || 1, options.clearance.minIntervalMs || 1000, options.shouldCancel);
    }
    await assertResolvedAddress(target);
    const timeoutMs = clampTimeout(prepared.timeoutMs, options.timeoutMs);
    lines.push(`${prepared.method} ${safeUrl(target)}`);
    lines.push(`超时 ${timeoutMs} ms`);
    const controller = new AbortController();
    let abortReason: "timeout" | "cancel" | null = null;
    const timer = setTimeout(() => {
      abortReason = abortReason ?? "timeout";
      controller.abort();
    }, timeoutMs);
    const poll = setInterval(() => {
      void options
        .shouldCancel()
        .then((cancelled) => {
          if (!cancelled) return;
          abortReason = abortReason ?? "cancel";
          controller.abort();
        })
        .catch(() => undefined);
    }, 400);
    let response: Response;
    try {
      response = await fetchFollowing(target, prepared, controller.signal, lines);
    } catch (error) {
      if (abortReason) return aborted(Date.now() - started, lines, abortReason);
      throw error;
    } finally {
      clearTimeout(timer);
      clearInterval(poll);
      release();
    }
    const maxBytes = intEnv("RUNNER_MAX_RESPONSE_BYTES", 1_048_576);
    const read = await readLimited(response, maxBytes);
    const body = read.text;
    const stored = prepareStoredResponse({ text: body, truncatedRead: read.truncated, contentLength: read.contentLength });
    const durationMs = Date.now() - started;
    lines.push(`响应 ${response.status}，耗时 ${durationMs} ms，正文 ${read.contentLength ?? body.length} 字符${stored.meta.truncated ? "，已截断" : ""}`);
    const challenge = challengeMessage(response.status, body);
    if (challenge) {
      lines.push(challenge);
      return {
        status: "FAILED",
        durationMs,
        statusCode: response.status,
        errorMessage: challenge,
        outputSummary: stored.summary,
        log: redactText(lines.join("\n")).slice(0, 8000),
        responseBody: stored.text,
        responseMeta: stored.meta,
      };
    }
    const checked = evaluateAssertions(prepared, response, body, durationMs, lines);
    const log = redactText(lines.join("\n")).slice(0, 8000);
    if (checked.failures.length > 0) {
      return {
        status: "FAILED",
        durationMs,
        statusCode: response.status,
        assertions: checked.records,
        errorMessage: checked.failures.join("；").slice(0, 500),
        outputSummary: stored.summary,
        log,
        responseBody: stored.text,
        responseMeta: stored.meta,
      };
    }
    return {
      status: "PASSED",
      durationMs,
      statusCode: response.status,
      assertions: checked.records,
      outputSummary: stored.summary,
      log,
      responseBody: stored.text,
      responseMeta: stored.meta,
    };
  } catch (error) {
    const durationMs = Date.now() - started;
    if (error instanceof DOMException && error.name === "AbortError") {
      return aborted(durationMs, lines, "timeout");
    }
    if (error instanceof Error && error.message === "timeout") return aborted(durationMs, lines, "timeout");
    if (error instanceof Error && error.message === "cancel") return aborted(durationMs, lines, "cancel");
    if (error instanceof DOMException && error.name === "AbortError") {
      return aborted(durationMs, lines, "timeout");
    }
    const message = error instanceof ApiError || error instanceof Error ? error.message : "请求失败";
    lines.push(`错误 ${message}`);
    return {
      status: "FAILED",
      durationMs,
      errorMessage: redactText(message).slice(0, 500),
      outputSummary: "",
      log: redactText(lines.join("\n")).slice(0, 8000),
    };
  }
}

function aborted(durationMs: number, lines: string[], reason: "timeout" | "cancel"): RunnerOutcome {
  if (reason === "cancel") {
    lines.push("执行已取消");
    return {
      status: "CANCELLED",
      durationMs,
      errorMessage: "执行已取消",
      outputSummary: "",
      log: lines.join("\n").slice(0, 20000),
    };
  }
  lines.push("用例执行超时");
  return {
    status: "TIMEOUT",
    durationMs,
    errorMessage: "用例执行超时",
    outputSummary: "",
    log: lines.join("\n").slice(0, 20000),
  };
}

function clampTimeout(requested: number | undefined, ceiling: number) {
  const fallback = intEnv("RUNNER_DEFAULT_TIMEOUT_MS", 10000);
  const max = intEnv("RUNNER_MAX_TIMEOUT_MS", 60000);
  const value = requested ?? fallback;
  return Math.min(Math.max(value, 1000), Math.min(max, ceiling));
}

function applyVariables<T>(value: T, variables: Record<string, string>): T {
  if (typeof value === "string") {
    return value.replace(/\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g, (_match, name: string) => {
      if (!(name in variables)) throw new ApiError(400, `未定义环境变量 ${name}`);
      return variables[name];
    }) as T;
  }
  if (Array.isArray(value)) return value.map((item) => applyVariables(item, variables)) as T;
  if (value && typeof value === "object") {
    const output: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) output[key] = applyVariables(item, variables);
    return output as T;
  }
  return value;
}

function safeUrl(url: URL) {
  const clone = new URL(url);
  for (const key of [...clone.searchParams.keys()]) {
    if (SENSITIVE_HEADER.test(key)) clone.searchParams.set(key, "[已隐藏]");
  }
  return `${clone.origin}${clone.pathname}${clone.search}`;
}

function buildUrl(spec: ApiSpec, baseUrl: string) {
  const base = assertUrlShape(baseUrl);
  if (spec.url?.trim()) {
    const absolute = assertUrlShape(spec.url.trim());
    if (absolute.origin !== base.origin) throw new ApiError(400, "用例不能指定环境以外的地址");
  }
  const path = (spec.path || "").trim();
  if (!path || /^[a-z][a-z0-9+.-]*:/i.test(path) || path.startsWith("//")) {
    throw new ApiError(400, "接口路径必须是相对路径");
  }
  const joined = new URL(path.replace(/^\//, ""), `${base.origin}${base.pathname.replace(/\/$/, "")}/`);
  const url = assertUrlShape(joined.toString());
  if (url.origin !== base.origin) throw new ApiError(400, "目标地址超出已配置环境");
  if (spec.query) {
    for (const [key, value] of Object.entries(spec.query)) url.searchParams.set(key, value);
  }
  return url;
}

async function assertResolvedAddress(url: URL) {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host) ? [host] : (await lookup(host, { all: true })).map((item) => item.address);
  if (addresses.length === 0) throw new ApiError(400, "目标主机无法解析");
  if (addresses.some((address) => isBlockedAddress(address))) {
    throw new ApiError(400, "禁止访问该网络地址");
  }
}

async function fetchFollowing(url: URL, spec: ApiSpec, signal: AbortSignal, lines: string[]) {
  let current = url;
  let method = spec.method;
  let body = encodeBody(spec, method);
  for (let redirect = 0; redirect <= 3; redirect += 1) {
    await assertResolvedAddress(current);
    const headers = new Headers();
    for (const [key, value] of Object.entries(spec.headers || {})) {
      if (HOP_HEADERS.has(key.toLowerCase())) continue;
      headers.set(key, value);
    }
    if (body && !headers.has("content-type")) headers.set("content-type", "application/json");
    const response = await fetch(current, {
      method,
      headers,
      body: method === "GET" || method === "HEAD" ? undefined : body,
      redirect: "manual",
      signal,
    });
    if (![301, 302, 303, 307, 308].includes(response.status)) return response;
    const location = response.headers.get("location");
    if (!location) return response;
    if (redirect === 3) throw new ApiError(400, "重定向次数过多");
    current = assertUrlShape(new URL(location, current).toString());
    if (current.origin !== url.origin) throw new ApiError(400, "重定向超出已配置环境");
    lines.push(`重定向到 ${safeUrl(current)}`);
    if ([301, 302, 303].includes(response.status)) {
      method = "GET";
      body = undefined;
    }
  }
  throw new ApiError(400, "重定向次数过多");
}

function encodeBody(spec: ApiSpec, method: string) {
  if (method === "GET" || method === "HEAD" || spec.body === undefined) return undefined;
  if (typeof spec.body === "string") return spec.body;
  return JSON.stringify(spec.body);
}

function evaluateAssertions(spec: ApiSpec, response: Response, body: string, durationMs: number, lines: string[]) {
  const failures: string[] = [];
  const records: AssertionRecord[] = [];
  const note = (type: string, ok: boolean, message: string) => {
    const text = message.slice(0, 200);
    records.push({ type, ok, message: text });
    lines.push(`断言 ${type} ${ok ? "通过" : "失败"}，${text}`);
    if (!ok) failures.push(text);
  };
  for (const assertion of spec.assertions || []) {
    if (assertion.type === "status") {
      const ok = response.status === assertion.expect;
      note("status", ok, `状态码期望 ${assertion.expect}，实际 ${response.status}`);
    } else if (assertion.type === "bodyContains") {
      const ok = body.includes(assertion.expect);
      note("bodyContains", ok, ok ? "响应包含期望内容" : "响应正文未包含期望内容");
    } else if (assertion.type === "responseTime") {
      const ok = durationMs <= assertion.maxMs;
      note("responseTime", ok, ok ? `响应时间 ${durationMs} ms，未超过 ${assertion.maxMs} ms` : `响应时间 ${durationMs} ms，超过 ${assertion.maxMs} ms`);
    } else if (assertion.type === "header") {
      const actual = response.headers.get(assertion.name);
      const ok = actual === assertion.expect;
      const shown = SENSITIVE_HEADER.test(assertion.name) ? "[已隐藏]" : actual || "空";
      note("header", ok, ok ? `${assertion.name} 符合期望` : `${assertion.name} 实际 ${shown}`);
    } else {
      let parsed: unknown;
      try {
        parsed = body ? JSON.parse(body) : null;
      } catch {
        note("jsonPath", false, "响应不是 JSON");
        continue;
      }
      const read = readJsonPath(parsed, assertion.path);
      const ok = read.ok && valuesEqual(read.value, assertion.expect);
      note("jsonPath", ok, ok ? `${assertion.path} 符合期望` : read.ok ? `${assertion.path} 的值不符合期望` : read.error);
    }
  }
  return { failures, records };
}

async function readLimited(response: Response, maxBytes: number) {
  const rawLength = Number(response.headers.get("content-length"));
  const contentLength = Number.isFinite(rawLength) && rawLength >= 0 ? rawLength : null;
  const reader = response.body?.getReader();
  if (!reader) return { text: "", truncated: false, contentLength };
  const chunks: Uint8Array[] = [];
  let total = 0;
  let truncated = false;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    if (total + value.byteLength > maxBytes) {
      chunks.push(value.slice(0, Math.max(0, maxBytes - total)));
      truncated = true;
      await reader.cancel();
      break;
    }
    chunks.push(value);
    total += value.byteLength;
  }
  const merged = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0));
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { text: new TextDecoder().decode(merged), truncated, contentLength };
}
