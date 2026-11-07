import { handle, readJson } from "@/lib/http";
import { requireUser } from "@/server/access";
import { getHeaderConfig, saveProjectHeaders } from "@/server/headers";

export const GET = handle(async (_request, context) => {
  const user = await requireUser();
  const { projectId } = await context.params;
  return getHeaderConfig(user, projectId);
});

export const PUT = handle(async (request, context) => {
  const user = await requireUser({ write: true });
  const { projectId } = await context.params;
  return saveProjectHeaders(user, projectId, await readJson(request));
});
