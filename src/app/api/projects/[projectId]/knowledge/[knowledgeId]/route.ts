import { ApiError } from "@/lib/errors";
import { handle, readJson } from "@/lib/http";
import { requireUser } from "@/server/access";
import { confirmProjectKnowledge, deleteProjectKnowledge } from "@/server/agent-learning";

export const POST = handle(async (request, context) => {
  const user = await requireUser({ write: true });
  const { projectId, knowledgeId } = await context.params;
  const body = await readJson(request);
  const action = body && typeof body === "object" ? String((body as { action?: string }).action || "") : "";
  if (action !== "confirm") throw new ApiError(400, "不支持的操作");
  return confirmProjectKnowledge(user, projectId, knowledgeId);
});

export const DELETE = handle(async (_request, context) => {
  const user = await requireUser({ write: true });
  const { projectId, knowledgeId } = await context.params;
  return deleteProjectKnowledge(user, projectId, knowledgeId);
});
