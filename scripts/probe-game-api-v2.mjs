import { writeFile } from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { chromium } from "playwright";

const origin = new URL(required("TARGET_ORIGIN")).origin;
const lobbyPath = process.env.LOBBY_PATH || "/casino";
const categoryPath = process.env.CATEGORY_PATH || "/casino/category/popular";
const settleMs = boundedInt(process.env.SETTLE_MS, 5000, 1000, 15000);
const maxResponseBytes = boundedInt(process.env.MAX_JSON_BYTES, 2_000_000, 1024, 5_000_000);
const outputPath = path.resolve(process.env.OUTPUT_PATH || `/tmp/game-api-probe-v2-${new Date().toISOString().replaceAll(":", "-")}.json`);
if (!outputPath.startsWith("/tmp/")) throw new Error("结果文件必须写入 /tmp，避免把探针结果加入仓库。");
assertSameOrigin(origin, lobbyPath);
assertSameOrigin(origin, categoryPath);

const apiResponses = [];
const requests = [];
const pageCounts = [];
const pending = new Set();
const requestRows = new WeakMap();
let activePageLabel = "未归属页面";
let sequence = 0;
const browser = await chromium.launch({ headless: false });

try {
  // 全新上下文，不读取本机 Cookie、登录态或存储的账号信息。
  const context = await browser.newContext();
  const page = await context.newPage();
  await context.route("**/*", async (route) => {
    const request = route.request();
    if (request.isNavigationRequest() && new URL(request.url()).origin !== origin) {
      await route.abort("blockedbyclient");
      return;
    }
    await route.continue();
  });

  page.on("request", (request) => {
    const url = new URL(request.url());
    if (!url.pathname.includes("/game/api/")) return;
    const row = {
      sequence: ++sequence,
      page: activePageLabel,
      method: request.method(),
      url: safeUrl(url),
      startedAt: new Date().toISOString(),
      requestBody: request.method() === "POST" ? summarizeRequestBody(request.postData()) : null,
      status: null,
      responseContentType: "",
      responseArrays: [],
      responseMetaFields: [],
      responseArrayScalarFieldStats: [],
      responseNote: "等待响应",
    };
    requests.push(row);
    requestRows.set(request, row);
  });

  page.on("response", (response) => {
    const task = captureResponse(response).catch(() => undefined);
    pending.add(task);
    void task.finally(() => pending.delete(task));
  });

  activePageLabel = "大厅";
  await openPage(page, lobbyPath);
  await page.waitForTimeout(settleMs);
  const lobbyLinks = await collectLobbyLinks(page, origin);
  const lobbySnapshot = await pageSnapshot(page, "大厅");
  pageCounts.push(lobbySnapshot);

  activePageLabel = "分类查看全部";
  await openPage(page, categoryPath);
  await page.waitForTimeout(settleMs);
  const loadMoreSteps = [];
  for (let index = 0; index < 2; index += 1) {
    const before = await pageSnapshot(page, `分类页·第${index + 1}次操作前`);
    const firstCard = await firstGameCardHandle(page);
    const requestStartSequence = sequence;
    const action = await triggerOneLoadMore(page);
    await page.waitForTimeout(settleMs);
    const after = await pageSnapshot(page, `分类页·第${index + 1}次操作后`);
    const firstFingerprint = before.firstCard;
    const hasRecognizedFirstCard = Boolean(firstCard && firstFingerprint);
    const sameNodeConnected = hasRecognizedFirstCard ? await firstCard.evaluate((node) => node.isConnected).catch(() => false) : null;
    const fingerprintStillPresent = hasRecognizedFirstCard ? await cardFingerprintExists(page, firstFingerprint) : null;
    await flushPending();
    const triggered = requests.filter((item) => item.sequence > requestStartSequence);
    loadMoreSteps.push({
      action,
      before: { displayedCountText: before.displayedCountText, selectorCardNodeCount: before.selectorCardNodeCount, fallbackCardNodeCount: before.fallbackCardNodeCount, firstCard: before.firstCard },
      after: { displayedCountText: after.displayedCountText, selectorCardNodeCount: after.selectorCardNodeCount, fallbackCardNodeCount: after.fallbackCardNodeCount },
      firstCardStillConnectedAsSameDomNode: sameNodeConnected,
      firstCardFingerprintStillPresent: fingerprintStillPresent,
      afterSnapshot: { selectorCardNodeCount: after.selectorCardNodeCount, fallbackCardNodeCount: after.fallbackCardNodeCount, hasAnchorGameCard: after.hasAnchorGameCard },
      triggeredGameApiRequests: triggered.map(({ sequence: _sequence, ...item }) => ({ path: new URL(item.url).pathname, method: item.method, requestBody: item.requestBody, status: item.status, responseArrays: item.responseArrays, responseNote: item.responseNote })),
    });
    pageCounts.push(before, after);
  }

  await flushPending();
  const triggeredCount = loadMoreSteps.reduce((sum, step) => sum + step.triggeredGameApiRequests.length, 0);
  const report = {
    generatedAt: new Date().toISOString(),
    scope: [
      { page: "大厅", url: safeUrl(new URL(lobbyPath, origin)) },
      { page: "分类查看全部", url: safeUrl(new URL(categoryPath, origin)) },
    ],
    behavior: "仅导航到两个配置页面并被动观察页面正常请求；分类页最多执行两次加载更多或滚动动作，每次后等待 settle。未点击游戏、表单、登录、存款、提款、投注或活动控件；未重放请求。",
    privacy: "未保存响应原文、请求头、认证凭据、会话信息或非分页请求体字段值。URL 查询值全部脱敏；敏感路径片段脱敏。响应体只在内存中用于提取结构摘要。",
    limits: { settleMs, maxResponseBytes, maxLoadMoreActions: 2 },
    lobbyCategoryLinks: lobbyLinks.categoryEntranceLinks,
    lobbyViewAllLinks: lobbyLinks.viewAllLinks,
    lobbyLinkPatternStats: lobbySnapshot.linkPatternStats,
    hasAnchorGameCard: lobbySnapshot.hasAnchorGameCard,
    notes: buildNotes({ lobbySnapshot, categorySnapshot: loadMoreSteps.at(-1)?.afterSnapshot, loadMoreSteps, apiResponses }),
    pageCounts,
    gameApiJsonResponses: apiResponses,
    controlledLoadMore: { steps: loadMoreSteps },
  };

  const auditRedactionCount = auditSensitiveValues(report);
  report.notes.auditRedactionCount = auditRedactionCount;
  await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
  console.log(`探针完成：game API JSON ${apiResponses.length} 条；受控动作后新请求 ${triggeredCount} 条。`);
  console.log(`结果文件：${outputPath}`);
} finally {
  await browser.close();
}

