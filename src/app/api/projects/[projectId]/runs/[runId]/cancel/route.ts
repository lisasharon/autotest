import { handle } from "@/lib/http";
import { requireUser } from "@/server/access";
import { cancelRun } from "@/server/runs";

export const POST = handle(async (_request, context) => {
  const user = await requireUser({ write: true });
  const { projectId, runId } = await context.params;
  return cancelRun(user, projectId, runId);
});
