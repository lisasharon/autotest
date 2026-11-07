import { handle, readJson } from "@/lib/http";
import { requirePlatformAdmin } from "@/server/access";
import { updateExecutionTarget } from "@/server/execution-targets";

export const PATCH = handle(async (request, context) => {
  const user = await requirePlatformAdmin({ write: true });
  const { targetId } = await context.params;
  return updateExecutionTarget(user, targetId, await readJson(request));
});
