import { handle, pageParams, readJson } from "@/lib/http";
import { requireUser } from "@/server/access";
import { createRequest, listRequests } from "@/server/requests";

export const GET = handle(async (request, context) => {
  const user = await requireUser();
  const { projectId } = await context.params;
  return listRequests(user, projectId, pageParams(new URL(request.url)));
});

export const POST = handle(async (request, context) => {
  const user = await requireUser({ write: true });
  const { projectId } = await context.params;
  return createRequest(user, projectId, await readJson(request));
});
