import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { explainDiscoveryGap, publicDiscoveryError, reportHeadline } from "@/lib/discovery-report";
import { prisma } from "@/lib/prisma";
import { createDiscoveryTask, getDiscoveryTask, processDiscoveryTask } from "@/server/discovery";
import { createUser, resetDatabase } from "./helpers";

const hits: Record<string, number> = {};

const server = http.createServer((request, response) => {
  const url = new URL(request.url || "/", "http://127.0.0.1");
  const key = `${request.method} ${url.pathname}`;
  hits[key] = (hits[key] || 0) + 1;
  if (url.pathname === "/api/catalog") {
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ games: [{ name: "演示" }] }));
    return;
  }
  if (url.pathname === "/api/order") {
    response.statusCode = 204;
    response.end();
    return;
  }
  if (url.pathname === "/app.css" || url.pathname === "/app.js" || url.pathname === "/logo.png") {
    response.statusCode = 200;
    response.end("static");
    return;
  }
  response.setHeader("content-type", "text/html; charset=utf-8");
  response.end(`<!doctype html><title>目录</title>
    <link rel="stylesheet" href="/app.css">
    <script src="/app.js"></script>
    <img src="/logo.png?token=secret-value" alt="">
    <img src="https://evil.example/pixel.png" alt="">
    <a href="/login">登录</a>
    <script>fetch("/api/catalog?limit=1&token=secret-value");fetch("/api/order",{method:"POST",body:"secret-body"});</script>`);
});

beforeEach(async () => {
  await resetDatabase();
  for (const key of Object.keys(hits)) delete hits[key];
  if (!server.listening) await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
});

afterAll(async () => {
  if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("未登录接口发现", () => {
  it("把浏览器启动失败和报告读取状态分开", () => {
    const gap = explainDiscoveryGap({
      status: "FAILED",
      errorMessage: "browserType.launch: Executable doesn't exist at /tmp/cursor-sandbox-cache/headless_shell",
      pagesVisited: 0,
      requestCount: 0,
    });
    expect(gap.emptyReason).toBe("浏览器启动失败");
    expect(gap.notice).toContain("导航尚未开始");
    expect(publicDiscoveryError(gap.emptyReason)).toBe("浏览器启动失败");
    expect(reportHeadline({ reportState: "loading" }).text).toBe("正在读取报告");
    expect(reportHeadline({ reportState: "ready", taskStatus: "FAILED" }).text).toBe("任务已失败");
    expect(reportHeadline({ reportState: "error", taskStatus: "FAILED" }).text).toBe("报告读取失败");
  });

  it("在本地页面打开后记录文档和 Fetch，并过滤静态资源", async () => {
    const address = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${address.port}`;
    const member = await createUser({ email: "discover@test.local", name: "发现", password: "DiscoverPass1" });
    const project = await prisma.project.create({
      data: { key: "DISC", name: "发现项目", members: { create: { userId: member.id, role: "MEMBER" } } },
    });
    await prisma.allowedBaseUrl.create({ data: { name: "本地", baseUrl, enabled: true, kind: "LOCAL", minIntervalMs: 0 } });
    const environment = await prisma.environment.create({
      data: { projectId: project.id, name: "本地 Mock", baseUrl, automationEnabled: true },
    });
    const created = await createDiscoveryTask(member, { projectId: project.id, environmentId: environment.id, startPath: "/", maxPages: 1, maxDepth: 0, maxDurationMs: 20000 });
    await processDiscoveryTask(created.item.id);
    const report = await getDiscoveryTask(member, created.item.id);
    const stored = JSON.stringify(report);
    expect(stored).not.toContain("secret-value");
    expect(stored).not.toContain("secret-body");
    expect(report.item.status).toBe("PASSED");
    expect(report.item.pages.filter((page) => page.visited)).toHaveLength(1);
    expect(hits["GET /"]).toBeGreaterThan(0);
    expect(hits["GET /api/catalog"]).toBeGreaterThan(0);
    expect(hits["POST /api/order"] || 0).toBe(0);
    const paths = report.item.findings.map((finding) => `${finding.method} ${finding.path}`);
    expect(paths).toContain("GET /");
    expect(paths).toContain("GET /api/catalog");
    expect(paths).toContain("POST /api/order");
    expect(paths.some((path) => path.includes("/logo.png") || path.includes("/app.css") || path.includes("/app.js"))).toBe(false);
    const catalog = report.item.findings.find((finding) => finding.path === "/api/catalog");
    expect(catalog?.queryNames).toEqual(expect.arrayContaining(["limit", "[已隐藏]"]));
    expect(catalog?.classification).toBe("OBSERVED_READ_CANDIDATE");
    expect(catalog?.schemaSummary).not.toBe("未生成摘要");
    const summary = report.item.summary as unknown as { staticFiltered?: number; observedTotal?: number; fetchCount?: number; externalHosts?: Array<{ host: string }>; phase?: string };
    expect(summary.phase).toBe("完成");
    expect(summary.staticFiltered || 0).toBeGreaterThan(0);
    expect(summary.observedTotal || 0).toBeGreaterThan(summary.staticFiltered || 0);
    expect(summary.fetchCount || 0).toBeGreaterThan(0);
    expect(summary.externalHosts?.map((host) => host.host)).toContain("evil.example");
    expect(report.item.demo).toBe(true);
  }, 40_000);

  it("导航失败时保存阶段，而不是 0 记录却继续显示加载", async () => {
    const member = await createUser({ email: "discover-fail@test.local", name: "发现", password: "DiscoverPass1" });
    const project = await prisma.project.create({
      data: { key: "DISF", name: "失败项目", members: { create: { userId: member.id, role: "MEMBER" } } },
    });
    const baseUrl = "http://127.0.0.1:9";
    await prisma.allowedBaseUrl.create({ data: { name: "不通", baseUrl, enabled: true, kind: "LOCAL", minIntervalMs: 0 } });
    const environment = await prisma.environment.create({
      data: { projectId: project.id, name: "本地不通", baseUrl, automationEnabled: true },
    });
    const created = await createDiscoveryTask(member, { projectId: project.id, environmentId: environment.id, startPath: "/", maxPages: 1, maxDepth: 0, maxDurationMs: 20000 });
    await processDiscoveryTask(created.item.id);
    const report = await getDiscoveryTask(member, created.item.id);
    expect(report.item.status).toBe("FAILED");
    expect(report.item.pagesVisited).toBe(0);
    expect(report.item.requestCount).toBe(0);
    const summary = report.item.summary as unknown as { phase?: string; emptyReason?: string; notice?: string };
    expect(summary.phase).toBe("导航");
    expect(summary.emptyReason).toBe("导航失败");
    expect(summary.notice).not.toContain("正在加载");
    expect(report.item.errorMessage).toBe("导航失败");
    expect(JSON.stringify(report)).not.toContain("127.0.0.1:9");
  }, 40_000);
});
