import { handle, readJson } from "@/lib/http";
import { requireUser } from "@/server/access";
import { deleteHeaderProfile, updateHeaderProfile } from "@/server/headers";

export const PATCH = handle(async (request, context) => {
  const user = await requireUser({ write: true });
  const { projectId, profileId } = await context.params;
  return updateHeaderProfile(user, projectId, profileId, await readJson(request));
});

export const DELETE = handle(async (_request, context) => {
  const user = await requireUser({ write: true });
  const { projectId, profileId } = await context.params;
  return deleteHeaderProfile(user, projectId, profileId);
});
