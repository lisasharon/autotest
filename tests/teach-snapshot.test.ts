import http from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, readFile, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { chromium } from "playwright";
import { expect, it } from "vitest";
import { cleanStageNote, describeResponse, publicLocation, redactDigits, requestShape } from "@/lib/teach-snapshot";
import { captureTeachSnapshot, startTeachCapture, stopTeachCapture } from "@/runner/teach-snapshot";

it("快照只保留路径、字段名和允许的分页日期类型值", () => {
  expect(publicLocation("https://example.test/casino?token=abc&tab=1")).toEqual({ host: "example.test", path: "/casino", queryNames: ["token", "tab"] });
  expect(redactDigits("旋转 12.5")).toBe("旋转 [数]");
  expect(cleanStageNote("启动页")).toBe("启动页");
  expect(() => cleanStageNote(" \n ")).toThrow(/阶段备注/);
  const shape = requestShape(JSON.stringify({ pageNum: 2, startDate: "2026-11-01", type: "slot", token: "secret-token", amount: 50 }));
  expect(shape.names).toEqual(["pageNum", "startDate", "type", "token", "amount"]);
  expect(shape.kept).toEqual([
    { name: "pageNum", value: "2" },
    { name: "startDate", value: "2026-11-01" },
    { name: "type", value: "slot" },
  ]);
  const body = describeResponse({ data: { records: [{ orderId: "x", stake: 1 }], total: 9, balance: 88.5 } });
  expect(body.arrays).toEqual([{ path: "data.records", fields: ["orderId", "stake"] }]);
  expect(body.totals).toEqual(["data.total"]);
  expect(body.balanceFields).toEqual(["data.balance"]);
  expect(JSON.stringify(body)).not.toContain("88.5");
  expect(JSON.stringify(body)).not.toContain("secret-token");
});

