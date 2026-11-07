import { handle, readJson } from "@/lib/http";
import { requireUser } from "@/server/access";
import { previewHeaders } from "@/server/headers";

export const POST = handle(async (request, context) => {
  const user = await requireUser();
  const { projectId } = await context.params;
  return previewHeaders(user, projectId, await readJson(request));
});