async function openPage(page, pagePath) {
  const response = await page.goto(new URL(pagePath, origin).toString(), { waitUntil: "domcontentloaded", timeout: 45_000 });
  if (new URL(page.url()).origin !== origin) throw new Error("页面跳转离开目标站点，探针停止。");
  return response;
}

async function captureResponse(response) {
  const url = new URL(response.url());
  if (!url.pathname.includes("/game/api/")) return;
  const headers = await response.allHeaders().catch(() => ({}));
  const contentType = String(headers["content-type"] || "");
  const request = response.request();
  const requestRow = requestRows.get(request);
  if (requestRow) {
    requestRow.status = response.status();
    requestRow.responseContentType = contentType.split(";")[0].slice(0, 100);
  }
  if (!/(?:application|text)\/(?:[^;]+\+)?json\b/i.test(contentType)) return;

  const row = {
    page: requestRow?.page || activePageLabel,
    method: request.method(),
    url: safeUrl(url),
    status: response.status(),
    contentType: contentType.split(";")[0].slice(0, 100),
    requestBody: requestRow?.requestBody || null,
    topLevelFields: [],
    arrays: [],
    metaFields: [],
    arrayScalarFieldStats: [],
    bodyNote: "已提取 JSON 结构，未保存响应原文",
  };
  const declaredSize = Number(headers["content-length"] || 0);
  if (declaredSize > maxResponseBytes) {
    row.bodyNote = `响应超过 ${maxResponseBytes} 字节上限，未读取响应体`;
  } else {
    try {
      const bytes = await response.body();
      if (bytes.byteLength > maxResponseBytes) {
        row.bodyNote = `响应超过 ${maxResponseBytes} 字节上限，未解析响应体`;
      } else {
        const payload = JSON.parse(bytes.toString("utf8"));
        const structure = inspectJsonStructure(payload);
        row.topLevelFields = structure.topLevelFields;
        row.arrays = structure.arrays;
        row.metaFields = structure.metaFields;
        row.arrayScalarFieldStats = structure.arrayScalarFieldStats;
      }
    } catch {
      row.bodyNote = "响应无法读取或解析为 JSON；未保存响应原文";
    }
  }
  apiResponses.push(row);
  if (requestRow) {
    requestRow.status = row.status;
    requestRow.responseContentType = row.contentType;
    requestRow.responseArrays = row.arrays;
    requestRow.responseMetaFields = row.metaFields;
    requestRow.responseArrayScalarFieldStats = row.arrayScalarFieldStats;
    requestRow.responseNote = row.bodyNote;
  }
}

