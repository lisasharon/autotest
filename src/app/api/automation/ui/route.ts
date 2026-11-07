import { ApiError } from "@/lib/errors";
import { handle, pageParams, readJson } from "@/lib/http";
import { logError } from "@/lib/logger";
import { enqueueTestRun } from "@/lib/queue";
import { requireUser } from "@/server/access";
import { createUiTask, listAutomationTasks } from "@/server/automation";
import { markRunEnqueueFailed } from "@/server/runs";

export const GET = handle(async (request) => {
  const user = await requireUser();
  return listAutomationTasks(user, pageParams(new URL(request.url)), "UI");
});

export const POST = handle(async (request) => {
  const user = await requireUser({ write: true });
  const created = await createUiTask(user, await readJson(request));
  try {
    await enqueueTestRun(created.item.id);
  } catch (error) {
    logError("UI 任务入队失败", error, { testRunId: created.item.id });
    await markRunEnqueueFailed(created.item.id, "任务入队失败");
    throw new ApiError(503, "任务入队失败，请确认 Redis 和 Worker 可用");
  }
  return created;
});
