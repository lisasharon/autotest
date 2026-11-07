import { handle, readJson } from "@/lib/http";
import { requireUser } from "@/server/access";
import { removeMember, updateMember } from "@/server/members";

export const PATCH = handle(async (request, context) => {
  const user = await requireUser({ write: true });
  const { projectId, userId } = await context.params;
  return updateMember(user, projectId, userId, await readJson(request));
});

export const DELETE = handle(async (_request, context) => {
  const user = await requireUser({ write: true });
  const { projectId, userId } = await context.params;
  return removeMember(user, projectId, userId);
});
