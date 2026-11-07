import { handle, readJson } from "@/lib/http";
import { requireUser } from "@/server/access";
import { deleteCase, getCase, updateCase } from "@/server/cases";

export const GET = handle(async (_request, context) => {
  const user = await requireUser();
  const { projectId, caseId } = await context.params;
  return getCase(user, projectId, caseId);
});

export const PATCH = handle(async (request, context) => {
  const user = await requireUser({ write: true });
  const { projectId, caseId } = await context.params;
  return updateCase(user, projectId, caseId, await readJson(request));
});

export const DELETE = handle(async (_request, context) => {
  const user = await requireUser({ write: true });
  const { projectId, caseId } = await context.params;
  return deleteCase(user, projectId, caseId);
});