it("示教快照读取 frame 和注单字段，不点击页面控件", async () => {
  const hits: Record<string, number> = {};
  const other = http.createServer((_request, response) => {
    hits.other = (hits.other || 0) + 1;
    response.setHeader("content-type", "text/html; charset=utf-8");
    response.end(`<button onclick="fetch('/clicked')">隐藏 99</button><canvas width="80" height="40"></canvas>`);
  });
  const site = http.createServer((request, response) => {
    const url = new URL(request.url || "/", "http://127.0.0.1");
    hits[url.pathname] = (hits[url.pathname] || 0) + 1;
    if (url.pathname === "/api/wallet") {
      response.setHeader("content-type", "application/json");
      response.end(JSON.stringify({ data: { balance: 88.5, wallet: { gold: 1 } } }));
      return;
    }
    if (url.pathname === "/api/history") {
      response.setHeader("content-type", "application/json");
      const chunks: Buffer[] = [];
      request.on("data", (chunk) => chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)));
      request.on("end", () => {
        response.end(JSON.stringify({ data: { records: [{ orderId: "x", stake: 1 }], total: 9 } }));
      });
      return;
    }
    if (url.pathname === "/frame") {
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.end(`<button onclick="fetch('/clicked')">PLAY 3</button><canvas id="c" width="300" height="200" style="width:300px;height:200px"></canvas>`);
      return;
    }
    if (url.pathname === "/member/history/games-history") {
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.end(`<table><thead><tr><th>时间</th><th>游戏</th><th>投注额</th></tr></thead></table>
        <script>fetch("/api/history", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pageNum: 2, startDate: "2026-11-01", type: "slot", token: "secret-token", amount: 50 }) });</script>`);
      return;
    }
    response.setHeader("content-type", "text/html; charset=utf-8");
    response.end(`<header>余额 88.50</header>
      <button onclick="fetch('/clicked')">旋转 12</button>
      <canvas id="top" width="200" height="120" style="width:200px;height:120px"></canvas>
      <iframe src="/frame" style="width:320px;height:240px"></iframe>
      <iframe id="remote" style="width:160px;height:90px"></iframe>
      <script>fetch("/api/wallet", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pageNum: 1 }) });</script>`);
  });
  await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", () => resolve()));
  await new Promise<void>((resolve) => site.listen(0, "127.0.0.1", () => resolve()));
  const origin = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
  const remote = `http://127.0.0.1:${(other.address() as AddressInfo).port}/panel`;
  const directory = await mkdtemp(path.join(tmpdir(), "teach-snapshots-"));
  process.env.TEACH_SNAPSHOT_DIR = directory;
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 700 } });
    startTeachCapture("grant-teach", page);
    const wallet = page.waitForResponse((response) => response.url().includes("/api/wallet"));
    const frame = page.waitForResponse((response) => response.url().endsWith("/frame"));
    await page.goto(`${origin}/lobby?token=abc&tab=slots`, { waitUntil: "domcontentloaded" });
    await wallet;
    await frame;
    const remoteResponse = page.waitForResponse((response) => new URL(response.url()).pathname === "/panel");
    await page.locator("#remote").evaluate((node, src) => { (node as HTMLIFrameElement).src = src; }, remote);
    await remoteResponse;
    await page.frameLocator("iframe").first().locator("#c").waitFor({ state: "attached" });
    const lobby = await captureTeachSnapshot({ grantId: "grant-teach", page, note: "启动页" });
    const lobbyFile = JSON.parse(await readFile(path.join(directory, lobby.folder, "snapshot.json"), "utf8"));
    const lobbyText = JSON.stringify(lobbyFile);
    expect(lobbyFile.note).toBe("启动页");
    expect(lobbyFile.page).toEqual({ path: "/lobby", queryNames: ["token", "tab"] });
    expect(lobbyText).not.toContain("abc");
    expect(lobbyText).not.toContain("88.5");
    expect(lobbyText).not.toContain("88.50");
    expect(lobbyFile.balance.headerShowsBalanceLabel).toBe(true);
    expect(lobbyFile.balance.sources[0]).toMatchObject({ method: "POST", path: "/api/wallet", balanceFields: ["data.balance", "data.wallet", "data.wallet.gold"] });
    const same = lobbyFile.frames.find((item: { path: string }) => item.path === "/frame");
    expect(same.crossOrigin).toBe(false);
    expect(same.canvasCount).toBe(1);
    expect(same.buttons).toContain("PLAY [数]");
    expect(same.canvases[0].width).toBeGreaterThan(0);
    const foreign = lobbyFile.frames.find((item: { path: string }) => item.path === "/panel");
    expect(foreign.crossOrigin).toBe(true);
    expect(foreign.evaluateError === "" || typeof foreign.evaluateError === "string").toBe(true);
    expect(await readFile(path.join(directory, lobby.folder, "surface.png"))).toBeInstanceOf(Buffer);
    const historyResponse = page.waitForResponse((response) => response.url().includes("/api/history"));
    await page.goto(`${origin}/member/history/games-history`, { waitUntil: "domcontentloaded" });
    await historyResponse;
    const history = await captureTeachSnapshot({ grantId: "grant-teach", page, note: "注单" });
    const historyFile = JSON.parse(await readFile(path.join(directory, history.folder, "snapshot.json"), "utf8"));
    const historyText = JSON.stringify(historyFile);
    expect(historyFile.page.path).toBe("/member/history/games-history");
    expect(historyFile.history.columns).toEqual(["时间", "游戏", "投注额"]);
    expect(historyFile.history.requests[0]).toMatchObject({
      method: "POST",
      path: "/api/history",
      requestFields: ["pageNum", "startDate", "type", "token", "amount"],
      keptValues: [
        { name: "pageNum", value: "2" },
        { name: "startDate", value: "2026-11-01" },
        { name: "type", value: "slot" },
      ],
      arrays: [{ path: "data.records", fields: ["orderId", "stake"] }],
      totals: ["data.total"],
    });
    expect(historyText).not.toContain("secret-token");
    expect(historyText).not.toContain("\"amount\":50");
    expect(historyText).not.toContain("\"stake\":1");
    expect(hits["/clicked"] || 0).toBe(0);
    expect(await readdir(directory)).toHaveLength(2);
  } finally {
    stopTeachCapture("grant-teach");
    await browser.close();
    delete process.env.TEACH_SNAPSHOT_DIR;
    await new Promise<void>((resolve) => site.close(() => resolve()));
    await new Promise<void>((resolve) => other.close(() => resolve()));
  }
}, 60_000);
