import { ApiError } from "@/lib/errors";
import { handle, readJson } from "@/lib/http";
import { prisma } from "@/lib/prisma";
import { logError } from "@/lib/logger";
import { enqueueReadCheck } from "@/lib/queue";
import { requireUser } from "@/server/access";
import { createReadCheck, listReadChecks } from "@/server/read-check";

export const GET = handle(async () => listReadChecks(await requireUser()));

export const POST = handle(async (request) => {
  const user = await requireUser({ write: true });
  const created = await createReadCheck(user, await readJson(request));
  try {
    await enqueueReadCheck(created.item.id);
  } catch (error) {
    logError("只读检查入队失败", error, { readCheckId: created.item.id });
    await prisma.readCheckRun.update({ where: { id: created.item.id }, data: { status: "FAILED", finishedAt: new Date(), errorMessage: "任务入队失败" } });
    throw new ApiError(503, "任务入队失败，请确认 Redis 和 Worker 可用");
  }
  return created;
});
