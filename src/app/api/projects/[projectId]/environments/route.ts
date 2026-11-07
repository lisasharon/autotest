import { handle, readJson } from "@/lib/http";
import { requireUser } from "@/server/access";
import { createEnvironment, listEnvironments } from "@/server/environments";

export const GET = handle(async (_request, context) => {
  const user = await requireUser();
  const { projectId } = await context.params;
  return listEnvironments(user, projectId);
});

export const POST = handle(async (request, context) => {
  const user = await requireUser({ write: true });
  const { projectId } = await context.params;
  return createEnvironment(user, projectId, await readJson(request));
});
