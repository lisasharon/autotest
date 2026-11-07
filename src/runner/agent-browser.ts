import { mkdir } from "node:fs/promises";
import path from "node:path";
import { artifactDir } from "@/lib/config";
import { ApiError } from "@/lib/errors";
import { redactSecrets } from "@/lib/agent/redact";
import { preferInstalledPlaywrightBrowsers } from "@/runner/playwright-browsers";

export function resolveBrowserTarget(baseUrl: string, requestPath: string) {
  let base: URL;
  try {
    base = new URL(baseUrl);
  } catch {
    throw new ApiError(400, "环境地址不合法");
  }
  const route = (requestPath || "/").trim();
  if (!route.startsWith("/") || route.startsWith("//") || route.includes("://") || route.includes("\\")) {
    throw new ApiError(400, "页面路径必须是所选环境内的相对路径");
  }
  const target = new URL(route, base);
  if (target.origin !== base.origin) throw new ApiError(400, "只能打开所选环境的页面");
  return target.toString();
}

export async function inspectPage(options: { url: string; taskId: string }) {
  const started = Date.now();
  preferInstalledPlaywrightBrowsers();
  let playwright: typeof import("playwright");
  try {
    playwright = await import("playwright");
  } catch {
    throw new ApiError(500, "本机没有可用的 Playwright。请先安装项目依赖。");
  }
  let browser: Awaited<ReturnType<typeof playwright.chromium.launch>> | null = null;
  try {
    browser = await playwright.chromium.launch({ headless: true });
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(redactSecrets(error.message)));
    page.on("console", (message) => {
      if (message.type() === "error") errors.push(redactSecrets(message.text()));
    });
    await page.goto(options.url, { waitUntil: "domcontentloaded", timeout: 15000 });
    const landed = page.url();
    if (new URL(landed).origin !== new URL(options.url).origin) {
      return {
        title: "",
        filename: "",
        errors: errors.slice(0, 20),
        redirected: true,
        durationMs: Date.now() - started,
      };
    }
    const title = (await page.title()).slice(0, 120);
    const dir = path.resolve(artifactDir(), "agent");
    await mkdir(dir, { recursive: true });
    const filename = `agent-${options.taskId}.png`;
    const file = path.resolve(dir, filename);
    if (!file.startsWith(`${dir}${path.sep}`)) throw new ApiError(400, "截图路径无效");
    await page.screenshot({ path: file, fullPage: false });
    return { title, filename, errors: errors.slice(0, 20), redirected: false, durationMs: Date.now() - started };
  } catch (error) {
    if (error instanceof ApiError) throw error;
    const message = error instanceof Error ? error.message : "浏览器检查失败";
    if (/Executable doesn't exist|browserType\.launch/i.test(message)) {
      throw new ApiError(400, "本机还没有安装 Playwright 浏览器。在项目目录执行 npx playwright install chromium 后再试。");
    }
    throw new ApiError(502, `浏览器检查失败：${redactSecrets(message).slice(0, 300)}`);
  } finally {
    await browser?.close().catch(() => undefined);
  }
}
