import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { artifactDir, intEnv } from "@/lib/config";
import { ApiError } from "@/lib/errors";
import { redactText } from "@/lib/logger";
import { challengeMessage, isLoopbackHost } from "@/lib/sandbox";
import { riskyAutomationText } from "@/lib/safety";
import { acquireSandboxSlot } from "@/runner/sandbox-limit";
import type { UiSpec } from "@/lib/validators";
import { preferInstalledPlaywrightBrowsers } from "@/runner/playwright-browsers";
import { assertUrlShape, isBlockedAddress } from "@/runner/ssrf";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export type UiOutcome = {
  status: "PASSED" | "FAILED" | "CANCELLED" | "TIMEOUT";
  durationMs: number;
  errorMessage?: string;
  outputSummary: string;
  log: string;
  browser: string;
  files?: Array<{ filename: string; contentType: string; storagePath: string; sizeBytes: number }>;
};

let uiActive = 0;

export async function runUiCase(
  spec: UiSpec,
  environment: { baseUrl: string; variables: Record<string, string> },
  options: {
    runId: string;
    resultId: string;
    timeoutMs: number;
    shouldCancel: () => Promise<boolean>;
    clearance?: { kind: "LOCAL" | "SANDBOX" | "PRODUCTION"; maxConcurrency?: number; minIntervalMs?: number };
  },
): Promise<UiOutcome> {
  const started = Date.now();
  const lines: string[] = [];
  const risky = [spec.path, ...spec.steps.map((step) => JSON.stringify(step))].join(" ");
  if (riskyAutomationText(risky) && options.clearance?.kind !== "SANDBOX") {
    return fail(started, lines, "资金相关操作只能在管理员启用且已备齐的沙箱环境执行");
  }
  const limit = intEnv("UI_MAX_CONCURRENCY", 1);
  const waitStart = Date.now();
  while (uiActive >= limit) {
    if (await options.shouldCancel()) return cancelled(Date.now() - started, lines);
    if (Date.now() - waitStart > 20000) return fail(started, lines, "UI 执行并发已满");
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  uiActive += 1;
  try {
    return await runOnce(spec, environment, options, lines, started);
  } finally {
    uiActive -= 1;
  }
}

async function runOnce(
  spec: UiSpec,
  environment: { baseUrl: string; variables: Record<string, string> },
  options: {
    runId: string;
    resultId: string;
    timeoutMs: number;
    shouldCancel: () => Promise<boolean>;
    clearance?: { kind: "LOCAL" | "SANDBOX" | "PRODUCTION"; maxConcurrency?: number; minIntervalMs?: number };
  },
  lines: string[],
  started: number,
): Promise<UiOutcome> {
  const retries = spec.retries ?? 0;
  let last = await attempt(spec, environment, options, lines, started);
  if (last.status === "FAILED" && retries > 0) {
    lines.push("失败后重试 1 次");
    last = await attempt(spec, environment, options, lines, started);
  }
  return last;
}

async function attempt(
  spec: UiSpec,
  environment: { baseUrl: string; variables: Record<string, string> },
  options: {
    runId: string;
    resultId: string;
    timeoutMs: number;
    shouldCancel: () => Promise<boolean>;
    clearance?: { kind: "LOCAL" | "SANDBOX" | "PRODUCTION"; maxConcurrency?: number; minIntervalMs?: number };
  },
  lines: string[],
  started: number,
): Promise<UiOutcome> {
  preferInstalledPlaywrightBrowsers();
  let playwright: typeof import("playwright");
  try {
    playwright = await import("playwright");
  } catch {
    return fail(started, lines, "Playwright 未安装，UI 执行器无法启动浏览器");
  }
  const timeoutMs = Math.min(spec.timeoutMs ?? intEnv("RUNNER_DEFAULT_TIMEOUT_MS", 10000), options.timeoutMs, 60000);
  const browser = await playwright.chromium.launch({ headless: true });
  const version = browser.version();
  lines.push(`浏览器 Chromium ${version}`);
  const context = await browser.newContext();
  const tracePath = await traceFile(options.runId, options.resultId);
  await context.tracing.start({ screenshots: true, snapshots: true });
  const page = await context.newPage();
  page.setDefaultTimeout(timeoutMs);
  const consoleErrors: string[] = [];
  page.on("pageerror", (error) => consoleErrors.push(error.message.slice(0, 200)));
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text().slice(0, 200));
  });
  let screenshot: Buffer | undefined;
  let release: () => void = () => undefined;
  try {
    const start = joinUrl(environment.baseUrl, spec.path);
    if (!isLoopbackHost(start.hostname) && options.clearance?.kind !== "SANDBOX") {
      return finish(browser, context, tracePath, screenshot, started, lines, "FAILED", "该地址必须由管理员启用为沙箱，并完成接口契约和测试账号配置后才能执行", version, consoleErrors, options.runId, options.resultId);
    }
    if (options.clearance?.kind === "SANDBOX") {
      release = await acquireSandboxSlot(start.origin, options.clearance.maxConcurrency || 1, options.clearance.minIntervalMs || 1000, options.shouldCancel);
    }
    await assertResolved(start);
    lines.push(`打开 ${start.origin}${start.pathname}`);
    await page.goto(start.toString(), { waitUntil: "domcontentloaded" });
    for (const step of spec.steps) {
      if (await options.shouldCancel()) return finish(browser, context, tracePath, screenshot, started, lines, "CANCELLED", "执行已取消", version, consoleErrors, options.runId, options.resultId);
      if (Date.now() - started > options.timeoutMs) return finish(browser, context, tracePath, screenshot, started, lines, "TIMEOUT", "用例执行超时", version, consoleErrors, options.runId, options.resultId);
      if (step.action === "goto") {
        const next = joinUrl(environment.baseUrl, step.path);
        await assertResolved(next);
        lines.push(`进入 ${next.pathname}`);
        await page.goto(next.toString(), { waitUntil: "domcontentloaded" });
      } else if (step.action === "click") {
        lines.push(`点击 ${step.by} ${step.name}`);
        const role = step.role === "button" || step.role === "heading" || step.role === "textbox" ? step.role : "link";
        const target = step.by === "testid"
          ? page.getByTestId(step.name)
          : step.by === "role"
            ? page.getByRole(role, { name: step.name })
            : page.getByText(step.name);
        await target.first().click();
      } else if (step.action === "fill") {
        const value = resolveFill(step.value, environment.variables, spec.accountRef);
        lines.push(`填写 ${step.testid}`);
        await page.getByTestId(step.testid).fill(value);
      } else {
        lines.push(`核对 ${step.name}`);
        const target = step.by === "testid" ? page.getByTestId(step.name) : page.getByText(step.name);
        await target.first().waitFor();
        const text = await target.first().innerText();
        if (!text.includes(step.expect)) throw new Error(`未看到期望文字`);
      }
    }
    const pageText = await page.locator("body").innerText().catch(() => "");
    const challenge = challengeMessage(200, pageText);
    if (challenge) {
      screenshot = await page.screenshot({ fullPage: true });
      return finish(browser, context, tracePath, screenshot, started, lines, "FAILED", challenge, version, consoleErrors, options.runId, options.resultId);
    }
    screenshot = await page.screenshot({ fullPage: true });
    lines.push("步骤完成");
    if (consoleErrors.length) lines.push(`控制台错误 ${consoleErrors.length} 条`);
    return finish(browser, context, tracePath, screenshot, started, lines, "PASSED", undefined, version, consoleErrors, options.runId, options.resultId);
  } catch (error) {
    try {
      screenshot = await page.screenshot({ fullPage: true });
    } catch {
      screenshot = undefined;
    }
    const message = error instanceof Error ? error.message : "UI 步骤失败";
    if (/timeout/i.test(message)) return finish(browser, context, tracePath, screenshot, started, lines, "TIMEOUT", "用例执行超时", version, consoleErrors, options.runId, options.resultId);
    return finish(browser, context, tracePath, screenshot, started, lines, "FAILED", message, version, consoleErrors, options.runId, options.resultId);
  } finally {
    release();
  }
}

