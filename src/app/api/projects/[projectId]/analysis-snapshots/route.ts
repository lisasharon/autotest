import { ApiError } from "@/lib/errors";
import { handle, readJson } from "@/lib/http";
import { requireUser } from "@/server/access";
import { createAnalysisSnapshot, listAnalysisSnapshots } from "@/server/analysis-snapshots";

export const GET = handle(async (_request, context) => {
  const user = await requireUser();
  const { projectId } = await context.params;
  const items = await listAnalysisSnapshots(user, projectId);
  return { items };
});

export const POST = handle(async (request, context) => {
  const user = await requireUser({ write: true });
  const { projectId } = await context.params;
  const item = await createAnalysisSnapshot(user, projectId, await readJson(request));
  if (!item) throw new ApiError(400, "保存失败");
  return { item };
});
