import { handle } from "@/lib/http";
import { requireUser } from "@/server/access";
import { deleteAutomationTask, getAutomationTask } from "@/server/automation";

export const GET = handle(async (_request, context) => {
  const user = await requireUser();
  const { taskId } = await context.params;
  return getAutomationTask(user, taskId);
});

export const DELETE = handle(async (_request, context) => {
  const user = await requireUser({ write: true });
  const { taskId } = await context.params;
  return deleteAutomationTask(user, taskId);
});