async function finish(
  browser: { close: () => Promise<void> },
  context: { tracing: { stop: (options: { path: string }) => Promise<void> }; close: () => Promise<void> },
  tracePath: string,
  screenshot: Buffer | undefined,
  started: number,
  lines: string[],
  status: UiOutcome["status"],
  errorMessage: string | undefined,
  browserVersion: string,
  consoleErrors: string[],
  runId: string,
  resultId: string,
): Promise<UiOutcome> {
  const files: NonNullable<UiOutcome["files"]> = [];
  try {
    await context.tracing.stop({ path: tracePath });
    const { stat } = await import("node:fs/promises");
    const size = (await stat(tracePath)).size;
    files.push({
      filename: "trace.zip",
      contentType: "application/zip",
      storagePath: `${runId}/${resultId}.trace.zip`,
      sizeBytes: size,
    });
  } catch {
    lines.push("trace 保存失败");
  }
  if (screenshot) {
    const relative = `${runId}/${resultId}.png`;
    const root = path.resolve(artifactDir());
    const full = path.resolve(root, relative);
    if (full.startsWith(root + path.sep)) {
      await writeFile(full, screenshot);
      files.push({
        filename: "screenshot.png",
        contentType: "image/png",
        storagePath: relative,
        sizeBytes: screenshot.byteLength,
      });
    }
  }
  await context.close().catch(() => undefined);
  await browser.close().catch(() => undefined);
  if (errorMessage) lines.push(errorMessage.slice(0, 300));
  const summary = redactText([`浏览器 Chromium ${browserVersion}`, ...consoleErrors.slice(0, 5)].join("\n")).slice(0, 2000);
  return {
    status,
    durationMs: Date.now() - started,
    errorMessage: errorMessage ? redactText(errorMessage).slice(0, 500) : undefined,
    outputSummary: summary,
    log: redactText(lines.join("\n")).slice(0, 8000),
    browser: `Chromium ${browserVersion}`,
    files,
  };
}

