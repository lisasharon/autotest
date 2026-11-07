import { ApiError } from "@/lib/errors";
import { handle, readJson } from "@/lib/http";
import { logError } from "@/lib/logger";
import { enqueueDiscovery } from "@/lib/queue";
import { requireUser } from "@/server/access";
import { createDiscoveryTask, discoveryCatalog, listApprovedFindings, listDiscoveryTasks } from "@/server/discovery";
import { prisma } from "@/lib/prisma";

export const GET = handle(async (request) => {
  const user = await requireUser();
  const url = new URL(request.url);
  if (url.searchParams.get("catalog") === "1") return discoveryCatalog(user);
  if (url.searchParams.has("approved")) {
    return listApprovedFindings(user, url.searchParams.get("projectId") || "", url.searchParams.get("environmentId") || "");
  }
  return listDiscoveryTasks(user);
});

export const POST = handle(async (request) => {
  const user = await requireUser({ write: true });
  const created = await createDiscoveryTask(user, await readJson(request));
  try {
    await enqueueDiscovery(created.item.id);
  } catch (error) {
    logError("发现任务入队失败", error, { discoveryTaskId: created.item.id });
    await prisma.discoveryTask.update({
      where: { id: created.item.id },
      data: {
        status: "FAILED",
        finishedAt: new Date(),
        errorMessage: "任务入队失败",
        summary: { phase: "任务入队", emptyReason: "任务入队失败", notice: "任务没有进入 Worker，浏览器尚未启动。", pagesVisited: 0, pagesSkipped: 0, requests: 0, observedTotal: 0, staticFiltered: 0, displayed: 0 },
      },
    });
    throw new ApiError(503, "任务入队失败，请确认 Redis 和 Worker 可用");
  }
  return created;
});
