import { handle, readJson } from "@/lib/http";
import { requirePlatformAdmin } from "@/server/access";
import { setEnvironmentAutomation } from "@/server/execution-targets";

export const PATCH = handle(async (request, context) => {
  const user = await requirePlatformAdmin({ write: true });
  const { environmentId } = await context.params;
  const body = await readJson(request) as { automationEnabled?: boolean };
  return setEnvironmentAutomation(user, environmentId, Boolean(body.automationEnabled));
});