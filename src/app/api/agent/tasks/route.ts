import { handle, readJson } from "@/lib/http";
import { requireUser } from "@/server/access";
import { createAgentTask, listAgentTasks } from "@/server/agent";

export const GET = handle(async () => {
  const user = await requireUser();
  return listAgentTasks(user);
});

export const POST = handle(async (request) => {
  const user = await requireUser({ write: true });
  return createAgentTask(user, await readJson(request));
});
