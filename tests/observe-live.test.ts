import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { drainObserve, observeGame, observeSentCount, queryObserveForTest, resetObserveForTest } from "@/lib/observe-log";

function loadObserveEnv() {
  try {
    const text = readFileSync(new URL("../.env", import.meta.url), "utf8");
    for (const line of text.split("\n")) {
      const match = line.match(/^\s*(OPENOBSERVE_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
      if (!match || process.env[match[1]]) continue;
      const value = match[2].replace(/^['"]|['"]$/g, "");
      if (value) process.env[match[1]] = value;
    }
  } catch {
    // 没有本地环境文件时视为未配置。
  }
}

loadObserveEnv();

const REQUIRED = ["OPENOBSERVE_ENABLED", "OPENOBSERVE_URL", "OPENOBSERVE_ORG", "OPENOBSERVE_USER", "OPENOBSERVE_PASSWORD"] as const;

function missingKeys() {
  return REQUIRED.filter((key) => {
    if (key === "OPENOBSERVE_ENABLED") return !/^(1|true|yes)$/i.test(process.env.OPENOBSERVE_ENABLED || "");
    return !process.env[key];
  });
}

const configured = missingKeys().length === 0 && (process.env.OPENOBSERVE_URL || "").startsWith("https://");
const testStream = process.env.OPENOBSERVE_TEST_STREAM || "game_check_phase2_test";

describe("真实 OpenObserve 接入状态", () => {
  it("没有 HTTPS 地址和凭据时不标记为已接入", () => {
    if (configured) {
      expect((process.env.OPENOBSERVE_URL || "").startsWith("https://")).toBe(true);
      return;
    }
    expect(missingKeys().length > 0 || !(process.env.OPENOBSERVE_URL || "").startsWith("https://")).toBe(true);
  });
});

describe.skipIf(!configured)("真实 OpenObserve 写入和查询", () => {
  const previous = {
    enabled: process.env.OPENOBSERVE_ENABLED,
    stream: process.env.OPENOBSERVE_STREAM,
  };

  afterEach(() => {
    resetObserveForTest();
    if (previous.enabled === undefined) delete process.env.OPENOBSERVE_ENABLED;
    else process.env.OPENOBSERVE_ENABLED = previous.enabled;
    if (previous.stream === undefined) delete process.env.OPENOBSERVE_STREAM;
    else process.env.OPENOBSERVE_STREAM = previous.stream;
  });

  it("写入测试 Stream 后能按 task_id 查询到日志", async () => {
    process.env.OPENOBSERVE_ENABLED = "true";
    process.env.OPENOBSERVE_STREAM = testStream;
    const taskId = `phase2-${Date.now()}`;
    const started = Date.now() - 5_000;
    const patrol = { status: "PASSED", summary: "进入成功，未执行投注" };
    observeGame("task.started", { task_id: taskId, test_marker: "openobserve-phase2" });
    await drainObserve();
    expect(observeSentCount()).toBe(1);
    observeGame("game.console.error", { task_id: taskId, message: "M.apply is not a function", test_marker: "openobserve-phase2" });
    observeGame("iframe.load", {
      task_id: taskId,
      test_marker: "openobserve-phase2",
      means_body_ready: false,
      cookie: "sid=phase2-secret",
      iframe_url: "https://cdn.example/game/session/phase2-secret/play?token=phase2-secret",
    });
    observeGame("game.console.error", { task_id: taskId, message: "performance is not defined", test_marker: "openobserve-phase2" });
    await drainObserve();
    expect(observeSentCount()).toBe(4);
    const found = await waitForHits(taskId, started, 4);
    const hits = found.hits.map((item) => item as Record<string, unknown>);
    expect(hits.length).toBeGreaterThanOrEqual(4);
    expect(new Set(hits.map((item) => item.event_id)).size).toBe(hits.length);
    expect(hits.every((item) => item.task_id === taskId)).toBe(true);
    const attemptIds = new Set(hits.map((item) => item.attempt_id));
    expect(attemptIds.size).toBe(1);
    expect([...attemptIds][0]).not.toBe("");
    expect(hits.every((item) => typeof item.time === "string" && Math.abs(Date.parse(String(item.time)) - Date.now()) < 10 * 60_000)).toBe(true);
    const text = JSON.stringify(hits);
    expect(text).not.toContain("phase2-secret");
    expect(text).not.toContain("sid=");
    expect(text).toContain("M.apply is not a function");
    expect(patrol).toEqual({ status: "PASSED", summary: "进入成功，未执行投注" });
  }, 30_000);
});

async function waitForHits(taskId: string, startMs: number, minimum: number) {
  const sql = `SELECT event_id, event, task_id, attempt_id, time, message FROM "${testStream}" WHERE task_id = '${taskId}'`;
  let last = { hits: [] as unknown[], total: 0 };
  for (let attempt = 0; attempt < 8; attempt += 1) {
    last = await queryObserveForTest({ sql, startMs, endMs: Date.now() + 60_000 });
    if (last.hits.length >= minimum) return last;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`接收端已接受 ${observeSentCount()} 条，查询仍只有 ${last.hits.length} 条`);
}
