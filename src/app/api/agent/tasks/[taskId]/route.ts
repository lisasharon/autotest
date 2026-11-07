import { handle } from "@/lib/http";
import { requireUser } from "@/server/access";
import { getAgentTask } from "@/server/agent";

export const GET = handle(async (_request, context) => {
  const user = await requireUser();
  const { taskId } = await context.params;
  return getAgentTask(user, taskId);
});
