import { handle, readJson } from "@/lib/http";
import { requireUser } from "@/server/access";
import { recordManualResult } from "@/server/runs";

export const POST = handle(async (request, context) => {
  const user = await requireUser({ write: true });
  const { projectId, runId, resultId } = await context.params;
  return recordManualResult(user, projectId, runId, resultId, await readJson(request));
});
