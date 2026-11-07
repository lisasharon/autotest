import { handle, readJson } from "@/lib/http";
import { requireUser } from "@/server/access";
import { createHeaderProfile } from "@/server/headers";

export const POST = handle(async (request, context) => {
  const user = await requireUser({ write: true });
  const { projectId } = await context.params;
  return createHeaderProfile(user, projectId, await readJson(request));
});
