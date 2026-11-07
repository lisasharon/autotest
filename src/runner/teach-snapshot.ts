import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  cleanStageNote,
  describeResponse,
  isGamesHistoryPath,
  isNonGamePage,
  publicLocation,
  redactDigits,
  redactError,
  requestShape,
  snapshotFolderName,
  teachSnapshotRoot,
  type LocationParts,
} from "@/lib/teach-snapshot";

type Exchange = {
  method: string;
  host: string;
  path: string;
  queryNames: string[];
  requestFields: string[];
  keptValues: Array<{ name: string; value: string }>;
  arrays: Array<{ path: string; fields: string[] }>;
  totals: string[];
  balanceFields: string[];
  pagePath: string;
  skipped: string;
};

type CaptureState = {
  history: Exchange[];
  balance: Exchange[];
  columns: string[];
};

type Capture = {
  state: CaptureState;
  pending: Set<Promise<void>>;
  stop: () => void;
};

const captures = new Map<string, Capture>();

export function startTeachCapture(grantId: string, page: import("playwright").Page) {
  stopTeachCapture(grantId);
  const state: CaptureState = { history: [], balance: [], columns: [] };
  const pending = new Set<Promise<void>>();
  const onResponse = (response: import("playwright").Response) => {
    const task = rememberExchange(page, response, state).catch(() => undefined);
    pending.add(task);
    void task.finally(() => pending.delete(task));
  };
  const onNavigate = (frame: import("playwright").Frame) => {
    if (frame === page.mainFrame()) void rememberColumns(page, state).catch(() => undefined);
  };
  const onPopup = (popup: import("playwright").Page) => {
    popup.on("response", onResponse);
    popup.on("framenavigated", onNavigate);
  };
  page.on("response", onResponse);
  page.on("framenavigated", onNavigate);
  page.context().on("page", onPopup);
  captures.set(grantId, {
    state,
    pending,
    stop: () => {
      page.off("response", onResponse);
      page.off("framenavigated", onNavigate);
      page.context().off("page", onPopup);
    },
  });
}

export function stopTeachCapture(grantId: string) {
  const current = captures.get(grantId);
  if (!current) return;
  current.stop();
  captures.delete(grantId);
}

export async function captureTeachSnapshot(input: { grantId: string; page: import("playwright").Page; note: unknown }) {
  const capture = captures.get(input.grantId);
  if (!capture) throw new Error("请先开始示教，再记录当前状态。");
  await settleCapture(capture);
  const note = cleanStageNote(input.note);
  const pageUrl = input.page.url();
  const location = publicLocation(pageUrl);
  await rememberColumns(input.page, capture.state);
  const frames = await readFrameTree(input.page, location);
  const headerShowsBalanceLabel = isNonGamePage(location.path) ? await headerMentionsBalance(input.page) : false;
  const shot = await screenshotLargestSurface(input.page);
  const folder = snapshotFolderName();
  const directory = path.join(teachSnapshotRoot(), folder);
  await mkdir(directory, { recursive: true });
  let screenshot = "";
  if (shot.bytes) {
    await writeFile(path.join(directory, "surface.png"), shot.bytes);
    screenshot = "surface.png";
  }
  const history = capture.state.history.map(presentExchange);
  const balance = capture.state.balance.filter((item) => isNonGamePage(item.pagePath)).map(presentExchange);
  const payload = {
    note,
    recordedAt: new Date().toISOString(),
    page: { path: location.path, queryNames: location.queryNames },
    frames,
    screenshot,
    screenshotNote: shot.note,
    history: isGamesHistoryPath(location.path) || history.length ? { requests: history, columns: capture.state.columns } : null,
    balance: { headerShowsBalanceLabel, sources: balance },
  };
  await writeFile(path.join(directory, "snapshot.json"), `${JSON.stringify(payload, null, 2)}\n`);
  return { folder, directory, frameCount: frames.length, screenshot, history: history.length, balance, headerShowsBalanceLabel, columns: capture.state.columns };
}

