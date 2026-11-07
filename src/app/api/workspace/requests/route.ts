import { handle, pageParams } from "@/lib/http";
import { requireUser } from "@/server/access";
import { listWorkspaceRequests } from "@/server/workspace";

export const GET = handle(async (request) => {
  const user = await requireUser();
  const url = new URL(request.url);
  const query = pageParams(url);
  return listWorkspaceRequests(user, {
    ...query,
    projectId: url.searchParams.get("projectId") || undefined,
    ownerId: url.searchParams.get("ownerId") || undefined,
  });
});
