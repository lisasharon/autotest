import { handle } from "@/lib/http";
import { requireUser } from "@/server/access";
import { cancelPerfTask } from "@/server/perf-run";

export const POST = handle(async (_request, context) => {
  const { taskId } = await context.params;
  return cancelPerfTask(await requireUser({ write: true }), taskId);
});