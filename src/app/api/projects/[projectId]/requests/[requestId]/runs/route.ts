import { ApiError } from "@/lib/errors";
import { logError } from "@/lib/logger";
import { handle, readJson } from "@/lib/http";
import { enqueueTestRun } from "@/lib/queue";
import { runInputSchema } from "@/lib/validators";
import { requireUser } from "@/server/access";
import { createTestRun, markRunEnqueueFailed } from "@/server/runs";

export const POST = handle(async (request, context) => {
  const user = await requireUser({ write: true });
  const { projectId, requestId } = await context.params;
  const body = runInputSchema.parse(await readJson(request));
  const run = await createTestRun(user, projectId, requestId, body.environmentId);
  try {
    await enqueueTestRun(run.id);
  } catch (error) {
    logError("测试任务入队失败", error, { testRunId: run.id });
    await markRunEnqueueFailed(run.id, "任务入队失败");
    throw new ApiError(503, "测试任务入队失败，请确认 Redis 可用");
  }
  return { item: { id: run.id, status: run.status } };
});
