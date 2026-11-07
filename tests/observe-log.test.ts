import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import {
  OBSERVE_MAX_ATTEMPTS,
  browserClosedPayload,
  drainObserve,
  nextFrameEvents,
  observeDiagnostics,
  observeGame,
  observeQueueSize,
  observeSentCount,
  redactObserveUrl,
  resetObserveForTest,
  setObserveTransportForTest,
  type FrameMarks,
} from "@/lib/observe-log";

afterEach(() => {
  resetObserveForTest();
  delete process.env.OPENOBSERVE_ENABLED;
  delete process.env.OPENOBSERVE_URL;
  delete process.env.OPENOBSERVE_ORG;
  delete process.env.OPENOBSERVE_STREAM;
  delete process.env.OPENOBSERVE_USER;
  delete process.env.OPENOBSERVE_PASSWORD;
  delete process.env.OPENOBSERVE_BATCH_SIZE;
  delete process.env.OPENOBSERVE_FLUSH_INTERVAL_MS;
  delete process.env.OPENOBSERVE_TIMEOUT_MS;
});

describe("巡检日志", () => {
  it("iframe 出现、加载、可见和主体就绪分开发送，重复状态不再发送", () => {
    const marks: FrameMarks = { detected: false, loaded: false, surface: false, ready: false };
    expect(nextFrameEvents(marks, { iframePresent: true, iframeLoaded: false, surfaceVisible: false, bodyReady: false })).toEqual(["iframe.detected"]);
    expect(nextFrameEvents(marks, { iframePresent: true, iframeLoaded: true, surfaceVisible: true, bodyReady: false })).toEqual(["iframe.load", "surface.visible"]);
    expect(nextFrameEvents(marks, { iframePresent: true, iframeLoaded: true, surfaceVisible: true, bodyReady: false })).toEqual([]);
    expect(marks.ready).toBe(false);
    expect(nextFrameEvents(marks, { iframePresent: true, iframeLoaded: true, surfaceVisible: true, bodyReady: true })).toEqual(["ready.confirmed"]);
  });

  it("点击到超时的时间线只保留状态变化", async () => {
    const sent: Record<string, unknown>[][] = [];
    setObserveTransportForTest(async (batch) => {
      sent.push(batch);
    });
    const clickedAt = "2026-11-06T00:00:00.000Z";
    observeGame("game.click.started", { task_id: "task-1", game_id: "2347197", provider: "CQ9", clicked_at: clickedAt, elapsed_ms: 0, page_path: "/casino/category/provider/CQ9" });
    observeGame("iframe.detected", { task_id: "task-1", game_id: "2347197", clicked_at: clickedAt, elapsed_ms: 800, means_body_ready: false, iframe_url: "https://cdn.example/launch/game" });
    observeGame("iframe.load", { task_id: "task-1", game_id: "2347197", clicked_at: clickedAt, elapsed_ms: 1400, means_body_ready: false });
    observeGame("surface.visible", { task_id: "task-1", game_id: "2347197", clicked_at: clickedAt, elapsed_ms: 1800, means_body_ready: false });
    observeGame("game.loading.timeout", {
      task_id: "task-1",
      game_id: "2347197",
      clicked_at: clickedAt,
      elapsed_ms: 60000,
      page_path: "/casino/game/2347197-5-boxing",
      iframe_detected: true,
      iframe_loaded: true,
      surface_visible: true,
      ready_confirmed: false,
    });
    await drainObserve();
    const events = sent.flat().map((item) => item.event);
    expect(events).toEqual(["game.loading.timeout", "game.click.started", "iframe.detected", "iframe.load", "surface.visible"]);
    expect(events).not.toContain("ready.confirmed");
    const timeout = sent.flat().find((item) => item.event === "game.loading.timeout");
    expect(timeout?.elapsed_ms).toBe(60000);
    expect(timeout?.ready_confirmed).toBe(false);
    expect(timeout?.clicked_at).toBe(clickedAt);
    const ids = sent.flat().map((item) => String(item.event_id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(sent.flat().every((item) => item.task_id === "task-1")).toBe(true);
    expect(sent.flat().every((item) => item.attempt_id === sent.flat()[0]?.attempt_id && item.attempt_id !== "")).toBe(true);
    expect(sent.flat().every((item) => typeof item.time === "string" && !Number.isNaN(Date.parse(String(item.time))))).toBe(true);
  });

  it("普通日志按批次发送", async () => {
    process.env.OPENOBSERVE_BATCH_SIZE = "2";
    const sizes: number[] = [];
    setObserveTransportForTest(async (batch) => {
      sizes.push(batch.length);
    });
    for (let index = 0; index < 5; index += 1) observeGame("game.console.error", { message: `error-${index}`, game_id: "g" });
    await drainObserve();
    expect(sizes.reduce((sum, size) => sum + size, 0)).toBe(5);
    expect(sizes.every((size) => size <= 2)).toBe(true);
    expect(sizes.some((size) => size === 2)).toBe(true);
    expect(observeSentCount()).toBe(5);
  });

  it("脱敏去掉 iframe 查询参数和路径里的敏感标识", async () => {
    const sent: Record<string, unknown>[] = [];
    setObserveTransportForTest(async (batch) => {
      sent.push(...batch);
    });
    const raw = "https://cdn.example/game/session/eyJhbGciOiJub25lIn0.eyJzdWIiOiJ1c2VyIn0.signaturevalue/play?token=secret&balance=88";
    expect(redactObserveUrl(raw)).toBe("https://cdn.example/game/[已隐藏]/[已隐藏]/play");
    expect(redactObserveUrl("/casino/game/2347197-5-boxing?token=secret")).toBe("/casino/game/2347197-5-boxing");
    expect(redactObserveUrl("/wallet/1000")).toBe("/[已隐藏]/[已隐藏]");
    observeGame("iframe.load", {
      iframe_url: raw,
      cookie: "sid=abc",
      authorization: "Bearer secret",
      token: "raw-token",
      balance: 88,
      userId: "user-123",
      order_id: "order-456",
      phone: "13800138000",
      email: "tester@example.com",
      message: "M.apply is not a function",
      note: "Cannot read properties of undefined (reading 'removeChild'); performance is not defined; request https://cdn.example/game/play?token=inline-secret",
    });
    await drainObserve();
    const body = JSON.stringify(sent);
    expect(body).toContain("M.apply is not a function");
    expect(body).toContain("removeChild");
    expect(body).toContain("performance is not defined");
    expect(body).not.toContain("secret");
    expect(body).not.toContain("sid=abc");
    expect(body).not.toContain("raw-token");
    expect(body).not.toContain("balance=88");
    expect(body).not.toContain("user-123");
    expect(body).not.toContain("order-456");
    expect(body).not.toContain("13800138000");
    expect(body).not.toContain("tester@example.com");
    expect(body).not.toContain("inline-secret");
    expect(body).not.toContain("Bearer");
    expect(sent[0]?.cookie).toBe("[已隐藏]");
    expect(sent[0]?.authorization).toBe("[已隐藏]");
    expect(sent[0]?.token).toBe("[已隐藏]");
    expect(sent[0]?.balance).toBe("[已隐藏]");
    expect(sent[0]?.userId).toBe("[已隐藏]");
    expect(sent[0]?.order_id).toBe("[已隐藏]");
    expect(sent[0]?.phone).toBe("[已隐藏]");
    expect(sent[0]?.email).toBe("[已隐藏]");
  });

  it("接收端失败时丢弃日志且不抛出，关键事件优先并只重试有限次", async () => {
    const kinds: string[] = [];
    setObserveTransportForTest(async (batch) => {
      kinds.push(String(batch[0]?.event || ""));
      throw new Error("openobserve down");
    });
    expect(() => observeGame("game.console.error", { message: "M.apply is not a function" })).not.toThrow();
    expect(() => observeGame("browser.process.closed", browserClosedPayload({
      reason: "user-close",
      source: "user",
      authorizationStatus: "AUTHORIZED",
      taskRunning: true,
      taskId: "task-1",
    }))).not.toThrow();
    await drainObserve();
    expect(observeQueueSize()).toBe(0);
    expect(kinds[0]).toBe("browser.process.closed");
    expect(kinds.filter((item) => item === "browser.process.closed").length).toBe(OBSERVE_MAX_ATTEMPTS);
    expect(kinds.filter((item) => item === "game.console.error").length).toBe(OBSERVE_MAX_ATTEMPTS);
    expect(observeSentCount()).toBe(0);
    expect(JSON.stringify(observeDiagnostics())).not.toContain("openobserve down");
  });

  it("队列达到上限后不再继续堆积", async () => {
    setObserveTransportForTest(async () => undefined);
    for (let index = 0; index < 500; index += 1) observeGame("game.console.error", { message: `error-${index}`, game_id: "g" });
    expect(observeQueueSize()).toBeLessThanOrEqual(200);
    await drainObserve();
    expect(observeQueueSize()).toBe(0);
  });

  it("登录等待超时不会被写成浏览器崩溃", () => {
    const waiting = browserClosedPayload({
      reason: "process-exit",
      source: "browser.disconnected",
      authorizationStatus: "PENDING",
      taskRunning: false,
      loginWaitTimedOut: true,
    });
    expect(waiting.close_reason).toBe("process-exit");
    expect(waiting.close_source).toBe("browser.disconnected");
    expect(waiting.authorization_status).toBe("PENDING");
    expect(waiting.task_running).toBe(false);
    expect(waiting.login_wait_timed_out).toBe(true);
    expect(JSON.stringify(waiting)).not.toContain("登录等待");
    const closedByUser = browserClosedPayload({
      reason: "user-close",
      source: "user",
      authorizationStatus: "AUTHORIZED",
      taskRunning: true,
      taskId: "task-1",
    });
    expect(closedByUser.close_reason).toBe("user-close");
    expect(closedByUser.task_running).toBe(true);
    expect(closedByUser.task_id).toBe("task-1");
  });

  it("没有配置接收端时直接跳过，配置了不可用地址时巡检调用仍返回", async () => {
    expect(() => observeGame("task.started", { task_id: "task-1" })).not.toThrow();
    expect(observeQueueSize()).toBe(0);
    const server = http.createServer((_request, response) => {
      response.writeHead(503);
      response.end("down");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const address = server.address() as AddressInfo;
    process.env.OPENOBSERVE_ENABLED = "true";
    process.env.OPENOBSERVE_URL = `http://127.0.0.1:${address.port}`;
    process.env.OPENOBSERVE_ORG = "test-org";
    process.env.OPENOBSERVE_STREAM = "game_check";
    process.env.OPENOBSERVE_USER = "observer";
    process.env.OPENOBSERVE_PASSWORD = "local-test-only";
    expect(() => observeGame("task.completed", { task_id: "task-1", status: "FAILED" })).not.toThrow();
    await drainObserve();
    expect(observeQueueSize()).toBe(0);
    expect(observeSentCount()).toBe(0);
    expect(JSON.stringify(observeDiagnostics())).not.toContain("local-test-only");
    expect(observeDiagnostics().recent.some((item) => item.reason === "http-503")).toBe(true);
    await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
  });
});
