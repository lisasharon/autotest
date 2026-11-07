import { ApiError } from "@/lib/errors";
import { handle, readJson } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import { logError } from "@/lib/logger";
import { enqueuePerf } from "@/lib/queue";
import { requireUser } from "@/server/access";
import { startPerfTask } from "@/server/perf-run";

export const POST = handle(async (request, context) => {
  const { taskId } = await context.params;
  const user = await requireUser({ write: true });
  const started = await startPerfTask(user, taskId, await readJson(request));
  try {
    await enqueuePerf(taskId);
  } catch (error) {
    logError("性能任务入队失败", error, { perfTaskId: taskId });
    await prisma.perfTask.update({ where: { id: taskId }, data: { phase: "FAILED", finishedAt: new Date(), errorMessage: "任务入队失败", stopReason: "入队失败" } });
    throw new ApiError(503, "任务入队失败，请确认 Redis 和 Worker 可用");
  }
  return started;
});
