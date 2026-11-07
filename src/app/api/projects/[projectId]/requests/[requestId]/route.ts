import { handle, readJson } from "@/lib/http";
import { requireUser } from "@/server/access";
import { getRequest, updateRequest } from "@/server/requests";

export const GET = handle(async (_request, context) => {
  const user = await requireUser();
  const { projectId, requestId } = await context.params;
  return getRequest(user, projectId, requestId);
});

export const PATCH = handle(async (request, context) => {
  const user = await requireUser({ write: true });
  const { projectId, requestId } = await context.params;
  return updateRequest(user, projectId, requestId, await readJson(request));
});
