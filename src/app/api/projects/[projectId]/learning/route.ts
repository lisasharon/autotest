import { handle } from "@/lib/http";
import { requireUser } from "@/server/access";
import { projectLearningSummary } from "@/server/agent-learning";

export const GET = handle(async (_request, context) => {
  const user = await requireUser();
  const { projectId } = await context.params;
  return projectLearningSummary(user, projectId);
});
