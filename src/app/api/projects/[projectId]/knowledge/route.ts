import { handle, readJson } from "@/lib/http";
import { requireUser } from "@/server/access";
import { createProjectKnowledge, listProjectKnowledge } from "@/server/agent-learning";

export const GET = handle(async (_request, context) => {
  const user = await requireUser();
  const { projectId } = await context.params;
  return listProjectKnowledge(user, projectId);
});

export const POST = handle(async (request, context) => {
  const user = await requireUser({ write: true });
  const { projectId } = await context.params;
  return createProjectKnowledge(user, projectId, await readJson(request));
});