function inspectJsonStructure(root) {
  const arraysByPath = new Map();
  const metaFields = [];
  const scalarStats = new Map();
  const visited = { nodes: 0, truncated: false };
  function visit(value, pathName, depth) {
    if (value === null || typeof value !== "object" || visited.truncated) return;
    if (visited.nodes >= 200_000) {
      visited.truncated = true;
      return;
    }
    visited.nodes += 1;
    if (depth > 16) return;
    if (Array.isArray(value)) {
      const normalizedPath = redactFieldPath(normalizeArrayPath(pathName));
      const existing = arraysByPath.get(normalizedPath) || { path: normalizedPath, lengths: new Set(), totalElements: 0, occurrences: 0, firstElementFields: objectKeys(value[0]).map(redactFieldName) };
      existing.lengths.add(value.length);
      existing.totalElements += value.length;
      existing.occurrences += 1;
      if (existing.firstElementFields.length === 0) existing.firstElementFields = objectKeys(value[0]).map(redactFieldName);
      arraysByPath.set(normalizedPath, existing);
      if (value.length && value.every((item) => item === null || ["string", "number", "boolean"].includes(typeof item))) {
        collectScalarFieldStats(value, normalizedPath, scalarStats);
      } else {
        const gameRecords = value.filter((item) => item && typeof item === "object" && !Array.isArray(item) && looksLikeGameRecord(item));
        if (gameRecords.length) collectScalarFieldStats(gameRecords, normalizedPath, scalarStats);
      }
      value.slice(0, 1000).forEach((item) => visit(item, `${normalizedPath}[]`, depth + 1));
      return;
    }
    for (const [key, child] of Object.entries(value)) {
      if (visited.truncated) break;
      const childPath = pathName === "$" ? `$.${key}` : `${pathName}.${key}`;
      if (/(total|count|page|size|has[_-]?more)/i.test(key) && (typeof child === "number" || typeof child === "boolean") && !isSensitiveMetaKey(key)) {
        metaFields.push({ path: redactFieldPath(childPath), value: child });
      }
      visit(child, childPath, depth + 1);
    }
  }
  visit(root, "$", 0);
  const arrays = [...arraysByPath.values()].map((item) => ({ ...item, lengths: [...item.lengths].sort((a, b) => a - b) }));
  return { topLevelFields: objectKeys(root).map(redactFieldName), arrays: arrays.slice(0, 500), metaFields: dedupeByPath(metaFields).slice(0, 500), arrayScalarFieldStats: [...scalarStats.values()].map(({ distinctValues, types, ...item }) => ({ ...item, types: [...types].sort(), distinctValueCount: distinctValues.size })).slice(0, 500), ...(visited.truncated ? { truncated: true } : {}) };
}

function collectScalarFieldStats(items, arrayPath, output) {
  for (const item of items.slice(0, 1000)) {
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    for (const [key, value] of Object.entries(item)) {
      if (value !== null && !["string", "number", "boolean"].includes(typeof value)) continue;
      if (isSensitiveKey(key)) continue;
      const field = redactFieldName(key);
      const fieldPath = `${arrayPath}[].${field}`;
      const current = output.get(fieldPath) || { arrayPath, field, types: new Set(), distinctValues: new Set(), emptyCount: 0, observedCount: 0 };
      current.observedCount += 1;
      if (value === null || value === "") {
        current.emptyCount += 1;
        current.types.add(value === null ? "null" : "string");
      } else {
        current.types.add(typeof value);
        current.distinctValues.add(`${typeof value}:${String(value)}`);
      }
      output.set(fieldPath, current);
    }
  }
}

function looksLikeGameRecord(value) {
  const keys = Object.keys(value);
  return keys.some((key) => /game[_-]?(id|code|name|type|url|icon)|provider|vendor/i.test(key)) ||
    (keys.some((key) => /^(id|code|slug)$/i.test(key)) && keys.some((key) => /^(name|title)$/i.test(key)));
}

function normalizeArrayPath(value) {
  return value.replace(/\[\d+\]/g, "[]");
}

function dedupeByPath(items) {
  const values = new Map();
  for (const item of items) values.set(item.path, item);
  return [...values.values()];
}

