import { handle, readJson } from "@/lib/http";
import { requireUser } from "@/server/access";
import { createPerfPlan, listPerfTasks } from "@/server/perf-run";

export const GET = handle(async () => listPerfTasks(await requireUser()));

export const POST = handle(async (request) => {
  const user = await requireUser({ write: true });
  return createPerfPlan(user, await readJson(request));
});
