import { handle, readJson } from "@/lib/http";
import { requireUser } from "@/server/access";
import { deleteCaseFeedback, submitCaseFeedback } from "@/server/agent-learning";
import { getAgentTask } from "@/server/agent";

export const POST = handle(async (request, context) => {
  const user = await requireUser({ write: true });
  const { taskId } = await context.params;
  await submitCaseFeedback(user, taskId, await readJson(request));
  return getAgentTask(user, taskId);
});

export const DELETE = handle(async (request, context) => {
  const user = await requireUser({ write: true });
  const { taskId } = await context.params;
  await deleteCaseFeedback(user, taskId, await readJson(request));
  return getAgentTask(user, taskId);
});
