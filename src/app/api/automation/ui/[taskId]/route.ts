import { handle } from "@/lib/http";
import { requireUser } from "@/server/access";
import { getAutomationTask } from "@/server/automation";

export const GET = handle(async (_request, context) => {
  const user = await requireUser();
  const { taskId } = await context.params;
  return getAutomationTask(user, taskId, "UI");
});