function summarizeRequestBody(raw) {
  if (!raw) return { parsed: false, fieldPaths: [], retainedValues: {}, note: "POST JSON 请求体为空或不可读" };
  if (Buffer.byteLength(raw) > 256_000) return { parsed: false, fieldPaths: [], retainedValues: {}, note: "请求体超过解析上限；未读取" };
  try {
    const value = JSON.parse(raw);
    const fieldPaths = [];
    const retainedValues = {};
    function visit(item, pathName, depth) {
      if (depth > 12 || item === null || typeof item !== "object") return;
      if (Array.isArray(item)) {
        item.slice(0, 100).forEach((entry, index) => visit(entry, `${pathName}[${index}]`, depth + 1));
        return;
      }
      for (const [key, child] of Object.entries(item)) {
        const childPath = pathName ? `${pathName}.${key}` : key;
        fieldPaths.push(redactFieldPath(childPath));
        if (/(page|size|limit|offset|category|type)/i.test(key) && !isSensitiveKey(key) && isSafeRetainedValue(child)) {
          retainedValues[childPath] = typeof child === "string" ? scrubScalar(child) : child;
        }
        visit(child, childPath, depth + 1);
      }
    }
    visit(value, "", 0);
    const safeRetainedValues = Object.fromEntries(Object.entries(retainedValues).map(([key, value]) => [redactFieldPath(key), value]));
    return { parsed: true, fieldPaths: [...new Set(fieldPaths)].slice(0, 500), retainedValues: safeRetainedValues, note: "其他字段仅保留字段路径，不保留值" };
  } catch {
    return { parsed: false, fieldPaths: [], retainedValues: {}, note: "POST 请求体不是可解析 JSON；不保存原文" };
  }
}