function resolveFill(value: string, variables: Record<string, string>, accountRef?: string) {
  const match = value.match(/^\{\{\s*([A-Za-z0-9_]+)\s*\}\}$/);
  if (!match) {
    if (/password|passwd|token|secret/i.test(value)) throw new Error("步骤里不能写明文密码或密钥");
    return value;
  }
  const name = match[1] === "account" && accountRef ? accountRef : match[1];
  if (!(name in variables)) throw new Error(`环境未配置变量 ${name}`);
  return variables[name];
}

function joinUrl(baseUrl: string, relative: string) {
  if (!relative.startsWith("/") || relative.includes("://") || relative.startsWith("//")) {
    throw new ApiError(400, "UI 地址必须是相对路径");
  }
  const base = assertUrlShape(baseUrl);
  const joined = new URL(relative.replace(/^\//, ""), `${base.origin}${base.pathname.replace(/\/$/, "")}/`);
  const url = assertUrlShape(joined.toString());
  if (url.origin !== base.origin) throw new ApiError(400, "目标地址超出已配置环境");
  return url;
}

async function assertResolved(url: URL) {
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const addresses = isIP(host) ? [host] : (await lookup(host, { all: true })).map((item) => item.address);
  if (addresses.some((address) => isBlockedAddress(address))) throw new ApiError(400, "禁止访问该网络地址");
}

async function traceFile(runId: string, resultId: string) {
  const relative = path.join(runId, `${resultId}.trace.zip`);
  const root = path.resolve(artifactDir());
  const full = path.resolve(root, relative);
  if (!full.startsWith(root + path.sep)) throw new Error("附件路径越界");
  await mkdir(path.dirname(full), { recursive: true });
  return full;
}

function fail(started: number, lines: string[], message: string): UiOutcome {
  lines.push(message);
  return { status: "FAILED", durationMs: Date.now() - started, errorMessage: message, outputSummary: "", log: lines.join("\n"), browser: "" };
}

function cancelled(durationMs: number, lines: string[]): UiOutcome {
  lines.push("执行已取消");
  return { status: "CANCELLED", durationMs, errorMessage: "执行已取消", outputSummary: "", log: lines.join("\n"), browser: "" };
}
