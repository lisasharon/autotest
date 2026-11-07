import http from "node:http";
import { Worker } from "bullmq";
import { intEnv } from "@/lib/config";
import { logError, logInfo } from "@/lib/logger";
import { prisma } from "@/lib/prisma";
import { TEST_RUN_QUEUE, enqueueDiscovery, enqueuePerf, enqueueReadCheck, enqueueTestRun, type TestRunJob } from "@/lib/queue";
import { createRedis, getRedis } from "@/lib/redis";
import { processDiscoveryTask } from "@/server/discovery";
import { failRunFromQueue, processTestRun } from "@/server/execute-run";
import { processGameCheck } from "@/server/game-check";
import { processPerfTask } from "@/server/perf-run";
import { processReadCheck } from "@/server/read-check";

const worker = new Worker<TestRunJob>(
  TEST_RUN_QUEUE,
  async (job) => {
    if (job.data.discoveryTaskId) {
      await processDiscoveryTask(job.data.discoveryTaskId);
      return;
    }
    if (job.data.readCheckId) {
      await processReadCheck(job.data.readCheckId);
      return;
    }
    if (job.data.perfTaskId) {
      await processPerfTask(job.data.perfTaskId);
      return;
    }
    if (job.data.gameCheckTaskId) {
      // 游戏检查只在持有授权浏览器的进程里打开页面。这里连不上时不会把窗口判成已关闭。
      await processGameCheck(job.data.gameCheckTaskId);
      return;
    }
    if (job.data.testRunId) await processTestRun(job.data.testRunId);
  },
  {
    connection: createRedis(),
    concurrency: intEnv("WORKER_CONCURRENCY", 2),
    lockDuration: 200_000,
    stalledInterval: 30_000,
    maxStalledCount: 2,
  },
);

worker.on("failed", (job, error) => {
  if (!job) return;
  const attempts = job.opts.attempts ?? 1;
  logError("队列任务失败", error, { testRunId: job.data.testRunId, attemptsMade: job.attemptsMade });
  if (job.attemptsMade < attempts) return;
  if (job.data.gameCheckTaskId) return;
  if (!job.data.testRunId) return;
  void failRunFromQueue(job.data.testRunId, error.message).catch((failError) => {
    logError("标记执行失败时出错", failError, { testRunId: job.data.testRunId });
  });
});

const stuck = await prisma.testRun.findMany({
  where: { status: { in: ["QUEUED", "RUNNING"] }, finishedAt: null },
  select: { id: true },
});
for (const run of stuck) {
  await enqueueTestRun(run.id);
}
const queuedDiscovery = await prisma.discoveryTask.findMany({ where: { status: "QUEUED", finishedAt: null }, select: { id: true } });
for (const task of queuedDiscovery) await enqueueDiscovery(task.id);
await prisma.discoveryTask.updateMany({
  where: { status: "RUNNING", finishedAt: null },
  data: { status: "FAILED", finishedAt: new Date(), errorMessage: "执行器重启，任务已中止，请重新发起" },
});
const queuedReads = await prisma.readCheckRun.findMany({ where: { status: "QUEUED", finishedAt: null }, select: { id: true } });
for (const task of queuedReads) await enqueueReadCheck(task.id);
await prisma.readCheckRun.updateMany({
  where: { status: "RUNNING", finishedAt: null },
  data: { status: "FAILED", finishedAt: new Date(), errorMessage: "执行器重启，任务已中止，请重新发起" },
});
const queuedPerf = await prisma.perfTask.findMany({ where: { phase: "QUEUED", finishedAt: null }, select: { id: true } });
for (const task of queuedPerf) await enqueuePerf(task.id);
await prisma.perfTask.updateMany({
  where: { phase: "RUNNING", finishedAt: null },
  data: { phase: "FAILED", finishedAt: new Date(), stopReason: "执行器重启", errorMessage: "执行器重启，任务已中止，请重新发起" },
});
logInfo("已检查未完成执行", { count: stuck.length });

const health = http.createServer(async (request, response) => {
  if (request.url !== "/health") {
    response.statusCode = 404;
    response.end();
    return;
  }
  try {
    await prisma.$queryRaw`SELECT 1`;
    const pong = await getRedis().ping();
    const ok = pong === "PONG";
    response.statusCode = ok ? 200 : 503;
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ ok, db: "up", redis: ok ? "up" : "down" }));
  } catch {
    response.statusCode = 503;
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ ok: false }));
  }
});

health.listen(3001, "0.0.0.0", () => {
  logInfo("测试执行 Worker 已启动", { healthPort: 3001 });
});

async function shutdown() {
  await worker.close();
  health.close();
  await prisma.$disconnect();
  process.exit(0);
}

process.on("SIGINT", () => void shutdown());
process.on("SIGTERM", () => void shutdown());
