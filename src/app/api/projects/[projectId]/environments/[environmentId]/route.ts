import { handle, readJson } from "@/lib/http";
import { requireUser } from "@/server/access";
import { deleteEnvironment, updateEnvironment } from "@/server/environments";

export const PATCH = handle(async (request, context) => {
  const user = await requireUser({ write: true });
  const { projectId, environmentId } = await context.params;
  return updateEnvironment(user, projectId, environmentId, await readJson(request));
});

export const DELETE = handle(async (_request, context) => {
  const user = await requireUser({ write: true });
  const { projectId, environmentId } = await context.params;
  return deleteEnvironment(user, projectId, environmentId);
});
