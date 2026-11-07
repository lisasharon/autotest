import { handle, pageParams, readJson } from "@/lib/http";
import { requireUser } from "@/server/access";
import { createProject, listProjects } from "@/server/projects";

export const GET = handle(async (request) => {
  const user = await requireUser();
  const url = new URL(request.url);
  return listProjects(user, { ...pageParams(url), mine: url.searchParams.get("mine") === "1" });
});

export const POST = handle(async (request) => {
  const user = await requireUser({ write: true });
  return createProject(user, await readJson(request));
});