async function settleCapture(capture: Capture) {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const pending = [...capture.pending];
    if (pending.length) await Promise.all(pending);
    else if (attempt > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

async function rememberExchange(page: import("playwright").Page, response: import("playwright").Response, state: CaptureState) {
  const request = response.request();
  const type = request.resourceType();
  const location = publicLocation(response.url());
  let pagePath = publicLocation(page.url()).path;
  try {
    const frameUrl = response.frame()?.url();
    if (frameUrl) pagePath = publicLocation(frameUrl).path;
  } catch { /* 使用当前页面路径 */ }
  if (type !== "xhr" && type !== "fetch") return;
  const onHistory = isGamesHistoryPath(pagePath);
  let rawBody: string | null = null;
  try { rawBody = request.postData(); } catch { rawBody = null; }
  const shaped = requestShape(rawBody);
  let parsed: ReturnType<typeof describeResponse> = { arrays: [], totals: [], balanceFields: [] };
  let skipped = rawBody == null && request.method() !== "GET" ? "请求体无法读取" : "";
  const length = Number(response.headers()["content-length"] || 0);
  if (!response.headers()["content-type"]?.includes("json")) skipped = skipped || "不是 JSON";
  else if (length > 1_000_000) skipped = "响应过大，未读取正文";
  else {
    try { parsed = describeResponse(await response.json()); } catch { skipped = skipped || "响应体无法读取"; }
  }
  const exchange: Exchange = {
    method: request.method().slice(0, 12).toUpperCase(),
    host: location.host,
    path: location.path,
    queryNames: location.queryNames,
    requestFields: shaped.names,
    keptValues: shaped.kept,
    arrays: parsed.arrays,
    totals: parsed.totals,
    balanceFields: parsed.balanceFields,
    pagePath,
    skipped,
  };
  if (onHistory) pushUnique(state.history, exchange);
  if (isNonGamePage(pagePath) && parsed.balanceFields.length) pushUnique(state.balance, exchange);
}

function pushUnique(bucket: Exchange[], exchange: Exchange) {
  const key = JSON.stringify([exchange.method, exchange.host, exchange.path, exchange.requestFields, exchange.arrays, exchange.totals, exchange.balanceFields]);
  if (bucket.some((item) => JSON.stringify([item.method, item.host, item.path, item.requestFields, item.arrays, item.totals, item.balanceFields]) === key)) return;
  bucket.push(exchange);
  if (bucket.length > 30) bucket.shift();
}

function presentExchange(item: Exchange) {
  return {
    method: item.method,
    host: item.host,
    path: item.path,
    queryNames: item.queryNames,
    requestFields: item.requestFields,
    keptValues: item.keptValues,
    arrays: item.arrays,
    totals: item.totals,
    balanceFields: item.balanceFields,
    pagePath: item.pagePath,
    skipped: item.skipped,
  };
}

async function rememberColumns(page: import("playwright").Page, state: CaptureState) {
  if (!isGamesHistoryPath(publicLocation(page.url()).path)) return;
  const columns = await page.evaluate(() => {
    return Array.from(document.querySelectorAll("th, [role='columnheader']"))
      .map((node) => (node.textContent || "").replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .slice(0, 20);
  }).catch(() => [] as string[]);
  if (columns.length) state.columns = columns.map((item) => redactDigits(item));
}

async function headerMentionsBalance(page: import("playwright").Page) {
  return page.evaluate(() => {
    const nodes = Array.from(document.querySelectorAll("header, nav, [class*='header' i]")).slice(0, 6);
    return nodes.some((node) => /余额|balance|wallet/i.test(node.textContent || ""));
  }).catch(() => false);
}

async function readFrameTree(page: import("playwright").Page, pageLocation: LocationParts) {
  const frames = [];
  for (const frame of page.frames()) {
    const location = publicLocation(frame.url());
    const main = frame === page.mainFrame();
    const crossOrigin = !main && location.host !== "" && location.host !== pageLocation.host;
    let size: { width: number; height: number } | null = null;
    let visible = main;
    let offset = { x: 0, y: 0 };
    if (main) {
      const viewport = page.viewportSize();
      size = viewport ? { width: viewport.width, height: viewport.height } : null;
      visible = true;
    } else {
      const element = await frame.frameElement().catch(() => null);
      if (element) {
        const box = await element.boundingBox().catch(() => null);
        if (box) {
          size = { width: Math.round(box.width), height: Math.round(box.height) };
          offset = { x: Math.round(box.x), y: Math.round(box.y) };
          visible = box.width > 0 && box.height > 0;
        }
        const shown = await element.evaluate((node) => {
          const elementNode = node as Element;
          const style = getComputedStyle(elementNode);
          return style.display !== "none" && style.visibility !== "hidden" && Number(style.opacity) !== 0;
        }).catch(() => visible);
        visible = visible && shown;
      }
    }
    const read = await frame.evaluate(() => {
      const shown = (node: Element) => {
        const style = getComputedStyle(node);
        if (style.display === "none" || style.visibility === "hidden" || Number(style.opacity) === 0) return false;
        const box = node.getBoundingClientRect();
        return box.width > 0 && box.height > 0;
      };
      const buttons = Array.from(document.querySelectorAll("button, [role='button'], input[type='button'], input[type='submit']"))
        .filter(shown)
        .slice(0, 40)
        .map((node) => ((node as HTMLElement).innerText || node.getAttribute("aria-label") || (node as HTMLInputElement).value || "").replace(/\s+/g, " ").trim().slice(0, 80));
      const texts: string[] = [];
      const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      while (walker.nextNode() && texts.length < 40) {
        const parent = walker.currentNode.parentElement;
        if (!parent || parent.closest("script, style, input, textarea")) continue;
        if (!shown(parent)) continue;
        const text = (walker.currentNode.textContent || "").replace(/\s+/g, " ").trim();
        if (text) texts.push(text.slice(0, 80));
      }
      const canvases = Array.from(document.querySelectorAll("canvas")).slice(0, 20).map((node) => {
        const box = node.getBoundingClientRect();
        return { x: Math.round(box.x), y: Math.round(box.y), width: Math.round(box.width), height: Math.round(box.height) };
      });
      return { buttons, texts, canvases };
    }).catch((error: unknown) => ({ error: error instanceof Error ? error.message : "frame.evaluate 失败" }));
    const failed = "error" in read;
    frames.push({
      main,
      host: location.host,
      path: location.path,
      queryNames: location.queryNames,
      crossOrigin,
      size,
      visible,
      canvasCount: failed ? null : read.canvases.length,
      canvases: failed ? [] : read.canvases.map((item) => ({ ...item, x: item.x + offset.x, y: item.y + offset.y })),
      buttons: failed ? [] : read.buttons.map((item) => redactDigits(item)).filter(Boolean),
      texts: failed ? [] : read.texts.map((item) => redactDigits(item)).filter(Boolean),
      evaluateError: failed ? redactError(read.error) : "",
    });
  }
  return frames;
}

async function screenshotLargestSurface(page: import("playwright").Page) {
  const best: { area: number; shot: (() => Promise<Buffer>) | null } = { area: 0, shot: null };
  const consider = async (box: { width: number; height: number } | null, shot: () => Promise<Buffer>) => {
    if (!box || box.width < 20 || box.height < 20) return;
    const area = box.width * box.height;
    if (area > best.area) {
      best.area = area;
      best.shot = shot;
    }
  };
  for (const frame of page.frames()) {
    const canvases = frame.locator("canvas");
    const count = await canvases.count().catch(() => 0);
    for (let index = 0; index < Math.min(count, 20); index += 1) {
      const locator = canvases.nth(index);
      const box = await locator.boundingBox().catch(() => null);
      await consider(box, () => locator.screenshot({ type: "png", animations: "disabled" }));
    }
    if (frame === page.mainFrame()) continue;
    const element = await frame.frameElement().catch(() => null);
    if (!element) continue;
    const box = await element.boundingBox().catch(() => null);
    await consider(box, () => element.screenshot({ type: "png", animations: "disabled" }));
  }
  if (!best.shot) return { bytes: null as Buffer | null, note: "没有可截图的 iframe 或 canvas" };
  try {
    const bytes = await best.shot();
    if (bytes.length > 500_000) return { bytes: null, note: "截图超过 500KB，未保存" };
    return { bytes, note: "" };
  } catch (error) {
    return { bytes: null, note: redactError(error instanceof Error ? error.message : "截图失败") };
  }
}
