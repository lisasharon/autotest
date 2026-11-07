import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { chromium } from "playwright";

const baseUrl = required("TARGET_ORIGIN");
const lobbyPath = process.env.LOBBY_PATH || "/casino";
const categoryPath = required("CATEGORY_PATH");
const settleMs = boundedInt(process.env.SETTLE_MS, 5000, 1000, 15000);
const maxBodyBytes = boundedInt(process.env.MAX_JSON_BYTES, 2_000_000, 1024, 5_000_000);
const outputPath = process.env.OUTPUT_PATH || path.resolve("data", `json-response-inventory-${new Date().toISOString().replaceAll(":", "-")}.json`);

const origin = new URL(baseUrl).origin;
const pagesToVisit = [
  { label: "大厅", path: lobbyPath },
  { label: "分类查看全部", path: categoryPath },
];
for (const item of pagesToVisit) assertSameOrigin(origin, item.path);

const records = new Map();
const pageTextEvidence = [];
const pending = new Set();
let currentPageLabel = "未归属页面";
const browser = await chromium.launch({ headless: false });

try {
  // 新建干净上下文：不加载本机 Cookie、登录态或保存的账号信息。
  const context = await browser.newContext({ acceptDownloads: false });
  const page = await context.newPage();

  page.on("response", (response) => {
    const task = recordJsonResponse(response, currentPageLabel).catch(() => undefined);
    pending.add(task);
    void task.finally(() => pending.delete(task));
  });

  for (const target of pagesToVisit) {
    currentPageLabel = target.label;
    const url = new URL(target.path, origin);
    console.log(`打开${target.label}: ${safeUrl(url)}`);
    const response = await page.goto(url.toString(), { waitUntil: "domcontentloaded", timeout: 45_000 });
    if (new URL(page.url()).origin !== origin) {
      throw new Error(`${target.label} 导航离开了配置的站点，已停止；没有继续访问跳转目标。`);
    }
    await page.waitForTimeout(settleMs);
    const visibleText = await page.locator("body").innerText().catch(() => "");
    pageTextEvidence.push({
      page: target.label,
      url: safeUrl(new URL(page.url())),
      navigationStatus: response?.status() ?? null,
      displayedCountText: extractDisplayedCount(visibleText),
      checkedAt: new Date().toISOString(),
    });
  }

  await Promise.allSettled([...pending]);
  const report = {
    generatedAt: new Date().toISOString(),
    scope: pagesToVisit.map(({ label, path: pagePath }) => ({ page: label, url: safeUrl(new URL(pagePath, origin)) })),
    behavior: "仅打开配置的两个页面并被动观察其正常加载请求；未点击游戏、分类、加载更多、表单或其他页面控件；未重放请求。",
    privacy: "未保存响应原文、请求头、Cookie、Authorization、Token、查询参数值或页面完整文本。URL 仅保留路径及查询参数名称；敏感路径片段已脱敏。",
    limits: { settleMs, maxJsonBytes: maxBodyBytes, oversizedJson: "只记录元数据，不读取响应体" },
    pages: pageTextEvidence,
    jsonResponses: [...records.values()].sort((a, b) => a.url.localeCompare(b.url)),
  };
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
  console.log(`完成：记录 ${report.jsonResponses.length} 个 JSON 响应摘要。`);
  console.log(`输出文件：${outputPath}`);
} finally {
  await browser.close();
}

async function recordJsonResponse(response, sourcePage) {
  const headers = await response.allHeaders().catch(() => ({}));
  const contentType = headers["content-type"] || "";
  if (!isJsonContentType(contentType)) return;

  const url = new URL(response.url());
  const request = response.request();
  let topLevelFields = [];
  let arrayLengths = {};
  let bodyNote = "已解析 JSON 结构；未保存原文";
  const declaredLength = Number(headers["content-length"] || 0);

  if (declaredLength > maxBodyBytes) {
    bodyNote = `响应超过 ${maxBodyBytes} 字节上限，未读取响应体`;
  } else {
    try {
      // 响应体只在内存中用于提取结构；永远不写入日志或文件。
      const bytes = await response.body();
      if (bytes.byteLength > maxBodyBytes) {
        bodyNote = `响应超过 ${maxBodyBytes} 字节上限，未解析响应体`;
      } else {
        const value = JSON.parse(bytes.toString("utf8"));
        if (Array.isArray(value)) {
          topLevelFields = ["<root-array>"];
          arrayLengths["<root-array>"] = value.length;
        } else if (value && typeof value === "object") {
          topLevelFields = Object.keys(value).slice(0, 100);
          arrayLengths = Object.fromEntries(topLevelFields
            .filter((key) => Array.isArray(value[key]))
            .map((key) => [key, value[key].length]));
        } else {
          topLevelFields = [`<${value === null ? "null" : typeof value}>`];
        }
      }
    } catch {
      bodyNote = "Content-Type 标记为 JSON，但响应无法解析或读取失败；未保存响应原文";
    }
  }

  const item = {
    url: safeUrl(url),
    method: request.method(),
    status: response.status(),
    contentType: contentType.split(";")[0].slice(0, 100),
    sourcePage,
    topLevelFields,
    arrayLengths,
    bodyNote,
  };
  // 合并两页间完全相同的 endpoint/method/status，保留来源页面列表。
  const key = `${item.method}|${item.url}|${item.status}|${item.contentType}`;
  const existing = records.get(key);
  if (existing) {
    existing.sourcePages = [...new Set([...(existing.sourcePages || [existing.sourcePage]), sourcePage])];
  } else {
    records.set(key, { ...item, sourcePages: [sourcePage] });
  }
}

function safeUrl(url) {
  const segments = url.pathname.split("/").map((segment, index, all) => {
    const prior = all[index - 1] || "";
    if (/\d{4,}/.test(segment) && /user|member|account|order|session|token|auth|payment|transaction/i.test(prior)) return "[REDACTED]";
    if (/^(?:\d{4,}|[a-f0-9]{8}-[a-f0-9-]{20,}|[A-Za-z0-9_-]{24,})$/i.test(segment)) return "[REDACTED]";
    if (/@|%40|%2f|%3a/i.test(segment)) return "[REDACTED]";
    return segment;
  }).join("/");
  const names = [...new Set([...url.searchParams.keys()])].slice(0, 30);
  const query = names.length ? `?${names.map((name) => `${encodeURIComponent(name)}=[REDACTED]`).join("&")}` : "";
  return `${url.origin}${segments}${query}`;
}

function extractDisplayedCount(text) {
  const matches = text.match(/.{0,24}(?:已显示|已展示|显示|Showing|Displayed)\s*\d+\s*(?:\/|of|／)\s*\d+\s*(?:个|款|条|游戏)?/gi) || [];
  return [...new Set(matches.map((item) => item.replace(/\s+/g, " ").trim().slice(0, 100)))].slice(0, 5);
}

function isJsonContentType(contentType) {
  return /(?:application|text)\/(?:[^;]+\+)?json\b/i.test(contentType);
}

function assertSameOrigin(expectedOrigin, pathOrUrl) {
  const url = new URL(pathOrUrl, expectedOrigin);
  if (url.origin !== expectedOrigin || !["http:", "https:"].includes(url.protocol)) {
    throw new Error(`只允许配置目标站点同源页面：${pathOrUrl}`);
  }
}

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`请设置环境变量 ${name}`);
  return value;
}

function boundedInt(value, fallback, min, max) {
  const number = Number(value ?? fallback);
  if (!Number.isInteger(number)) return fallback;
  return Math.min(max, Math.max(min, number));
}
