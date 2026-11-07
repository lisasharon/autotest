import { handle, readJson } from "@/lib/http";
import { requireUser } from "@/server/access";
import { confirmGameSurface, getGameCheck, processGameCheck, resumeGameCheck } from "@/server/game-check";

export const GET = handle(async (_request, context) => {
  const user = await requireUser();
  const { taskId } = await context.params;
  return getGameCheck(user, taskId);
});

export const POST = handle(async (request, context) => {
  const user = await requireUser({ write: true });
  const { taskId } = await context.params;
  const body = await readJson(request);
  const action = body && typeof body === "object" && "action" in body ? String((body as { action?: string }).action || "") : "";
  if (action === "resume") {
    const resumed = await resumeGameCheck(user, taskId);
    void processGameCheck(taskId);
    return resumed;
  }
  return confirmGameSurface(user, taskId, body);
});
