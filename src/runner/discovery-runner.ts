import { challengeMessage, isLoopbackHost } from "@/lib/sandbox";
import { redactName, safePath, schemaSummary } from "@/lib/task-limits";
import { preferInstalledPlaywrightBrowsers } from "@/runner/playwright-browsers";
import { assertUrlShape } from "@/runner/ssrf";

const ACTION = /登录|注册|存款|充值|提款|提现|下注|投注|领取|提交|发送|login|signout|signup|register|deposit|withdraw|\bbet\b/i;
const STATIC_TYPE = new Set(["image", "stylesheet", "font", "media", "manifest", "script", "texttrack"]);
const STATIC_PATH = /\.(png|jpe?g|gif|webp|svg|ico|css|js|map|woff2?|ttf|eot)$/i;

export type DiscoveryFindingDraft = {
  method: string;
  path: string;
  queryNames: string[];
  sourcePage: string;
  requestType: string;
  contentType: string;
  statusCode: number | null;
  responseContentType: string;
  durationMs: number | null;
  schemaSummary: unknown;
  classification: "OBSERVED_READ_CANDIDATE" | "OBSERVED_MUTATION" | "INFERRED" | "UNKNOWN";
  hostNote: string;
  seenAt: Date;
};

export type DiscoveryPageDraft = { path: string; depth: number; visited: boolean; reason: string };

export type DiscoveryRunResult = {
  status: "PASSED" | "FAILED" | "CANCELLED" | "TIMEOUT";
  phase: string;
  errorMessage: string;
  emptyReason: string;
  pages: DiscoveryPageDraft[];
  findings: DiscoveryFindingDraft[];
  externalHosts: string[];
  observedTotal: number;
  staticFiltered: number;
  displayed: number;
  fetchCount: number;
  listenerReady: boolean;
  limitNote: string;
  omitted: string;
};

