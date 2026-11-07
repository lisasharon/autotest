import { handle, readJson } from "@/lib/http";
import { requirePlatformAdmin } from "@/server/access";
import { createExecutionTarget, listExecutionTargets } from "@/server/execution-targets";

export const GET = handle(async () => {
  await requirePlatformAdmin();
  return listExecutionTargets();
});

export const POST = handle(async (request) => {
  const user = await requirePlatformAdmin({ write: true });
  return createExecutionTarget(user, await readJson(request));
});
