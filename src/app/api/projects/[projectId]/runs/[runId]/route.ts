import { handle, readJson } from "@/lib/http";
import { requireUser } from "@/server/access";
import { getRun, updateRunJira } from "@/server/runs";

export const GET = handle(async (_request, context) => {
  const user = await requireUser();
  const { projectId, runId } = await context.params;
  return getRun(user, projectId, runId);
});

export const PATCH = handle(async (request, context) => {
  const user = await requireUser({ write: true });
  const { projectId, runId } = await context.params;
  return updateRunJira(user, projectId, runId, await readJson(request));
});
