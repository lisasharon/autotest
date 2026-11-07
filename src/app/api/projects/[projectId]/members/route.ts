import { handle, readJson } from "@/lib/http";
import { requireUser } from "@/server/access";
import { addMember, listMembers } from "@/server/members";

export const GET = handle(async (_request, context) => {
  const user = await requireUser();
  const { projectId } = await context.params;
  return listMembers(user, projectId);
});

export const POST = handle(async (request, context) => {
  const user = await requireUser({ write: true });
  const { projectId } = await context.params;
  return addMember(user, projectId, await readJson(request));
});
