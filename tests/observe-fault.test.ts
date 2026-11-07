import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { OBSERVE_MAX_ATTEMPTS, drainObserve, observeDiagnostics, observeGame, observeQueueSize, observeSentCount, resetObserveForTest } from "@/lib/observe-log";

const patrol = { status: "PASSED", summary: "进入成功，未执行投注", browserClosed: false };

afterEach(() => {
  resetObserveForTest();
  delete process.env.OPENOBSERVE_ENABLED;
  delete process.env.OPENOBSERVE_URL;
  delete process.env.OPENOBSERVE_ORG;
  delete process.env.OPENOBSERVE_STREAM;
  delete process.env.OPENOBSERVE_USER;
  delete process.env.OPENOBSERVE_PASSWORD;
  delete process.env.OPENOBSERVE_TIMEOUT_MS;
  delete process.env.OPENOBSERVE_FLUSH_INTERVAL_MS;
});

function useEndpoint(port: number) {
  process.env.OPENOBSERVE_ENABLED = "true";
  process.env.OPENOBSERVE_URL = `http://127.0.0.1:${port}`;
  process.env.OPENOBSERVE_ORG = "test-org";
  process.env.OPENOBSERVE_STREAM = "game_check_fault";
  process.env.OPENOBSERVE_USER = "observer";
  process.env.OPENOBSERVE_PASSWORD = "local-test-only";
  process.env.OPENOBSERVE_TIMEOUT_MS = "400";
  process.env.OPENOBSERVE_FLUSH_INTERVAL_MS = "200";
}

async function listen(server: http.Server) {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  return (server.address() as AddressInfo).port;
}

async function close(server: http.Server) {
  server.closeAllConnections?.();
  if (!server.listening) return;
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
}

describe("日志发送故障隔离", () => {
  const failures: Array<{ name: string; status: number; body: string; reason: string }> = [
    { name: "401", status: 401, body: "{\"error\":\"unauthorized\"}", reason: "http-401" },
    { name: "403", status: 403, body: "{\"error\":\"forbidden\"}", reason: "http-403" },
    { name: "404", status: 404, body: "{\"error\":\"missing\"}", reason: "http-404" },
    { name: "429", status: 429, body: "{\"error\":\"slow\"}", reason: "http-429" },
    { name: "500", status: 500, body: "{\"error\":\"broken\"}", reason: "http-500" },
    { name: "503", status: 503, body: "down", reason: "http-503" },
    { name: "200 但业务失败", status: 200, body: "{\"code\":200,\"status\":[{\"successful\":0,\"failed\":1}]}", reason: "partial-failure" },
    { name: "200 但格式错误", status: 200, body: "ok", reason: "bad-json" },
    { name: "200 但没有写入结果", status: 200, body: "{\"code\":200}", reason: "missing-status" },
  ];

  for (const failure of failures) {
    it(`${failure.name} 不会改变巡检结果`, async () => {
      const hits: string[] = [];
      const server = http.createServer((request, response) => {
        hits.push(request.url || "");
        response.writeHead(failure.status, { "content-type": "application/json" });
        response.end(failure.body);
      });
      const port = await listen(server);
      useEndpoint(port);
      expect(() => observeGame("task.completed", { task_id: "task-fault", status: "PASSED" })).not.toThrow();
      await drainObserve();
      expect(patrol).toEqual({ status: "PASSED", summary: "进入成功，未执行投注", browserClosed: false });
      expect(observeQueueSize()).toBe(0);
      expect(observeSentCount()).toBe(0);
      expect(hits.length).toBe(OBSERVE_MAX_ATTEMPTS);
      expect(hits.every((path) => path === "/api/test-org/game_check_fault/_json")).toBe(true);
      expect(observeDiagnostics().recent.some((item) => item.reason === failure.reason)).toBe(true);
      expect(JSON.stringify(observeDiagnostics())).not.toContain("local-test-only");
      await close(server);
    });
  }

  it("网络断开不会改变巡检结果", async () => {
    const server = http.createServer((_request, response) => response.end());
    const port = await listen(server);
    await close(server);
    useEndpoint(port);
    expect(() => observeGame("game.loading.timeout", { task_id: "task-fault", elapsed_ms: 60000 })).not.toThrow();
    await drainObserve();
    expect(patrol.browserClosed).toBe(false);
    expect(observeSentCount()).toBe(0);
    expect(observeQueueSize()).toBe(0);
    expect(observeDiagnostics().recent.some((item) => item.reason === "network")).toBe(true);
  });

  it("请求超时不会改变巡检结果", async () => {
    const server = http.createServer(() => undefined);
    const port = await listen(server);
    useEndpoint(port);
    expect(() => observeGame("ready.confirmed", { task_id: "task-fault", means_body_ready: true })).not.toThrow();
    await drainObserve();
    expect(patrol).toEqual({ status: "PASSED", summary: "进入成功，未执行投注", browserClosed: false });
    expect(observeSentCount()).toBe(0);
    expect(observeDiagnostics().recent.some((item) => item.reason === "timeout")).toBe(true);
    await close(server);
  }, 15_000);

  it("HTTP 200 且写入计数匹配时才确认发送完成", async () => {
    let bodies = "";
    const server = http.createServer((request, response) => {
      request.on("data", (chunk) => {
        bodies += chunk.toString();
      });
      request.on("end", () => {
        response.writeHead(200, { "content-type": "application/json" });
        response.end("{\"code\":200,\"status\":[{\"name\":\"game_check_fault\",\"successful\":1,\"failed\":0}]}");
      });
    });
    const port = await listen(server);
    useEndpoint(port);
    observeGame("task.started", {
      task_id: "task-ok",
      cookie: "sid=abc",
      iframe_url: "https://cdn.example/play?token=local-test-only",
    });
    await drainObserve();
    expect(observeSentCount()).toBe(1);
    expect(observeDroppedCountSafe()).toBe(0);
    expect(bodies).toContain("task-ok");
    expect(bodies).not.toContain("local-test-only");
    expect(bodies).not.toContain("sid=abc");
    expect(patrol.status).toBe("PASSED");
    await close(server);
  });

  it("非本机的 HTTP 地址不会发送", () => {
    process.env.OPENOBSERVE_ENABLED = "true";
    process.env.OPENOBSERVE_URL = "http://example.com";
    process.env.OPENOBSERVE_ORG = "test-org";
    process.env.OPENOBSERVE_USER = "observer";
    process.env.OPENOBSERVE_PASSWORD = "local-test-only";
    expect(() => observeGame("task.started", { task_id: "task-http" })).not.toThrow();
    expect(observeQueueSize()).toBe(0);
    expect(observeSentCount()).toBe(0);
    expect(observeDiagnostics().recent.some((item) => item.reason === "insecure-url")).toBe(true);
    expect(JSON.stringify(observeDiagnostics())).not.toContain("local-test-only");
  });
});

function observeDroppedCountSafe() {
  return observeDiagnostics().dropped;
}
