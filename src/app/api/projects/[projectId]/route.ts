import { handle, readJson } from "@/lib/http";
import { requireUser } from "@/server/access";
import { deleteProject, getProject, updateProject } from "@/server/projects";

export const GET = handle(async (_request, context) => {
  const user = await requireUser();
  const { projectId } = await context.params;
  return getProject(user, projectId);
});

export const PATCH = handle(async (request, context) => {
  const user = await requireUser({ write: true });
  const { projectId } = await context.params;
  return updateProject(user, projectId, await readJson(request));
});

export const DELETE = handle(async (_request, context) => {
  const user = await requireUser({ write: true });
  const { projectId } = await context.params;
  return deleteProject(user, projectId);
});
