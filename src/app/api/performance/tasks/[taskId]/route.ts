import { handle } from "@/lib/http";
import { requireUser } from "@/server/access";
import { getPerfTask } from "@/server/perf-run";

export const GET = handle(async (_request, context) => {
  const { taskId } = await context.params;
  return getPerfTask(await requireUser(), taskId);
});
