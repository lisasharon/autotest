import { ApiError } from "@/lib/errors";
import { handle } from "@/lib/http";
import { requireUser } from "@/server/access";
import { getAnalysisSnapshot } from "@/server/analysis-snapshots";

export const GET = handle(async (_request, context) => {
  const user = await requireUser();
  const { projectId, snapshotId } = await context.params;
  const item = await getAnalysisSnapshot(user, projectId, snapshotId);
  if (!item) throw new ApiError(404, "线上记录不存在");
  return { item };
});