async function collectLobbyLinks(page, expectedOrigin) {
  return page.locator("a[href]").evaluateAll((nodes, base) => {
    const categoryEntranceLinks = [];
    const viewAllLinks = [];
    const knownCategory = /老虎机|真人|捕鱼|棋牌|体育|热门|新品|百家乐|轮盘|老虎机|crash|megaways|live casino|slots|fishing|cards|roulette|bingo/i;
    const clean = (href) => {
      try {
        const url = new URL(href, base);
        if (url.origin !== base) return null;
        const normalizedPath = url.pathname.split("/").map((part) => /^(?:\d{4,}|[a-f0-9]{8}-[a-f0-9-]{20,}|[A-Za-z0-9_-]{24,})$/i.test(part) ? ":id" : part).join("/");
        return `${normalizedPath}${url.search ? `?${[...new Set(url.searchParams.keys())].map((key) => `${/token|cookie|auth|password|secret|session|account|user|member|email|phone/i.test(key) ? "[SENSITIVE_KEY]" : encodeURIComponent(key)}=[REDACTED]`).join("&")}` : ""}`;
      } catch { return null; }
    };
    const seen = new Set();
    for (const node of nodes) {
      const anchor = node;
      const text = (anchor.innerText || anchor.getAttribute("aria-label") || anchor.getAttribute("title") || "").replace(/\s+/g, " ").replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, "[REDACTED]").replace(/\+?\d[\d ()-]{8,}\d/g, "[REDACTED]").trim().slice(0, 80);
      const href = clean(anchor.getAttribute("href") || "");
      if (!href) continue;
      const key = `${href}|${text}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const item = { path: href, text: text || "(无文字)" };
      if (/查看全部|view\s*all|see\s*all|show\s*all/i.test(text)) viewAllLinks.push(item);
      if (/\/casino\/category\//i.test(href) || (/\/casino(?:\/|\?|$)/i.test(href) && knownCategory.test(text))) categoryEntranceLinks.push(item);
    }
    return { categoryEntranceLinks, viewAllLinks };
  }, expectedOrigin);
}

async function getLinkPatternStats(page, expectedOrigin) {
  return page.evaluate((base) => {
    const root = document.querySelector("main") || document;
    const nodes = Array.from(root.querySelectorAll("a[href]")).filter((anchor) => !anchor.closest("header, nav, footer"));
    const groups = new Map();
    for (const node of nodes) {
      const anchor = node;
      let url;
      try { url = new URL(anchor.href, base); } catch { continue; }
      if (url.origin !== base) continue;
      const pattern = url.pathname.split("/").map((part) => {
        if (/^\d+$/.test(part) || /^[a-f0-9]{8}-[a-f0-9-]{20,}$/i.test(part) || (part.length >= 16 && /^[A-Za-z0-9_-]+$/.test(part) && /[A-Za-z]/.test(part) && /\d/.test(part))) return ":id";
        return part;
      }).join("/") || "/";
      const group = groups.get(pattern) || { pathPattern: pattern, count: 0, textSamples: [] };
      group.count += 1;
      const text = (anchor.innerText || anchor.getAttribute("aria-label") || anchor.getAttribute("title") || "").replace(/\s+/g, " ").replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, "[REDACTED]").replace(/\+?\d[\d ()-]{8,}\d/g, "[REDACTED]").trim();
      if (text && group.textSamples.length < 3 && !group.textSamples.includes(text)) group.textSamples.push(text.slice(0, 80));
      groups.set(pattern, group);
    }
    const summaries = [];
    const prefixes = new Map();
    for (const group of groups.values()) {
      const segments = group.pathPattern.split("/");
      if (segments.length < 3 || segments.at(-1) === ":id" || segments.at(-1) === ":slug") continue;
      const prefix = segments.slice(0, -1).join("/") || "/";
      const item = prefixes.get(prefix) || { prefix, suffixes: new Set(), count: 0, textSamples: [] };
      item.suffixes.add(segments.at(-1));
      item.count += group.count;
      for (const text of group.textSamples) if (item.textSamples.length < 3 && !item.textSamples.includes(text)) item.textSamples.push(text);
      prefixes.set(prefix, item);
    }
    for (const item of prefixes.values()) {
      if (item.suffixes.size >= 5) summaries.push({ pathPattern: `${item.prefix}/:slug`, count: item.count, textSamples: item.textSamples, mergedFromDistinctSegments: item.suffixes.size });
    }
    return [...groups.values(), ...summaries].sort((a, b) => b.count - a.count || a.pathPattern.localeCompare(b.pathPattern));
  }, expectedOrigin);
}

function buildNotes({ lobbySnapshot, categorySnapshot, loadMoreSteps, apiResponses }) {
  const newRequests = loadMoreSteps.reduce((sum, step) => sum + step.triggeredGameApiRequests.length, 0);
  const selectorHit = lobbySnapshot.selectorCardNodeCount > 0;
  const fallbackHit = lobbySnapshot.fallbackCardNodeCount > 0;
  let cardNote;
  if (selectorHit) cardNote = "游戏卡片选择器命中；同时提供锚点/卡片兜底计数。";
  else if (fallbackHit) cardNote = "原游戏卡片选择器未命中，但锚点/卡片兜底统计命中；目录结构可能与旧选择器不同。";
  else cardNote = "原选择器和兜底统计均未识别游戏卡片；不能据此认定目录为空，需检查页面结构或卡片识别规则。";
  return {
    newGameApiRequestTriggered: newRequests > 0,
    newGameApiRequestCount: newRequests,
    selectorMatched: selectorHit,
    fallbackMatched: fallbackHit,
    anchorGameCardExists: lobbySnapshot.hasAnchorGameCard,
    categorySelectorMatched: loadMoreSteps.some((step) => step.before.selectorCardNodeCount > 0 || step.after.selectorCardNodeCount > 0),
    categoryFallbackMatched: loadMoreSteps.some((step) => step.before.fallbackCardNodeCount > 0 || step.after.fallbackCardNodeCount > 0),
    categoryAnchorGameCardExists: Boolean(categorySnapshot?.hasAnchorGameCard),
    observedGameApiJsonCount: apiResponses.length,
    reliability: newRequests > 0 || apiResponses.length > 0 ? "观察到了游戏 API JSON 流量；请求语义和完整目录仍需根据结构与页面总数核对。" : "没有观察到游戏 API JSON 响应；本次结果不能证明站点没有目录接口。",
    cardRecognition: cardNote,
    selectorMissReason: selectorHit ? "" : fallbackHit ? "大厅原选择器未命中；兜底节点命中，需确认是否为游戏卡片。" : "大厅原选择器与兜底统计均为 0；需确认页面主体、锚点路由和卡片是否已渲染。",
    virtualListConclusion: loadMoreSteps.some((step) => !step.before.firstCard)
      ? "至少一次操作前未识别首卡，首卡是否被虚拟列表替换的结论无效。"
      : "已识别首卡，可参考每步的 DOM 节点与指纹留存结果判断虚拟列表行为。",
  };
}

async function pageSnapshot(page, label) {
  const [url, visibleText, cardCounts, handle, linkPatternStats] = await Promise.all([
    Promise.resolve(safeUrl(new URL(page.url()))),
    page.locator("body").innerText().catch(() => ""),
    countGameCards(page),
    firstGameCardHandle(page),
    label === "大厅" || label === "分类页·第1次操作前" ? getLinkPatternStats(page, origin) : Promise.resolve([]),
  ]);
  return {
    page: label,
    url,
    displayedCountText: extractDisplayedCount(visibleText),
    selectorCardNodeCount: cardCounts.selectorCardNodeCount,
    fallbackCardNodeCount: cardCounts.fallbackCardNodeCount,
    anchorGameCardCount: cardCounts.anchorGameCardCount,
    hasAnchorGameCard: cardCounts.anchorGameCardCount > 0,
    linkPatternStats,
    firstCard: handle ? await firstCardFingerprint(handle).catch(() => null) : null,
    checkedAt: new Date().toISOString(),
  };
}

async function countGameCards(page) {
  return page.evaluate(() => {
    const root = document.querySelector("main") || document;
    const selectorCardNodeCount = root.querySelectorAll("[data-game-card], a[href*='/game/']").length;
    const anchorCards = Array.from(root.querySelectorAll("a[href]")).filter((anchor) => {
      const href = anchor.getAttribute("href") || "";
      return /\/game\/|gameId=/i.test(href) && Boolean(anchor.querySelector("img") || anchor.getAttribute("aria-label") || anchor.innerText.trim());
    });
    const fallbackNodes = new Set();
    for (const node of root.querySelectorAll("[data-game-id], [data-game-card], a[href]")) {
      const element = node;
      const anchor = element.closest("a[href]");
      const href = anchor?.getAttribute("href") || element.getAttribute("href") || "";
      const isGameLink = /\/game\/|gameId=/i.test(href);
      const hasId = Boolean(element.getAttribute("data-game-id") || element.closest("[data-game-id]"));
      if (isGameLink || hasId) fallbackNodes.add(element.closest("[data-game-card]") || element.closest("[data-game-id]") || (isGameLink ? anchor : element));
    }
    return { selectorCardNodeCount, fallbackCardNodeCount: fallbackNodes.size, anchorGameCardCount: anchorCards.length };
  }).catch(() => ({ selectorCardNodeCount: 0, fallbackCardNodeCount: 0, anchorGameCardCount: 0 }));
}

async function firstGameCardHandle(page) {
  const handle = await page.evaluateHandle(() => {
    const root = document.querySelector("main") || document;
    const selectors = ["[data-game-card]", "[data-game-id]", 'a[href*="/game/"]', 'a[href*="gameId="]', 'a[href*="/casino/game/"]'];
    for (const selector of selectors) {
      const element = Array.from(root.querySelectorAll(selector)).find((item) => !item.closest("header, nav, footer"));
      if (element) return element;
    }
    return null;
  });
  return handle.asElement();
}

async function firstCardFingerprint(handle) {
  return handle.evaluate((node) => {
    const element = node;
    const anchor = element.closest("a[href]") || element;
    const image = element.querySelector("img");
    return {
      gameId: element.getAttribute("data-game-id") || element.closest("[data-game-id]")?.getAttribute("data-game-id") || "",
      name: (element.getAttribute("data-game-name") || image?.getAttribute("alt") || element.innerText || "").replace(/\s+/g, " ").trim().slice(0, 80),
      path: anchor.getAttribute("href") ? new URL(anchor.getAttribute("href"), location.origin).pathname : "",
    };
  });
}

async function cardFingerprintExists(page, fingerprint) {
  return page.evaluate((expected) => {
    const nodes = Array.from(document.querySelectorAll("[data-game-card], [data-game-id], main a[href*='/game/'], main a[href*='gameId='], a[href*='/casino/game/']"));
    return nodes.some((node) => {
      const element = node;
      const anchor = element.closest("a[href]") || element;
      const image = element.querySelector("img");
      const gameId = element.getAttribute("data-game-id") || element.closest("[data-game-id]")?.getAttribute("data-game-id") || "";
      const name = (element.getAttribute("data-game-name") || image?.getAttribute("alt") || element.innerText || "").replace(/\s+/g, " ").trim().slice(0, 80);
      const route = anchor.getAttribute("href") ? new URL(anchor.getAttribute("href"), location.origin).pathname : "";
      return (expected.gameId && gameId === expected.gameId) || (expected.path && route === expected.path) || (!expected.gameId && !expected.path && expected.name && name === expected.name);
    });
  }, fingerprint).catch(() => false);
}

async function triggerOneLoadMore(page) {
  const candidates = await page.locator("button, a").evaluateAll((nodes) => {
    const labels = ["加载更多", "查看更多", "view more", "load more", "cargar más", "ver más"];
    const root = document.querySelector("main") || document;
    return nodes.map((element, index) => ({
      index,
      tag: element.tagName.toLowerCase(),
      text: (element.innerText || "").replace(/\s+/g, " ").trim(),
      visible: (() => {
        const style = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) !== 0 && rect.width > 0 && rect.height > 0;
      })(),
      href: element.tagName.toLowerCase() === "a" ? element.getAttribute("href") || "" : null,
      inScope: root === document || root.contains(element),
      excluded: Boolean(element.closest("header, nav, footer")),
    })).filter((item) => {
      if (!item.inScope || item.excluded || !item.visible || item.text.length === 0 || item.text.length > 20) return false;
      if (!labels.some((label) => item.text.toLocaleLowerCase().includes(label))) return false;
      if (item.tag !== "a") return true;
      if (item.href === "" || item.href === "#") return true;
      try { return new URL(item.href, location.href).pathname === location.pathname; } catch { return false; }
    });
  });
  const candidate = candidates[0];
  let clickError = null;
  if (candidate) {
    const target = page.locator("button, a").nth(candidate.index);
    try {
      const stillSame = await target.evaluate((element, expected) => {
        const text = (element.innerText || "").replace(/\s+/g, " ").trim();
        const style = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        const visible = style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) !== 0 && rect.width > 0 && rect.height > 0;
        const root = document.querySelector("main") || document;
        const inScope = root === document || root.contains(element);
        const excluded = Boolean(element.closest("header, nav, footer"));
        let safeAnchor = true;
        if (element.tagName.toLowerCase() === "a") {
          const href = element.getAttribute("href") || "";
          try { safeAnchor = href === "" || href === "#" || new URL(href, location.href).pathname === location.pathname; }
          catch { safeAnchor = false; }
        }
        return text === expected && visible && inScope && !excluded && safeAnchor;
      }, candidate.text);
      if (!stillSame) throw Object.assign(new Error(), { name: "CandidateChanged" });
      const beforeUrl = page.url();
      await target.click({ timeout: 5000 });
      const afterUrl = page.url();
      const before = new URL(beforeUrl);
      const after = new URL(afterUrl);
      const pathChanged = before.pathname !== after.pathname;
      let returnedAfterPathChange = false;
      let goBackError = null;
      if (pathChanged) {
        try {
          await page.goBack({ waitUntil: "domcontentloaded", timeout: 10_000 });
          returnedAfterPathChange = true;
        } catch (error) {
          goBackError = error instanceof Error ? error.name : typeof error;
        }
      }
      return { type: `${candidate.tag}-click`, label: candidate.text, urlChanged: beforeUrl !== afterUrl, pathChanged, returnedAfterPathChange, ...(goBackError ? { goBackError } : {}) };
    } catch (error) {
      clickError = error instanceof Error ? error.name : typeof error;
    }
  }
  const scrollResult = await page.evaluate(() => {
    const documentScroller = document.scrollingElement;
    if (documentScroller) {
      documentScroller.scrollTo({ top: documentScroller.scrollHeight, behavior: "instant" });
      documentScroller.scrollBy({ top: -200, behavior: "instant" });
      documentScroller.scrollBy({ top: 200, behavior: "instant" });
    }
    const scrollers = Array.from(document.querySelectorAll("body *"))
      .filter((element) => element.scrollHeight > element.clientHeight + 32 && element.clientHeight > 100)
      .sort((left, right) => right.scrollHeight - left.scrollHeight);
    const scroller = scrollers[0];
    if (scroller) scroller.scrollTo({ top: scroller.scrollHeight, behavior: "instant" });
    return { documentScrolled: Boolean(documentScroller), largestContainerFound: Boolean(scroller) };
  });
  return {
    type: "document-and-container-scroll",
    label: scrollResult.largestContainerFound
      ? "未找到文字不超过20字的加载更多按钮；文档滚到底并上滚/下滚200px，再将最大可滚动容器滚到底"
      : "未找到文字不超过20字的加载更多按钮；文档滚到底并上滚/下滚200px，未找到可滚动容器",
    ...scrollResult,
    ...(clickError ? { clickError } : {}),
  };
}

function extractDisplayedCount(text) {
  const matches = text.match(/.{0,30}(?:已显示|已展示|显示|Showing|Displayed)\s*\d+\s*(?:\/|of|／)\s*\d+\s*(?:个|款|条|游戏)?/gi) || [];
  return [...new Set(matches.map((item) => item.replace(/\s+/g, " ").trim().slice(0, 120)))].slice(0, 8);
}

function safeUrl(url) {
  const pathName = redactPath(url.pathname);
  const names = [...new Set([...url.searchParams.keys()])].slice(0, 30);
  const query = names.length ? `?${names.map((name) => `${isSensitiveKey(name) ? "[SENSITIVE_KEY]" : encodeURIComponent(name)}=[REDACTED]`).join("&")}` : "";
  return `${url.origin}${pathName}${query}`;
}

function redactPath(pathName) {
  return pathName.split("/").map((part) => {
    if (/^(?:\d{4,}|[a-f0-9]{8}-[a-f0-9-]{20,}|[A-Za-z0-9_-]{24,})$/i.test(part) || /@|%40|%2f|%3a/i.test(part)) return "[REDACTED]";
    return part;
  }).join("/");
}

function objectKeys(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? Object.keys(value).slice(0, 100) : [];
}

function isSensitiveKey(key) {
  return /token|cookie|authorization|password|passwd|secret|otp|email|phone|mobile|(?:^|[_-])(?:user|member|account)[_-]?(?:id|no|name)(?:$|[_-])|(?:^|[_-])order[_-]?(?:id|no|number)(?:$|[_-])|balance|wallet|payment|credential|cardnumber/i.test(key);
}

function isSensitiveMetaKey(key) {
  return /token|cookie|authorization|password|passwd|secret|otp|email|phone|mobile|(?:^|[_-])(?:user|member|account)[_-]?(?:id|no|name)(?:$|[_-])|(?:^|[_-])order[_-]?(?:id|no|number)(?:$|[_-])|balance|wallet|payment|credential/i.test(key);
}

function redactFieldName(name) {
  return isSensitiveKey(name) ? "[SENSITIVE_FIELD]" : name;
}

function redactFieldPath(value) {
  return value.split(".").map((segment) => {
    const arraySuffix = segment.match(/(?:\[\])+$/)?.[0] || "";
    const name = arraySuffix ? segment.slice(0, -arraySuffix.length) : segment;
    return `${redactFieldName(name)}${arraySuffix}`;
  }).join(".");
}

function isSafeRetainedValue(value) {
  if (typeof value === "number" || typeof value === "boolean") return true;
  return typeof value === "string" && value.length <= 80 && !/(token|cookie|bearer|password|secret|otp|@|\d{7,})/i.test(value);
}

function scrubScalar(value) {
  return value.replace(/[\r\n\t]/g, " ").replace(/[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/g, "[REDACTED]").replace(/\+?\d[\d ()-]{8,}\d/g, "[REDACTED]").slice(0, 80);
}

function assertSameOrigin(expectedOrigin, pathOrUrl) {
  const url = new URL(pathOrUrl, expectedOrigin);
  if (url.origin !== expectedOrigin || !["https:", "http:"].includes(url.protocol)) throw new Error(`只能访问配置站点的同源页面：${pathOrUrl}`);
}

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`请设置 ${name}`);
  return value;
}

function boundedInt(value, fallback, min, max) {
  const number = Number(value ?? fallback);
  return Number.isInteger(number) ? Math.min(max, Math.max(min, number)) : fallback;
}

function auditSensitiveValues(value) {
  let redactionCount = 0;
  function sanitize(item, key = "") {
    if (typeof item === "string") {
      const withoutTimestamps = item.replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g, "");
      const sensitive = (key && isSensitiveKey(key)) || /[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}/.test(withoutTimestamps) ||
        /(?<!\d)\+?\d[\d ()-]{8,}\d(?!\d)/.test(withoutTimestamps) ||
        /\b(?:Bearer|Basic)\s+\S+/i.test(withoutTimestamps) ||
        /(?:access[_-]?token|refresh[_-]?token|token|cookie|password|passwd|secret|otp|balance|account(?:[_-]?(?:id|no|name))?)\s*[:=]\s*[^\s,;}]+/i.test(withoutTimestamps);
      if (sensitive) {
        redactionCount += 1;
        return "[REDACTED_BY_AUDIT]";
      }
      return item;
    }
    if (Array.isArray(item)) return item.map((entry) => sanitize(entry, key));
    if (item && typeof item === "object") {
      for (const [childKey, child] of Object.entries(item)) item[childKey] = sanitize(child, childKey);
    }
    return item;
  }
  sanitize(value);
  return redactionCount;
}

async function flushPending() {
  for (let pass = 0; pass < 5 && pending.size; pass += 1) await Promise.allSettled([...pending]);
}
