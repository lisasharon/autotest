import { handle, readJson } from "@/lib/http";
import { requireUser } from "@/server/access";
import { confirmAgentTask } from "@/server/agent";

export const POST = handle(async (request, context) => {
  const user = await requireUser({ write: true });
  const { taskId } = await context.params;
  return confirmAgentTask(user, taskId, await readJson(request));
});