export async function runDiscovery(input: {
  baseUrl: string;
  startPath: string;
  maxPages: number;
  maxDepth: number;
  maxDurationMs: number;
  gapMs: number;
  shouldCancel: () => Promise<boolean>;
}): Promise<DiscoveryRunResult> {
  const started = Date.now();
  const pages: DiscoveryPageDraft[] = [];
  const findings = new Map<string, DiscoveryFindingDraft>();
  const externalHosts = new Set<string>();
  const seenRequests = new Set<unknown>();
  let observedTotal = 0;
  let staticFiltered = 0;
  let fetchCount = 0;
  let listenerReady = false;
  let base: URL;
  try {
    base = assertUrlShape(input.baseUrl);
  } catch {
    return finish({
      status: "FAILED",
      phase: "环境校验",
      errorMessage: "环境校验失败",
      emptyReason: "环境校验失败",
    });
  }
  const origin = base.origin;
  preferInstalledPlaywrightBrowsers();
  let playwright: typeof import("playwright");
  try {
    playwright = await import("playwright");
  } catch {
    return finish({
      status: "FAILED",
      phase: "浏览器启动",
      errorMessage: "浏览器启动失败",
      emptyReason: "浏览器启动失败",
    });
  }
  let browser: import("playwright").Browser | undefined;
  try {
    browser = await playwright.chromium.launch({ headless: true });
  } catch {
    return finish({
      status: "FAILED",
      phase: "浏览器启动",
      errorMessage: "浏览器启动失败",
      emptyReason: "浏览器启动失败",
    });
  }
  let stopped = "";
  try {
    const context = await browser.newContext({ storageState: undefined });
    try {
      await context.route("**/*", async (route) => {
        const request = route.request();
        let url: URL;
        try {
          url = new URL(request.url());
        } catch {
          await route.abort();
          return;
        }
        if (url.origin !== origin) {
          externalHosts.add(url.hostname);
          await route.abort();
          return;
        }
        noteRequest(request, url);
        if (!["GET", "HEAD"].includes(request.method())) {
          addFinding(request, url, null, "写请求已拦截，未发送，也不会重放", "OBSERVED_MUTATION");
          await route.abort();
          return;
        }
        await route.continue();
      });
      const page = await context.newPage();
      const pending: Promise<void>[] = [];
      page.on("request", (request) => {
        try {
          noteRequest(request, new URL(request.url()));
        } catch {
          externalHosts.add("无法解析");
        }
      });
      page.on("response", (response) => {
        pending.push(recordResponse(response).catch(() => undefined));
      });
      listenerReady = true;
      const queue: Array<{ path: string; depth: number }> = [{ path: normalizePath(input.startPath), depth: 0 }];
      const seen = new Set<string>();
      while (queue.length > 0 && pages.filter((item) => item.visited).length < input.maxPages) {
        if (Date.now() - started > input.maxDurationMs) {
          stopped = "已达到任务时长上限";
          break;
        }
        if (await input.shouldCancel()) {
          stopped = "用户停止";
          break;
        }
        const current = queue.shift();
        if (!current || seen.has(current.path)) continue;
        seen.add(current.path);
        const target = new URL(current.path.replace(/^\//, ""), `${origin}/`);
        if (target.origin !== origin || (!isLoopbackHost(target.hostname) && target.hostname !== base.hostname)) {
          externalHosts.add(target.hostname);
          pages.push({ path: current.path, depth: current.depth, visited: false, reason: "域名不在允许范围内" });
          continue;
        }
        try {
          await page.goto(target.toString(), { waitUntil: "domcontentloaded", timeout: 8000 });
        } catch (error) {
          pages.push({ path: current.path, depth: current.depth, visited: false, reason: navigationReason(error) });
          continue;
        }
        if (!page.url().startsWith(origin)) {
          try {
            externalHosts.add(new URL(page.url()).hostname);
          } catch {
            externalHosts.add("跳转域名");
          }
          pages.push({ path: current.path, depth: current.depth, visited: false, reason: "跳转到允许范围外的域名，已停止" });
          continue;
        }
        const text = await page.locator("body").innerText().catch(() => "");
        if (challengeMessage(200, text)) {
          pages.push({ path: current.path, depth: current.depth, visited: true, reason: "遇到验证码、登录或风控，已停止该分支" });
          continue;
        }
        await page.waitForLoadState("networkidle", { timeout: 3000 }).catch(() => undefined);
        pages.push({ path: safePath(new URL(page.url()).pathname), depth: current.depth, visited: true, reason: "" });
        if (current.depth >= input.maxDepth) continue;
        const links = await page.$$eval("a[href]", (nodes) => nodes.slice(0, 40).map((node) => ({
          href: node.getAttribute("href") || "",
          text: (node.textContent || "").trim().slice(0, 80),
        })));
        for (const link of links) {
          const decision = classifyLink(link.href, link.text, origin);
          if (decision.kind === "skip") {
            pages.push({ path: decision.path || safePath(link.href), depth: current.depth + 1, visited: false, reason: decision.reason });
            continue;
          }
          if (decision.kind === "external") {
            externalHosts.add(decision.host);
            continue;
          }
          if (!seen.has(decision.path)) queue.push({ path: decision.path, depth: current.depth + 1 });
        }
        await new Promise((resolve) => setTimeout(resolve, input.gapMs));
      }
      if (queue.length > 0 && !stopped && pages.filter((item) => item.visited).length >= input.maxPages) stopped = "已达到页面数量上限";
      await Promise.all(pending);
    } finally {
      await context.close().catch(() => undefined);
    }
  } finally {
    await browser.close().catch(() => undefined);
  }
  const visited = pages.some((page) => page.visited);
  if (stopped === "用户停止") {
    return finish({ status: "CANCELLED", phase: "采集", errorMessage: "用户停止", emptyReason: visited ? "" : "用户停止" });
  }
  if (!visited && /时长上限/.test(stopped)) {
    return finish({ status: "TIMEOUT", phase: "导航", errorMessage: "超时", emptyReason: "超时" });
  }
  if (!visited) {
    const timedOut = pages.some((page) => page.reason.includes("超时"));
    return finish({
      status: timedOut ? "TIMEOUT" : "FAILED",
      phase: "导航",
      errorMessage: timedOut ? "超时" : "导航失败",
      emptyReason: timedOut ? "超时" : "导航失败",
    });
  }
  const displayed = [...findings.values()].length;
  let emptyReason = "";
  if (!listenerReady || observedTotal === 0) emptyReason = "监听未工作";
  else if (displayed === 0 && staticFiltered > 0) emptyReason = "页面成功打开但无请求记录";
  else if (displayed === 0) emptyReason = "目标页面没发请求";
  return finish({
    status: "PASSED",
    phase: "完成",
    errorMessage: "",
    emptyReason,
    limitNote: stopped,
  });

  function noteRequest(request: import("playwright").Request, url: URL) {
    if (seenRequests.has(request)) return;
    seenRequests.add(request);
    if (url.origin !== origin) {
      externalHosts.add(url.hostname);
      return;
    }
    observedTotal += 1;
    if (isStatic(request.resourceType(), url.pathname)) staticFiltered += 1;
    if (request.resourceType() === "xhr" || request.resourceType() === "fetch") fetchCount += 1;
  }

  function addFinding(
    request: import("playwright").Request,
    url: URL,
    response: import("playwright").Response | null,
    hostNote: string,
    classification: DiscoveryFindingDraft["classification"],
    summary: unknown = "未生成摘要",
  ) {
    const method = request.method().toUpperCase();
    const path = safePath(url.pathname);
    const key = `${classification}:${method}:${path}`;
    if (findings.has(key)) return;
    const timing = request.timing();
    const durationMs = timing.responseEnd > 0 ? Math.round(timing.responseEnd) : null;
    const responseType = response?.headers()["content-type"]?.split(";")[0]?.trim() || "";
    findings.set(key, {
      method,
      path,
      queryNames: queryNames(url),
      sourcePage: sourcePath(response?.frame().url() || "", normalizePath(input.startPath)),
      requestType: request.resourceType(),
      contentType: responseType,
      statusCode: response?.status() ?? null,
      responseContentType: responseType,
      durationMs,
      schemaSummary: summary,
      classification,
      hostNote,
      seenAt: new Date(),
    });
  }

  async function recordResponse(response: import("playwright").Response) {
    const request = response.request();
    const url = new URL(response.url());
    if (url.origin !== origin) {
      externalHosts.add(url.hostname);
      return;
    }
    noteRequest(request, url);
    if (isStatic(request.resourceType(), url.pathname)) return;
    if (!["GET", "HEAD"].includes(request.method())) return;
    const summary = await readSchema(response);
    const type = request.resourceType();
    const hostNote = type === "document"
      ? "文档导航。页面打开时产生，未判定为只读接口。"
      : "页面加载时观察到的请求。未因 GET 或 HEAD 判定为只读。";
    addFinding(request, url, response, hostNote, "OBSERVED_READ_CANDIDATE", summary);
  }

  function finish(partial: { status: DiscoveryRunResult["status"]; phase: string; errorMessage: string; emptyReason: string; limitNote?: string }): DiscoveryRunResult {
    const rows = [...findings.values()];
    return {
      limitNote: "",
      ...partial,
      pages,
      findings: rows,
      externalHosts: [...externalHosts],
      observedTotal,
      staticFiltered,
      displayed: rows.length,
      fetchCount,
      listenerReady,
      omitted: "未保存请求头、Cookie、Token、请求体、响应体、查询参数值或个人和财务数据。静态资源已计数但默认不展示。这不是完整 API 文档。",
    };
  }
}

function isStatic(type: string, pathname: string) {
  return STATIC_TYPE.has(type) || STATIC_PATH.test(pathname) || pathname.toLowerCase().includes("favicon");
}

async function readSchema(response: import("playwright").Response) {
  const responseType = response.headers()["content-type"] || "";
  if (!responseType.includes("json")) return "未生成摘要";
  const text = (await response.text().catch(() => "")).slice(0, 32_768);
  try {
    const summary = schemaSummary(JSON.parse(text));
    return summary ?? "未生成摘要";
  } catch {
    return "未生成摘要";
  }
}

function navigationReason(error: unknown) {
  const text = error instanceof Error ? error.message : "";
  if (/timeout/i.test(text)) return "超时";
  return "导航失败";
}

function queryNames(url: URL) {
  return [...new Set([...url.searchParams.keys()].map(redactName))].slice(0, 20);
}

function sourcePath(raw: string, fallback: string) {
  if (!raw || raw.startsWith("about:")) return fallback;
  try {
    return safePath(new URL(raw).pathname);
  } catch {
    return fallback;
  }
}

function normalizePath(path: string) {
  const text = path.trim();
  if (!text.startsWith("/") || text.includes("://") || text.startsWith("//")) return "/";
  return safePath(text);
}

function classifyLink(href: string, text: string, origin: string) {
  if (!href || href.startsWith("#") || href.startsWith("javascript:") || href.startsWith("mailto:")) {
    return { kind: "skip" as const, path: "", reason: "不是普通导航链接", host: "" };
  }
  if (ACTION.test(`${text} ${href}`)) return { kind: "skip" as const, path: safePath(href), reason: "会改变状态或进入登录注册，已跳过", host: "" };
  let url: URL;
  try {
    url = new URL(href, `${origin}/`);
  } catch {
    return { kind: "skip" as const, path: "", reason: "链接无法解析", host: "" };
  }
  if (url.origin !== origin) return { kind: "external" as const, path: "", reason: "", host: url.hostname };
  return { kind: "follow" as const, path: safePath(url.pathname), reason: "", host: "" };
}
